/*
 * ioBroker.sip-phone: a lightweight SIP phone without Asterisk or Docker. It registers as an IP phone at the
 * FRITZ!Box, calls numbers, speaks text (TTS of ioBroker.voice) or plays audio, waits for a confirmation digit or
 * word, and takes incoming calls for a conversation with the AI agent (pi-agent).
 */

import * as utils from '@iobroker/adapter-core';
import ffmpegStatic from 'ffmpeg-static';
import { Phone, type AskRequest, type AudioRequest, type CallRequest, type IncomingRule } from './lib/phone';
import { runDialog, type AgentAnswer } from './lib/dialog';
import { httpTranscriber, voiceTranscriber, type Transcriber } from './lib/speech';
import { helpAnswer } from './lib/help';
import { loadFile, synthesize, type MediaHost } from './lib/media';
import { cleanNumber } from './lib/policy';
import { TtsCache } from './lib/tts-cache';
import type { Call } from './lib/call';
import type { CodecName } from './lib/sip/sdp';
import type { StatusEvent } from './lib/sip/ua';
import type { Timers } from './lib/types';

/** After this long a call or ask answers {ok, pending} and goes on in the background (catalog rule 9) */
const PENDING_AFTER_MS = 15_000;

type Answer = Record<string, unknown>;

/** The used resources registry of js-controller 8, missing in the typings of 7 */
interface UsedResources {
    supportsFeature?: (feature: string) => boolean;
    registerUsedResource?: (type: string, payload: Record<string, unknown>) => Promise<unknown>;
}

class SipPhone extends utils.Adapter {
    private phone: Phone | null = null;
    private durationTimer: ioBroker.Interval | undefined = undefined;
    private idleTimer: ioBroker.Timeout | undefined = undefined;
    /** Text or file written to call.say / call.play without a call: used by the next call.dial */
    private pending = { text: '', file: '', until: 0 };
    private readyDone: () => void = () => undefined;
    private readonly ready = new Promise<void>(resolve => (this.readyDone = resolve));
    /** Speech already synthesized: an alarm says the same text again and again */
    private readonly tts = new TtsCache();
    /** Language of the ioBroker system, for conversations without a language of their own */
    private systemLanguage = 'en';

    public constructor(options: Partial<utils.AdapterOptions> = {}) {
        super({ ...options, name: 'sip-phone' });
        this.on('ready', () => {
            void this.background(this.onReady());
        });
        this.on('stateChange', (id, state) => {
            void this.background(this.onStateChange(id, state));
        });
        this.on('message', obj => {
            void this.background(this.onMessage(obj));
        });
        this.on('unload', this.onUnload.bind(this));
    }

    /**
     * Runs a task without waiting and logs its failure.
     */
    private background(task: Promise<unknown>): Promise<unknown> {
        return task.catch((e: Error) => this.log.warn(`${e?.message || String(e)}`));
    }

    private async onReady(): Promise<void> {
        try {
            await this.setState('info.connection', false, true);
            await this.setState('call.state', 'idle', true);
            const c = this.config;
            if (!c.registrar || !c.username || !c.password) {
                await this.setState('info.status', 'not configured', true);
                this.log.warn('Registrar, user name and password of the IP phone are needed (adapter settings)');
                return;
            }
            const codecs = String(c.codecs || 'PCMA,PCMU')
                .split(',')
                .map(s => s.trim().toUpperCase())
                .filter((s): s is CodecName => s === 'PCMA' || s === 'PCMU');
            const rtpPortMin = int(c.rtpPortMin, 1024, 65534, 40000);
            const sys = await this.getForeignObjectAsync('system.config');
            this.systemLanguage = String(sys?.common?.language || 'en');
            const timers: Timers = {
                setTimeout: (fn, ms) => this.setTimeout(fn, ms),
                clearTimeout: t => t && this.clearTimeout(t as ioBroker.Timeout),
                setInterval: (fn, ms) => this.setInterval(fn, ms),
                clearInterval: t => t && this.clearInterval(t as ioBroker.Interval),
            };
            const phone = new Phone({
                config: {
                    registrar: String(c.registrar).trim(),
                    registrarPort: int(c.registrarPort, 1, 65535, 5060),
                    username: String(c.username).trim(),
                    password: String(c.password),
                    displayName: String(c.displayName || '').trim(),
                    localAddress: String(c.localAddress || '').trim(),
                    sipPort: int(c.sipPort, 0, 65535, 5062),
                    rtpPortMin,
                    rtpPortMax: int(c.rtpPortMax, rtpPortMin + 1, 65535, rtpPortMin + 19),
                    expires: int(c.expires, 60, 3600, 300),
                    nat: c.nat === 'off' ? 'off' : 'auto',
                    codecs: codecs.length ? codecs : ['PCMA', 'PCMU'],
                    dtmfMode: c.dtmfMode === 'rfc2833' ? 'rfc2833' : 'info',
                    allowList: String(c.allowList || ''),
                    ringSec: int(c.ringSec, 5, 300, 30),
                    maxCallSec: int(c.maxCallSec, 0, 3600, 120),
                    maxTalkSec: int(c.maxTalkSec, 0, 7200, 900),
                    callsPerHour: int(c.callsPerHour, 0, 1000, 20),
                    incomingRules: rulesOf(c.incomingRules),
                    incomingDefault: c.incomingDefault === 'reject' ? 'reject' : 'ignore',
                },
                timers,
                log: this.log,
                audio: { load: m => this.loadAudio(m) },
                version: this.version,
                talk: (call, rule) => this.talk(call, rule, timers),
                stt: this.transcriber(),
            });
            this.phone = phone;
            phone.on('status', (s: StatusEvent) => void this.background(this.onStatus(s)));
            phone.on('call', (call: Call) => void this.background(this.onCall(call)));
            phone.on('history', h => void this.background(this.setState('history.lastCalls', JSON.stringify(h), true)));
            await this.subscribeStatesAsync('call.*');
            await phone.start();
            void this.background(this.registerPort(phone.ua.localPort));
            this.log.info(
                `SIP phone ${c.username} on ${phone.ua.localIp}:${phone.ua.localPort}, registrar ${c.registrar}`,
            );
        } catch (e) {
            const message = (e as Error).message;
            this.log.error(`Start failed: ${message}`);
            await this.setState('info.status', 'failed', true);
            await this.setState('info.lastError', message, true);
        } finally {
            this.readyDone();
        }
    }

    /**
     * Enters the SIP port into the used resources registry of js-controller 8 (RTP ports are per call).
     */
    private async registerPort(port: number): Promise<void> {
        const api = this as unknown as UsedResources;
        try {
            if (port > 0 && api.supportsFeature?.('CONTROLLER_USED_RESOURCES') && api.registerUsedResource) {
                await api.registerUsedResource('udpPort', { port });
            }
        } catch (e) {
            this.log.debug(`Used resources: UDP port ${port} not registered: ${(e as Error).message}`);
        }
    }

    /** Speech recognition: an OpenAI compatible server when its URL is set, else ioBroker.voice */
    private transcriber(): Transcriber {
        const url = String(this.config.sttUrl || '').trim();
        if (url) {
            return httpTranscriber(url, {
                apiKey: String(this.config.sttApiKey || '').trim() || undefined,
                model: String(this.config.sttModel || '').trim() || undefined,
            });
        }
        return voiceTranscriber(
            (instance, command, message, opts) =>
                this.sendToAsync(instance, command, message as ioBroker.MessagePayload, opts),
            String(this.config.sttInstance || 'voice.0'),
        );
    }

    /**
     * An incoming call taken for the agent: the conversation until one side hangs up.
     */
    private async talk(call: Call, rule: IncomingRule, timers: Timers): Promise<void> {
        const language = (rule.language || this.systemLanguage || 'en').trim().toLowerCase();
        const agent = String(this.config.agentInstance || 'pi-agent.0');
        const who = call.name ? `${call.name} (${call.number || 'no number'})` : call.number || 'unknown';
        const instructions = [
            String(this.config.agentInstructions || '').trim() ||
                'You are answering a phone call of a member of the household. The caller hears your answer as ' +
                    'speech: answer in one to three short sentences, without Markdown, lists, emojis or links.',
            `Caller: ${who}.`,
        ].join(' ');
        await this.setState('call.heard', '', true);
        await this.setState('call.answer', '', true);
        await runDialog(
            call,
            {
                timers,
                log: this.log,
                speak: (text, lang) => this.loadAudio({ text, language: lang }),
                stt: this.transcriber(),
                ask: async (text, o) => {
                    const res = (await this.sendToAsync(
                        agent,
                        'ask',
                        {
                            text,
                            conversation: o.conversation,
                            language: o.language,
                            instructions,
                            requestId: o.requestId,
                        },
                        { timeout: 120_000 },
                    )) as (AgentAnswer & { error?: string }) | null | undefined;
                    if (!res || res.error || typeof res.answer !== 'string') {
                        throw new Error(res?.error || `no answer of ${agent} (is it running?)`);
                    }
                    return { answer: res.answer, language: res.language || undefined };
                },
                onTurn: t => {
                    void this.background(this.setState('call.heard', t.heard, true));
                    if (t.answer !== undefined) {
                        void this.background(this.setState('call.answer', t.answer, true));
                    }
                },
            },
            {
                language,
                greeting: String(rule.greeting || '').trim(),
                conversation: `phone:${call.number || 'anonymous'}`,
                endSilenceMs: int(this.config.endSilenceMs, 300, 3000, 700),
                idleHangupSec: int(this.config.idleHangupSec, 5, 300, 20),
            },
        );
    }

    /** The voice for a language from the table "Voices per language" */
    private voiceFor(language?: string): string {
        const lang = String(language || '').toLowerCase();
        const table = Array.isArray(this.config.ttsVoices)
            ? (this.config.ttsVoices as Array<{ language?: string; voice?: string }>)
            : [];
        const row = lang
            ? table.find(
                  r =>
                      String(r.language || '')
                          .trim()
                          .toLowerCase() === lang,
              )
            : undefined;
        return String(row?.voice || '').trim();
    }

    /**
     * Speech or a file, as 8 kHz samples.
     */
    private loadAudio(m: AudioRequest): Promise<Int16Array> {
        const host: MediaHost = {
            sendTo: (instance, command, message, opts) =>
                this.sendToAsync(instance, command, message as ioBroker.MessagePayload, opts),
            readFile: async (id, file) => {
                const r = await this.readFileAsync(id, file);
                if (r?.file == null) {
                    throw new Error(`${id}/${file} not found`);
                }
                return r.file;
            },
        };
        const gainDb = Number(this.config.gainDb) || 0;
        // only for MP3, OGG …: the ffmpeg of the settings, else the one that comes with the adapter (ffmpeg-static)
        const ffmpeg = String(this.config.ffmpegPath || '').trim() || ffmpegStatic || 'ffmpeg';
        if (m.file) {
            return loadFile(host, { file: m.file, gainDb, ffmpeg });
        }
        const request = {
            instance: String(this.config.ttsInstance || 'voice.0'),
            voice: m.voice || this.voiceFor(m.language) || String(this.config.ttsVoice || '') || undefined,
            text: String(m.text || ''),
            gainDb,
        };
        return this.tts.get(request, () => synthesize(host, { ...request, ffmpeg }));
    }

    private async onStatus(s: StatusEvent): Promise<void> {
        // status first: whoever sees info.connection change finds the matching status
        await this.setState('info.status', s.status, true);
        await this.setState('info.lastError', s.error || '', true);
        await this.setState('info.connection', s.registered, true);
    }

    private async onCall(call: Call): Promise<void> {
        if (!this.phone) {
            return; // stopping
        }
        this.clearTimeout(this.idleTimer);
        await this.setState('call.state', call.state, true);
        await this.setState('call.direction', call.direction, true);
        await this.setState('call.number', call.number, true);
        await this.setState('call.name', call.name, true);
        await this.setState('call.id', call.id, true);
        await this.setState('call.startedAt', call.startedAt, true);
        await this.setState('call.dtmf', call.dtmf, true);
        await this.setState('call.duration', call.seconds, true);
        if (call.state === 'dialing' || (call.state === 'ringing' && call.direction === 'in')) {
            await this.setState('call.result', '', true);
        }
        if (call.state === 'connected' && !this.durationTimer) {
            this.durationTimer = this.setInterval(() => {
                if (this.phone?.current) {
                    void this.background(this.setState('call.duration', this.phone.current.seconds, true));
                }
            }, 1000);
        }
        if (call.state === 'ended') {
            this.clearInterval(this.durationTimer);
            this.durationTimer = undefined;
            await this.setState('call.result', call.result, true);
            this.idleTimer = this.setTimeout(() => {
                this.idleTimer = undefined;
                if (!this.phone?.current) {
                    void this.background(this.setState('call.state', 'idle', true));
                }
            }, 5000);
        }
    }

    /**
     * Commands written to the states call.*.
     */
    private async onStateChange(id: string, state: ioBroker.State | null | undefined): Promise<void> {
        if (!state || state.ack || !this.phone) {
            return;
        }
        const key = id.slice(this.namespace.length + 1);
        const val = state.val;
        if (key === 'call.hangup') {
            await this.setState(key, false, true);
            this.report(key, await this.phone.hangup());
            return;
        }
        if (val === null || val === undefined || val === '') {
            return;
        }
        await this.setState(key, val, true);
        const text = String(val);
        if (key === 'call.dial') {
            const extra = this.pending.until > Date.now() ? this.pending : { text: '', file: '' };
            this.pending = { text: '', file: '', until: 0 };
            const m: CallRequest = {
                to: cleanNumber(text),
                ...(extra.file ? { file: extra.file } : extra.text ? { text: extra.text } : {}),
            };
            this.report(key, await this.phone.call(m));
        } else if (key === 'call.say' || key === 'call.play') {
            const m: AudioRequest = key === 'call.say' ? { text } : { file: text };
            if (this.phone.current?.state === 'connected') {
                this.report(key, await this.phone.say(m));
            } else {
                // remembered for the next call.dial within a minute
                this.pending = { text: m.text || '', file: m.file || '', until: Date.now() + 60_000 };
            }
        } else if (key === 'call.sendDtmf') {
            this.report(key, await this.phone.sendDtmf({ digits: text }));
        }
    }

    private report(key: string, res: { error?: string } | object): void {
        if ('error' in res && res.error) {
            this.log.warn(`${key}: ${res.error}`);
        }
    }

    private async onMessage(obj: ioBroker.Message): Promise<void> {
        if (!obj?.command) {
            return;
        }
        const answer = (res: object): void => {
            if (obj.callback) {
                this.sendTo(obj.from, obj.command, res, obj.callback);
            }
        };
        // checked field by field in the phone: numbers are cleaned, unknown fields ignored
        const m = (obj.message && typeof obj.message === 'object' ? obj.message : {}) as Record<string, unknown>;
        if (obj.command === 'help') {
            answer(helpAnswer());
            return;
        }
        await this.ready;
        const phone = this.phone;
        const known = [
            'call',
            'ask',
            'say',
            'sendDtmf',
            'hangup',
            'getCalls',
            'getStatus',
            'testConnection',
            'testCall',
        ];
        if (!known.includes(obj.command)) {
            answer({ error: `Unknown command ${obj.command}`, reason: 'NOT_SUPPORTED' });
            return;
        }
        if (!phone) {
            const error = 'The phone is not configured or did not start (see the log)';
            answer(
                obj.command === 'testConnection' || obj.command === 'testCall'
                    ? { error }
                    : { error, reason: 'NOT_CONNECTED' },
            );
            return;
        }
        switch (obj.command) {
            case 'call':
                await this.longCommand(phone.call(m as unknown as CallRequest), m.wait === true, answer);
                return;
            case 'ask':
                await this.longCommand(phone.ask(m as unknown as AskRequest), m.wait !== false, answer);
                return;
            case 'say':
                return answer(await phone.say(m));
            case 'sendDtmf':
                return answer(await phone.sendDtmf(m as { digits: string; call?: string }));
            case 'hangup':
                return answer(await phone.hangup(m));
            case 'getCalls':
                return answer(phone.getCalls());
            case 'getStatus':
                return answer(phone.getStatus());
            case 'testConnection': {
                const s = phone.getStatus();
                return answer(
                    s.registered
                        ? {
                              result: `Registered as ${s.user} at ${s.registrar} (contact ${s.contact}${s.nat ? ', NAT' : ''})`,
                          }
                        : { error: `Not registered: ${s.status}${s.error ? ` (${s.error})` : ''}` },
                );
            }
            case 'testCall': {
                const number = cleanNumber(m.number);
                const text = (typeof m.text === 'string' && m.text.trim()) || 'This is a test call of ioBroker.';
                const res = await this.longCommand(phone.call({ to: number, text }), false, () => undefined);
                return answer(
                    res.error
                        ? { error: res.error }
                        : { result: `Call to ${number}: ${typeof res.result === 'string' ? res.result : 'started'}` },
                );
            }
        }
    }

    /**
     * Answers a long command: at the end, or after 15 s with {ok, pending} while it goes on.
     *
     * The answer comes only at the end when wait is true.
     *
     * @returns The answer that was sent
     */
    private async longCommand(task: Promise<object>, wait: boolean, answer: (res: object) => void): Promise<Answer> {
        if (wait) {
            const res = (await task) as Answer;
            answer(res);
            return res;
        }
        let timer: ioBroker.Timeout | undefined;
        const early = new Promise<null>(resolve => {
            timer = this.setTimeout(() => resolve(null), PENDING_AFTER_MS);
        });
        const res = (await Promise.race([task, early])) as Answer | null;
        this.clearTimeout(timer);
        if (res) {
            answer(res);
            return res;
        }
        const pending = { ok: true, pending: true, call: this.phone?.current?.id };
        answer(pending);
        void this.background(task);
        return pending;
    }

    private onUnload(callback: () => void): void {
        try {
            this.clearInterval(this.durationTimer);
            this.clearTimeout(this.idleTimer);
            const phone = this.phone;
            this.phone = null;
            if (phone) {
                phone
                    .stop()
                    .catch(() => undefined)
                    .finally(() => callback());
                return;
            }
        } catch {
            // ends below
        }
        callback();
    }
}

/**
 * The rows of the table "Incoming calls" that make sense.
 */
function rulesOf(rows: unknown): IncomingRule[] {
    if (!Array.isArray(rows)) {
        return [];
    }
    const actions = ['agent', 'ignore', 'reject'];
    return (rows as Array<Record<string, unknown>>)
        .filter(r => r && typeof r.number === 'string' && r.number.trim() && actions.includes(String(r.action)))
        .map(r => ({
            number: String(r.number).trim(),
            action: r.action as IncomingRule['action'],
            language: typeof r.language === 'string' ? r.language.trim() : '',
            greeting: typeof r.greeting === 'string' ? r.greeting.trim() : '',
        }));
}

/**
 * A bounded integer; def for a missing or wrong value.
 */
function int(v: unknown, min: number, max: number, def: number): number {
    const n = Number(v);
    return Number.isFinite(n) && v !== '' && v !== null ? Math.max(min, Math.min(max, Math.round(n))) : def;
}

if (require.main !== module) {
    // Export the constructor in compact mode
    module.exports = (options: Partial<utils.AdapterOptions> | undefined) => new SipPhone(options);
} else {
    // otherwise start the instance directly
    (() => new SipPhone())();
}
