/*
 * The phone: the SIP registration, one call at a time, and what a call is for — say a message (call), say a message
 * and wait for a digit or a spoken answer (ask, with escalation over several numbers), and take an incoming call by
 * the rules of the settings: talk with the AI agent, or leave it to the other phones. It knows nothing about ioBroker
 * states; main.ts mirrors its events into them.
 */

import { EventEmitter } from 'node:events';
// only for the bounded wait while the adapter stops, when its own timers are no longer available
import { setTimeout as sleep } from 'node:timers/promises';
import { SipUA, type Reply, type StatusEvent } from './sip/ua';
import { Call, type CallResult, type DtmfMode } from './call';
import { checkNumber, cleanNumber, patternToRegExp, RateLimit } from './policy';
import { isNo, isYes, listen, words, type Transcriber } from './speech';
import { concat, silence, tone } from './audio/pcm';
import * as sip from './sip/message';
import type { CodecName } from './sip/sdp';
import type { Failure, Logger, Timers } from './types';

export interface PhoneConfig {
    registrar: string;
    registrarPort: number;
    username: string;
    password: string;
    displayName: string;
    /** Own address, '' = automatic */
    localAddress: string;
    sipPort: number;
    rtpPortMin: number;
    rtpPortMax: number;
    /** Registration time in seconds */
    expires: number;
    nat: 'auto' | 'off';
    codecs: CodecName[];
    dtmfMode: DtmfMode;
    /** Allowed numbers, one pattern per line */
    allowList: string;
    ringSec: number;
    /** Longest call in seconds, 0 = no limit */
    maxCallSec: number;
    /** Longest conversation of an incoming call in seconds, 0 = no limit */
    maxTalkSec?: number;
    /** 0 = no limit */
    callsPerHour: number;
    /** What to do with incoming calls, first matching rule wins */
    incomingRules: IncomingRule[];
    /** For a number without a rule: ignore (480, the other phones keep ringing) or reject (603) */
    incomingDefault: 'ignore' | 'reject';
}

/** One row of the table "Incoming calls" */
export interface IncomingRule {
    /** Pattern of the caller number (* any digits, ? one digit); "*" alone = every caller, also without number */
    number: string;
    action: 'agent' | 'ignore' | 'reject';
    /** Language of the conversation (de, en, ru …); '' = the language of the system */
    language?: string;
    /** Own greeting; '' = the built-in one */
    greeting?: string;
    /** Ask for the PIN of the settings before the agent (default true) */
    pin?: boolean;
}

/**
 * The first rule for a caller number; null when none matches.
 */
export function matchRule(number: string, rules: IncomingRule[]): IncomingRule | null {
    for (const rule of rules) {
        const pattern = String(rule.number || '').trim();
        if (pattern === '*') {
            return rule;
        }
        if (number && patternToRegExp(pattern)?.test(number)) {
            return rule;
        }
    }
    return null;
}

/**
 * The accepted digit a spoken answer stands for: the label of a digit in the words ("1": "yes" and the caller
 * says "yes, please"), or yes/no for labels that mean yes or no. Without answers a yes confirms: "yes".
 *
 * @returns '' when the text matches nothing
 */
export function matchSpoken(text: string, answers: Record<string, string> | null): string {
    const said = words(text);
    if (!said.length) {
        return '';
    }
    if (!answers) {
        return isYes(text) ? 'yes' : '';
    }
    for (const [digit, label] of Object.entries(answers)) {
        const want = words(label);
        if (want.length && want.every(w => said.includes(w))) {
            return digit;
        }
    }
    for (const [digit, label] of Object.entries(answers)) {
        if ((isYes(label) && isYes(text)) || (isNo(label) && isNo(text))) {
            return digit;
        }
    }
    return '';
}

/** What is said: a text for the TTS or an audio file */
export interface AudioRequest {
    text?: string;
    file?: string;
    voice?: string;
    /** Language of the text: picks the voice of the table "Voices per language" */
    language?: string;
}

export interface AudioSource {
    load(o: AudioRequest): Promise<Int16Array>;
}

export interface CallRequest extends AudioRequest {
    to: string;
    repeat?: number;
    ringSec?: number;
}

export interface AskRequest extends AudioRequest {
    to: string | string[];
    answers?: Record<string, string> | string[];
    repeat?: number;
    timeoutSec?: number;
    ringSec?: number;
    confirmText?: string;
    /** Also accept a spoken answer (needs the speech recognition of the settings) */
    speech?: boolean;
    /** Language of the spoken answer */
    language?: string;
}

export interface CallAnswer {
    ok: true;
    call: string;
    number: string;
    result: CallResult | '';
    seconds: number;
}

export interface Attempt {
    number: string;
    result: CallResult | '';
    seconds?: number;
    error?: string;
}

export interface AskAnswer {
    answer: string;
    label?: string;
    /** The spoken answer as recognized */
    text?: string;
    number: string;
    call: string;
    attempts: Attempt[];
}

export interface HistoryEntry {
    id: string;
    time: number;
    direction: string;
    number: string;
    name: string;
    result: CallResult | '';
    seconds: number;
    answer?: string;
    label?: string;
}

export interface CallInfo {
    id: string;
    direction: string;
    number: string;
    name: string;
    state: string;
    result?: CallResult | '';
    seconds: number;
    time?: number;
}

export interface PhoneStatus {
    registered: boolean;
    status: string;
    error?: string;
    user: string;
    registrar: string;
    contact: string;
    nat: boolean;
    codecs: CodecName[];
    since?: number;
    expires?: number;
}

type Ok = { ok: true };

/** The phone: registration and one call at a time. */
export class Phone extends EventEmitter {
    private readonly config: PhoneConfig;
    private readonly timers: Timers;
    private readonly log: Logger;
    private readonly audio: AudioSource;
    private readonly limit: RateLimit;
    private readonly talk: ((call: Call, rule: IncomingRule) => Promise<void>) | null;
    private readonly stt: Transcriber | null;
    current: Call | null = null;
    history: HistoryEntry[] = [];
    readonly ua: SipUA;

    constructor(opts: {
        config: PhoneConfig;
        timers: Timers;
        log: Logger;
        audio: AudioSource;
        version?: string;
        /** Conversation in an incoming call (rule action "agent") */
        talk?: (call: Call, rule: IncomingRule) => Promise<void>;
        /** Speech recognition for spoken answers of ask */
        stt?: Transcriber;
    }) {
        super();
        this.talk = opts.talk || null;
        this.stt = opts.stt || null;
        this.config = opts.config;
        this.timers = opts.timers;
        this.log = opts.log;
        this.audio = opts.audio;
        this.limit = new RateLimit(opts.config.callsPerHour);
        this.ua = new SipUA({
            registrar: opts.config.registrar,
            registrarPort: opts.config.registrarPort,
            username: opts.config.username,
            password: opts.config.password,
            displayName: opts.config.displayName,
            localPort: opts.config.sipPort,
            localAddress: opts.config.localAddress,
            nat: opts.config.nat,
            expires: opts.config.expires,
            userAgent: `ioBroker.sip-phone${opts.version ? `/${opts.version}` : ''}`,
            timers: opts.timers,
            log: opts.log,
        });
        this.ua.on('status', (s: StatusEvent) => this.emit('status', s));
        this.ua.on('request', (req: sip.SipMessage, reply: Reply) => this.onRequest(req, reply));
        this.ua.on('ack', (req: sip.SipMessage) => {
            if (this.current && sip.first(req, 'call-id') === this.current.callId) {
                this.current.onAck();
            }
        });
    }

    /** Opens the SIP socket and registers. */
    async start(): Promise<void> {
        await this.ua.start();
    }

    /** Ends a running call and removes the registration. */
    async stop(): Promise<void> {
        this.ua.closing = true;
        if (this.current) {
            await Promise.race([this.current.hangup('cancelled').catch(() => undefined), sleep(1000)]);
        }
        await this.ua.stop();
    }

    /**
     * Routes a request of the registrar: to the call it belongs to, otherwise a new incoming call.
     *
     * @returns true when answered
     */
    private onRequest(req: sip.SipMessage, reply: Reply): boolean {
        const callId = req.headers['call-id']?.[0];
        if (this.current && callId === this.current.callId) {
            this.current.onRequest(req, reply);
            return true;
        }
        if (req.method === 'INVITE') {
            this.incoming(req, reply);
            return true;
        }
        if (req.method === 'NOTIFY') {
            reply(200, 'OK'); // message waiting and similar: nothing to do
            return true;
        }
        return false;
    }

    /**
     * A new incoming call: busy during a call, otherwise the rule of the caller number decides.
     */
    private incoming(req: sip.SipMessage, reply: Reply): void {
        const from = sip.first(req, 'from');
        const number = cleanNumber(sip.userOf(sip.uriOf(from)));
        const name = sip.displayName(from);
        const who = `${name ? `"${name}" ` : ''}${number || 'without number'}`;
        if (this.current || this.ua.closing) {
            this.log.info(`Incoming call from ${who}: busy`);
            reply(486, 'Busy Here');
            this.record({ direction: 'in', number, name, result: 'busy' });
            return;
        }
        const rule = matchRule(number, this.config.incomingRules || []);
        let action = rule?.action || this.config.incomingDefault || 'ignore';
        if (action === 'agent' && !this.talk) {
            action = 'ignore';
        }
        if (action !== 'agent') {
            this.log.info(
                `Incoming call from ${who}: ${action === 'reject' ? 'rejected' : 'left to the other phones'} ` +
                    `(${rule ? `rule ${rule.number}` : 'no rule for this number'})`,
            );
            if (action === 'reject') {
                reply(603, 'Decline');
            } else {
                reply(480, 'Temporarily Unavailable');
            }
            this.record({ direction: 'in', number, name, result: 'rejected' });
            return;
        }
        const call = Call.incoming(this.callOptions(number), req, reply);
        this.track(call);
        this.log.info(`Incoming call from ${who}: taken for the agent (rule ${rule?.number})`);
        void (async () => {
            await this.delay(500); // one ring, so the caller hears that the call went through
            if (await call.answer()) {
                await this.talk?.(call, rule as IncomingRule);
            }
            if (call.state === 'connected') {
                await call.hangup();
            }
            await call.ended;
            this.done(call);
        })().catch((e: Error) => this.log.warn(`Incoming call from ${who}: ${e.message}`));
    }

    get registered(): boolean {
        return this.ua.registered;
    }

    private delay(ms: number): Promise<void> {
        return new Promise(resolve => this.timers.setTimeout(resolve, ms));
    }

    /**
     * Checks everything before a clean number is dialled; null = may be dialled.
     */
    private refuse(number: string): Failure | null {
        if (!this.registered) {
            return { error: `The phone is not registered (${this.ua.status})`, reason: 'NOT_CONNECTED' };
        }
        if (this.current) {
            return { error: 'A call is already running', reason: 'BUSY' };
        }
        const verdict = checkNumber(number, this.config.allowList);
        if (!verdict.ok) {
            return { error: verdict.error, reason: verdict.reason };
        }
        return null;
    }

    private hourlyLimit(): Failure {
        return { error: `More than ${this.config.callsPerHour} calls in one hour`, reason: 'NOT_ALLOWED' };
    }

    /**
     * Calls a number and says something (or nothing: then it only rings and ends when answered).
     */
    async call(m: CallRequest): Promise<CallAnswer | Failure> {
        const number = cleanNumber(m.to);
        const no = this.refuse(number);
        if (no) {
            return no;
        }
        let audio: Int16Array | null = null;
        if (m.text || m.file) {
            try {
                audio = await this.audio.load(m);
            } catch (e) {
                return { error: (e as Error).message, reason: 'BAD_REQUEST' };
            }
        }
        if (!this.limit.take()) {
            return this.hourlyLimit();
        }
        const repeat = clamp(m.repeat, 1, 10, 1);
        const call = await this.dial(number, m.ringSec);
        if (call.state === 'connected') {
            try {
                await this.delay(600); // the first words are lost while the handset comes to the ear
                if (audio) {
                    for (let i = 0; i < repeat && call.state === 'connected'; i++) {
                        await call.rtp?.play(concat(audio, silence(i < repeat - 1 ? 1000 : 400)));
                    }
                } else {
                    await this.delay(2000);
                }
            } catch {
                // the other side hung up while it was spoken
            }
            await call.hangup();
        }
        await call.ended;
        return this.done(call);
    }

    /**
     * Calls numbers one after another, says the text and waits for a digit.
     */
    async ask(m: AskRequest): Promise<AskAnswer | Failure> {
        const numbers = (Array.isArray(m.to) ? m.to : [m.to]).map(cleanNumber).filter(Boolean);
        if (!numbers.length) {
            return { error: 'to is missing', reason: 'BAD_REQUEST' };
        }
        if (!m.text && !m.file) {
            return { error: 'text or file is missing', reason: 'BAD_REQUEST' };
        }
        for (const n of numbers) {
            const no = this.refuse(n);
            if (no && no.reason !== 'NOT_CONNECTED' && no.reason !== 'BUSY') {
                return no; // check the whole list before the first call
            }
        }
        const answers = normalizeAnswers(m.answers);
        let audio: Int16Array;
        let confirm = concat(tone(880, 150), silence(80), tone(1320, 200));
        try {
            audio = await this.audio.load(m);
            if (m.confirmText) {
                confirm = await this.audio.load({ text: m.confirmText, voice: m.voice, language: m.language });
            }
        } catch (e) {
            return { error: (e as Error).message, reason: 'BAD_REQUEST' };
        }
        const repeat = clamp(m.repeat, 1, 10, 3);
        const timeoutSec = clamp(m.timeoutSec, 10, 600, 45);
        const attempts: Attempt[] = [];
        for (const number of numbers) {
            const no = this.refuse(number);
            if (no) {
                attempts.push({ number, result: 'failed', error: no.error });
                if (no.reason === 'NOT_CONNECTED') {
                    return { ...no, attempts };
                }
                continue;
            }
            if (!this.limit.take()) {
                return { ...this.hourlyLimit(), attempts };
            }
            const call = await this.dial(number, m.ringSec);
            let answer = '';
            let text: string | undefined;
            if (call.state === 'connected') {
                const got = await this.waitForAnswer(call, audio, answers, repeat, timeoutSec, m);
                answer = got.answer;
                text = got.text;
                if (answer && call.state === 'connected') {
                    call.confirm();
                    try {
                        await call.rtp?.play(concat(confirm, silence(300)));
                    } catch {
                        // hung up right after the digit
                    }
                }
                await call.hangup();
            }
            await call.ended;
            const label = answers?.[answer] ?? (answer === 'yes' ? 'yes' : undefined);
            const done = this.done(call, answer ? { answer, label } : {});
            attempts.push({ number, result: done.result, seconds: done.seconds });
            if (answer) {
                return { answer, label, ...(text ? { text } : {}), number, call: call.id, attempts };
            }
        }
        return { error: 'Nobody confirmed', reason: 'NO_ANSWER', attempts };
    }

    /**
     * Plays the message and waits for a digit, or — with speech — also for a spoken answer in the pauses.
     */
    private async waitForAnswer(
        call: Call,
        audio: Int16Array,
        answers: Record<string, string> | null,
        repeat: number,
        timeoutSec: number,
        m: AskRequest,
    ): Promise<{ answer: string; text?: string }> {
        const stt = this.stt;
        if (!m.speech || !stt) {
            return { answer: await this.waitForDigit(call, audio, answers, repeat, timeoutSec) };
        }
        // half duplex: speak, then listen in the pause; a digit counts at any time
        const end = Date.now() + timeoutSec * 1000;
        await this.delay(600);
        for (let i = 0; call.state === 'connected' && Date.now() < end; i++) {
            if (i < repeat) {
                let digit = '';
                const onDigit = (d: string): void => {
                    if (!answers || answers[d] !== undefined) {
                        digit = d;
                        call.rtp?.stopPlaying();
                    }
                };
                call.on('dtmf', onDigit);
                try {
                    await call.rtp?.play(concat(audio, silence(300)));
                } catch {
                    return { answer: '' };
                } finally {
                    call.removeListener('dtmf', onDigit);
                }
                if (digit) {
                    return { answer: digit };
                }
            }
            const heard = await listen(call, {
                timers: this.timers,
                waitMs: i < repeat - 1 ? 3000 : end - Date.now(),
                ignoreMs: 150,
            });
            if (heard.kind === 'ended') {
                return { answer: '' };
            }
            if (heard.kind === 'digit') {
                if (!answers || answers[heard.digit] !== undefined) {
                    return { answer: heard.digit };
                }
                continue;
            }
            if (heard.kind === 'phrase') {
                try {
                    const text = await stt.transcribe(heard.pcm, m.language);
                    const answer = matchSpoken(text, answers);
                    this.log.debug(`ask: heard "${text}"${answer ? ` = ${answer}` : ''}`);
                    if (answer) {
                        return { answer, text };
                    }
                } catch (e) {
                    this.log.warn(`ask: ${(e as Error).message}`);
                }
            }
        }
        return { answer: '' };
    }

    /**
     * Plays the message until an accepted digit comes or the time is over.
     *
     * answers: the accepted digits; null = any digit.
     *
     * @returns The digit, '' without one
     */
    private waitForDigit(
        call: Call,
        audio: Int16Array,
        answers: Record<string, string> | null,
        repeat: number,
        timeoutSec: number,
    ): Promise<string> {
        return new Promise(resolve => {
            let over = false;
            let timer: unknown = null;
            const listeners: { digit?: (d: string) => void; end?: () => void } = {};
            const finish = (digit: string): void => {
                if (over) {
                    return;
                }
                over = true;
                this.timers.clearTimeout(timer);
                if (listeners.digit) {
                    call.removeListener('dtmf', listeners.digit);
                }
                if (listeners.end) {
                    call.removeListener('end', listeners.end);
                }
                call.rtp?.stopPlaying();
                resolve(digit);
            };
            listeners.digit = d => {
                if (!answers || answers[d] !== undefined) {
                    finish(d);
                }
            };
            listeners.end = () => finish('');
            timer = this.timers.setTimeout(() => finish(''), timeoutSec * 1000);
            call.on('dtmf', listeners.digit);
            call.once('end', listeners.end);
            (async () => {
                await this.delay(600);
                for (let i = 0; i < repeat && !over && call.state === 'connected'; i++) {
                    await call.rtp?.play(concat(audio, silence(2500)));
                }
            })().catch(() => undefined);
        });
    }

    /**
     * Dials one clean number and keeps the call as the current one until it ends.
     */
    private async dial(number: string, ringSec?: number): Promise<Call> {
        const call = new Call(this.callOptions(number));
        this.track(call);
        this.log.info(`Calling ${number}`);
        await call.dial(clamp(ringSec, 5, 300, this.config.ringSec));
        return call;
    }

    private callOptions(number: string): ConstructorParameters<typeof Call>[0] {
        return {
            ua: this.ua,
            number,
            codecs: this.config.codecs,
            dtmfMode: this.config.dtmfMode,
            rtpPortMin: this.config.rtpPortMin,
            rtpPortMax: this.config.rtpPortMax,
            timers: this.timers,
            log: this.log,
        };
    }

    /**
     * Keeps the call as the current one until it ends, with the longest call time and the events for main.
     */
    private track(call: Call): void {
        const number = call.number;
        this.current = call;
        let maxTimer: unknown = null;
        // outgoing calls say a message, incoming ones are conversations: each has its own limit
        const maxSec = call.direction === 'in' ? (this.config.maxTalkSec ?? 900) : this.config.maxCallSec;
        call.on('state', (state: string) => {
            if (state === 'connected' && maxSec > 0) {
                maxTimer = this.timers.setTimeout(() => {
                    this.log.info(`Call with ${number || 'unknown'} reached the longest call time, hanging up`);
                    void call.hangup();
                }, maxSec * 1000);
            }
            if (state === 'ended') {
                this.timers.clearTimeout(maxTimer);
                if (this.current === call) {
                    this.current = null;
                }
            }
            this.emit('call', call);
        });
        call.on('dtmf', () => this.emit('call', call));
        this.emit('call', call);
    }

    /**
     * Records the ended call and builds the answer of call.
     */
    private done(call: Call, extra: { answer?: string; label?: string } = {}): CallAnswer {
        this.record({
            id: call.id,
            time: call.startedAt,
            direction: call.direction,
            number: call.number,
            name: call.name,
            result: call.result,
            seconds: call.seconds,
            ...extra,
        });
        this.log.info(
            `Call ${call.direction === 'in' ? 'from' : 'to'} ${call.number || 'unknown'}: ${call.result}` +
                `${call.reason ? ` (${call.reason})` : ''}, ${call.seconds} s`,
        );
        return { ok: true, call: call.id, number: call.number, result: call.result, seconds: call.seconds };
    }

    /** Adds a call to the history (newest first, 20 entries). */
    private record(e: Partial<HistoryEntry> & Pick<HistoryEntry, 'direction' | 'number' | 'result'>): void {
        this.history.unshift({ id: sip.randomId(6), time: Date.now(), name: '', seconds: 0, ...e });
        this.history.length = Math.min(this.history.length, 20);
        this.emit('history', this.history);
    }

    /**
     * Hangs up the current call (only the given one, when an id is given).
     */
    async hangup(m: { call?: string } = {}): Promise<Ok | Failure> {
        const call = this.current;
        if (!call || (m.call && m.call !== call.id)) {
            return { error: 'No such call', reason: 'NOT_FOUND' };
        }
        await call.hangup(call.state === 'connected' ? undefined : 'cancelled');
        return { ok: true };
    }

    /**
     * Says something into the current call; answers when it has been said.
     */
    async say(m: AudioRequest & { call?: string }): Promise<Ok | Failure> {
        const call = this.current;
        if (!call || call.state !== 'connected' || (m.call && m.call !== call.id)) {
            return { error: 'No call is connected', reason: 'NOT_FOUND' };
        }
        let audio: Int16Array;
        try {
            audio = await this.audio.load(m);
        } catch (e) {
            return { error: (e as Error).message, reason: 'BAD_REQUEST' };
        }
        try {
            await call.rtp?.play(concat(audio, silence(300)));
        } catch {
            return { error: 'The call ended while it was spoken', reason: 'NOT_CONNECTED' };
        }
        return { ok: true };
    }

    /**
     * Sends digits into the current call (opens a door at an intercom).
     */
    async sendDtmf(m: { digits: string; call?: string }): Promise<Ok | Failure> {
        const call = this.current;
        if (!call || call.state !== 'connected' || (m.call && m.call !== call.id)) {
            return { error: 'No call is connected', reason: 'NOT_FOUND' };
        }
        const digits = String(m.digits ?? '').toUpperCase();
        if (!/^[0-9*#A-D]{1,32}$/.test(digits)) {
            return { error: 'digits must be 0-9, *, #, A-D', reason: 'BAD_REQUEST' };
        }
        try {
            await call.sendDtmf(digits);
        } catch (e) {
            return { error: (e as Error).message, reason: 'FAILED' };
        }
        return { ok: true };
    }

    /** The running call and the last calls */
    getCalls(): { calls: CallInfo[] } {
        const c = this.current;
        const running: CallInfo[] = c
            ? [{ id: c.id, direction: c.direction, number: c.number, name: c.name, state: c.state, seconds: c.seconds }]
            : [];
        return {
            calls: [
                ...running,
                ...this.history.map(h => ({
                    id: h.id,
                    direction: h.direction,
                    number: h.number,
                    name: h.name,
                    state: 'ended',
                    result: h.result,
                    seconds: h.seconds,
                    time: h.time,
                })),
            ],
        };
    }

    /** The registration state */
    getStatus(): PhoneStatus {
        return {
            registered: this.ua.registered,
            status: this.ua.status,
            error: this.ua.lastError || undefined,
            user: this.config.username,
            registrar: this.config.registrar,
            contact: `${this.ua.contactHost}:${this.ua.contactPort}`,
            nat: this.ua.contactHost !== this.ua.localIp,
            codecs: this.config.codecs,
            since: this.ua.registered ? this.ua.registeredSince : undefined,
            expires: this.ua.registered ? this.ua.grantedExpires : undefined,
        };
    }
}

/**
 * A bounded integer; def for a missing or wrong value.
 */
export function clamp(v: unknown, min: number, max: number, def: number): number {
    const n = Number(v);
    if (v === undefined || v === null || v === '' || !Number.isFinite(n)) {
        return def;
    }
    return Math.max(min, Math.min(max, Math.round(n)));
}

/**
 * Accepted digits from {digit: label} or a list of digits; null = any digit.
 */
export function normalizeAnswers(answers: unknown): Record<string, string> | null {
    const out: Record<string, string> = {};
    if (Array.isArray(answers)) {
        for (const a of answers) {
            out[String(a)] = String(a);
        }
    } else if (answers && typeof answers === 'object') {
        for (const [k, v] of Object.entries(answers)) {
            const d = String(k).toUpperCase();
            if (/^[0-9*#A-D]$/.test(d)) {
                out[d] = String(v);
            }
        }
    }
    return Object.keys(out).length ? out : null;
}
