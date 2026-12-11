/*
 * The phone: the SIP registration, one call at a time, and the two things a call is for in stage 1 — say a message
 * (call) and say a message and wait for a digit (ask, with escalation over several numbers). It knows nothing about
 * ioBroker states; main.ts mirrors its events into them.
 */

import { EventEmitter } from 'node:events';
// only for the bounded wait while the adapter stops, when its own timers are no longer available
import { setTimeout as sleep } from 'node:timers/promises';
import { SipUA, type Reply, type StatusEvent } from './sip/ua';
import { Call, type CallResult, type DtmfMode } from './call';
import { checkNumber, cleanNumber, RateLimit } from './policy';
import { concat, silence, tone } from './audio/pcm';
import type { SipMessage } from './sip/message';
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
    /** 0 = no limit */
    callsPerHour: number;
}

/** What is said: a text for the TTS or an audio file */
export interface AudioRequest {
    text?: string;
    file?: string;
    voice?: string;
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
    current: Call | null = null;
    history: HistoryEntry[] = [];
    readonly ua: SipUA;

    constructor(opts: { config: PhoneConfig; timers: Timers; log: Logger; audio: AudioSource; version?: string }) {
        super();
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
        this.ua.on('request', (req: SipMessage, reply: Reply) => this.onRequest(req, reply));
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
     * Routes a request of the registrar: to the call it belongs to, otherwise an incoming call, which comes in
     * stage 2 — until then it is refused so the other phones keep ringing.
     *
     * @returns true when answered
     */
    private onRequest(req: SipMessage, reply: Reply): boolean {
        const callId = req.headers['call-id']?.[0];
        if (this.current && callId === this.current.callId) {
            this.current.onRequest(req, reply);
            return true;
        }
        if (req.method === 'INVITE') {
            const from = req.headers.from?.[0] || '';
            this.log.info(
                `Incoming call from ${from.replace(/;tag=.*$/, '')} not taken: incoming calls are not supported yet`,
            );
            reply(480, 'Temporarily Unavailable');
            return true;
        }
        if (req.method === 'NOTIFY') {
            reply(200, 'OK'); // message waiting and similar: nothing to do
            return true;
        }
        return false;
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
                confirm = await this.audio.load({ text: m.confirmText, voice: m.voice });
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
            if (call.state === 'connected') {
                answer = await this.waitForDigit(call, audio, answers, repeat, timeoutSec);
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
            const label = answers?.[answer];
            const done = this.done(call, answer ? { answer, label } : {});
            attempts.push({ number, result: done.result, seconds: done.seconds });
            if (answer) {
                return { answer, label, number, call: call.id, attempts };
            }
        }
        return { error: 'Nobody confirmed', reason: 'NO_ANSWER', attempts };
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
        const call = new Call({
            ua: this.ua,
            number,
            codecs: this.config.codecs,
            dtmfMode: this.config.dtmfMode,
            rtpPortMin: this.config.rtpPortMin,
            rtpPortMax: this.config.rtpPortMax,
            timers: this.timers,
            log: this.log,
        });
        this.current = call;
        let maxTimer: unknown = null;
        call.on('state', (state: string) => {
            if (state === 'connected' && this.config.maxCallSec > 0) {
                maxTimer = this.timers.setTimeout(() => {
                    this.log.info(`Call to ${number} reached the longest call time, hanging up`);
                    void call.hangup();
                }, this.config.maxCallSec * 1000);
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
        this.log.info(`Calling ${number}`);
        await call.dial(clamp(ringSec, 5, 300, this.config.ringSec));
        return call;
    }

    /**
     * Records the ended call and builds the answer of call.
     */
    private done(call: Call, extra: { answer?: string; label?: string } = {}): CallAnswer {
        this.history.unshift({
            id: call.id,
            time: call.startedAt,
            direction: call.direction,
            number: call.number,
            name: call.name,
            result: call.result,
            seconds: call.seconds,
            ...extra,
        });
        this.history.length = Math.min(this.history.length, 20);
        this.log.info(
            `Call to ${call.number}: ${call.result}${call.reason ? ` (${call.reason})` : ''}, ${call.seconds} s`,
        );
        this.emit('history', this.history);
        return { ok: true, call: call.id, number: call.number, result: call.result, seconds: call.seconds };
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
