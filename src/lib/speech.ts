/*
 * Listening in a call: wait for a phrase of the other side (or a digit), turn it into text with the speech
 * recognition of ioBroker.voice or an OpenAI compatible server, and understand the few words the phone itself must
 * know — yes, no and goodbye — in German, English and Russian (and the yes/no of the other adapter languages).
 */

import { RATE } from './audio/pcm';
import { Vad, type VadOptions } from './audio/vad';
import type { Call } from './call';
import type { Timers } from './types';

export type Heard =
    { kind: 'phrase'; pcm: Int16Array } | { kind: 'digit'; digit: string } | { kind: 'silence' } | { kind: 'ended' };

/**
 * Waits for one phrase or one digit of the other side.
 *
 * o.waitMs is the time for the phrase to start (a phrase that has started is heard to its end); audio of the first
 * o.ignoreMs milliseconds is dropped (the tail of what we just said).
 */
export function listen(
    call: Call,
    o: { timers: Timers; waitMs: number; ignoreMs?: number; vad?: VadOptions },
): Promise<Heard> {
    const rtp = call.rtp;
    if (!rtp || call.state !== 'connected') {
        return Promise.resolve({ kind: 'ended' });
    }
    return new Promise(resolve => {
        const vad = new Vad(o.vad);
        const ignoreUntil = Date.now() + (o.ignoreMs ?? 0);
        let timer: unknown = null;
        const handlers: { audio?: (f: Int16Array) => void; digit?: (d: string) => void; end?: () => void } = {};
        const finish = (h: Heard): void => {
            o.timers.clearTimeout(timer);
            if (handlers.audio) {
                rtp.removeListener('audio', handlers.audio);
            }
            if (handlers.digit) {
                call.removeListener('dtmf', handlers.digit);
            }
            if (handlers.end) {
                call.removeListener('end', handlers.end);
            }
            resolve(h);
        };
        const giveUp = (): void => {
            if (vad.speaking) {
                timer = o.timers.setTimeout(giveUp, 500); // let the phrase end
                return;
            }
            finish({ kind: 'silence' });
        };
        handlers.audio = frame => {
            if (Date.now() < ignoreUntil) {
                return;
            }
            const phrase = vad.push(frame);
            if (phrase) {
                finish({ kind: 'phrase', pcm: phrase });
            }
        };
        handlers.digit = d => finish({ kind: 'digit', digit: d });
        handlers.end = () => finish({ kind: 'ended' });
        rtp.on('audio', handlers.audio);
        call.on('dtmf', handlers.digit);
        call.once('end', handlers.end);
        timer = o.timers.setTimeout(giveUp, Math.max(100, o.waitMs));
    });
}

/** Turns speech into text */
export interface Transcriber {
    transcribe(pcm: Int16Array, language?: string): Promise<string>;
}

/** 16-bit samples as little endian bytes */
export function pcmBytes(pcm: Int16Array): Buffer {
    const buf = Buffer.alloc(pcm.length * 2);
    for (let i = 0; i < pcm.length; i++) {
        buf.writeInt16LE(pcm[i], i * 2);
    }
    return buf;
}

/** A WAV file of 8 kHz mono samples */
export function toWav(pcm: Int16Array, rate = RATE): Buffer {
    const data = pcmBytes(pcm);
    const head = Buffer.alloc(44);
    head.write('RIFF', 0);
    head.writeUInt32LE(36 + data.length, 4);
    head.write('WAVE', 8);
    head.write('fmt ', 12);
    head.writeUInt32LE(16, 16);
    head.writeUInt16LE(1, 20); // PCM
    head.writeUInt16LE(1, 22); // mono
    head.writeUInt32LE(rate, 24);
    head.writeUInt32LE(rate * 2, 28);
    head.writeUInt16LE(2, 32);
    head.writeUInt16LE(16, 34);
    head.write('data', 36);
    head.writeUInt32LE(data.length, 40);
    return Buffer.concat([head, data]);
}

/**
 * Speech recognition of an ioBroker.voice instance (sendTo transcribe with raw PCM).
 */
export function voiceTranscriber(
    sendTo: (instance: string, command: string, message: unknown, opts: { timeout: number }) => Promise<unknown>,
    instance: string,
): Transcriber {
    return {
        async transcribe(pcm, language) {
            const msg: Record<string, unknown> = { pcm: pcmBytes(pcm).toString('base64'), sampleRate: RATE };
            if (language) {
                msg.language = language;
            }
            const res = (await sendTo(instance, 'transcribe', msg, { timeout: 30_000 })) as
                { text?: string; error?: string } | null | undefined;
            if (!res || res.error) {
                throw new Error(
                    `speech recognition of ${instance} failed: ${res?.error || 'no answer (is the instance running?)'}`,
                );
            }
            return String(res.text || '').trim();
        },
    };
}

/**
 * Speech recognition of an OpenAI compatible server (POST <url>/audio/transcriptions with a WAV file).
 *
 * @param url - Base URL such as http://host:8000/v1, or the full URL of the transcriptions endpoint
 */
export function httpTranscriber(url: string, o: { apiKey?: string; model?: string } = {}): Transcriber {
    const base = url.trim().replace(/\/+$/, '');
    const endpoint = /\/audio\/transcriptions$/.test(base) ? base : `${base}/audio/transcriptions`;
    return {
        async transcribe(pcm, language) {
            const form = new FormData();
            form.append('file', new Blob([toWav(pcm)], { type: 'audio/wav' }), 'speech.wav');
            form.append('model', o.model || 'whisper-1');
            form.append('response_format', 'json');
            if (language) {
                form.append('language', language);
            }
            const res = await fetch(endpoint, {
                method: 'POST',
                body: form,
                headers: o.apiKey ? { Authorization: `Bearer ${o.apiKey}` } : {},
                signal: AbortSignal.timeout(30_000),
            });
            if (!res.ok) {
                throw new Error(`speech recognition ${endpoint}: HTTP ${res.status}`);
            }
            const json = (await res.json()) as { text?: string };
            return String(json.text || '').trim();
        },
    };
}

/** Lower case words without punctuation */
export function words(text: string): string[] {
    return text
        .toLowerCase()
        .replace(/ё/g, 'е')
        .split(/[^\p{L}\p{N}']+/u)
        .filter(Boolean);
}

const YES = new Set([
    'ja',
    'jawohl',
    'jo',
    'klar',
    'genau',
    'richtig',
    'okay',
    'ok',
    'yes',
    'yeah',
    'yep',
    'ya',
    'sure',
    'да',
    'ага',
    'конечно',
    'угу',
    'oui',
    'si',
    'sì',
    'sim',
    'tak',
    'так',
    '是',
]);
const NO = new Set(['nein', 'nö', 'no', 'nope', 'нет', 'non', 'nie', 'nee', 'ні', '否']);
const POLITE = new Set(['bitte', 'danke', 'please', 'thanks', 'пожалуйста', 'спасибо']);

/** true when the text is a yes ("ja", "ja bitte", "да, да") and nothing else */
export function isYes(text: string): boolean {
    const w = words(text).filter(x => !POLITE.has(x));
    return w.length > 0 && w.every(x => YES.has(x));
}

/** true when the text is a no and nothing else */
export function isNo(text: string): boolean {
    const w = words(text).filter(x => !POLITE.has(x));
    return w.length > 0 && w.every(x => NO.has(x));
}

const GOODBYE = [
    // also without "auf": speech recognition makes "auch wiedersehen" of a quick "auf Wiedersehen"
    /\bwieder(hö|ho)ren\b/,
    /\bwiedersehen\b/,
    /\btsch(ü|u)ss?\b/,
    /\bciao\b/,
    /\b(good ?)?bye\b/,
    /\bdas wars?\b/,
    /\bdas war'?s\b/,
    /\bthat'?s all\b/,
    /(^|\s)пока(\s|$)/,
    /до свидания/,
    /всего (доброго|хорошего)/,
    /(^|\s)это вс[её](\s|$)/,
];

/** true for a short phrase that ends the call ("Tschüss", "auf Wiederhören", "пока") */
export function isGoodbye(text: string): boolean {
    const w = words(text);
    if (!w.length || w.length > 6) {
        return false;
    }
    const t = ` ${w.join(' ')} `.replace(/ё/g, 'е');
    return GOODBYE.some(re => re.test(t));
}

/** What the phone says itself, per language */
export interface Phrases {
    greeting: string;
    notUnderstood: string;
    failed: string;
    goodbye: string;
    yes: string;
    no: string;
}

const PHRASES: Record<string, Phrases> = {
    de: {
        greeting: 'Hallo, hier ist ioBroker. Was kann ich für dich tun?',
        notUnderstood: 'Das habe ich nicht verstanden. Bitte noch einmal.',
        failed: 'Das hat leider nicht geklappt. Bitte versuche es noch einmal.',
        goodbye: 'Auf Wiederhören.',
        yes: 'ja',
        no: 'nein',
    },
    en: {
        greeting: 'Hello, this is ioBroker. What can I do for you?',
        notUnderstood: 'I did not understand that. Please say it again.',
        failed: 'Sorry, that did not work. Please try again.',
        goodbye: 'Goodbye.',
        yes: 'yes',
        no: 'no',
    },
    ru: {
        greeting: 'Здравствуйте, это ioBroker. Чем могу помочь?',
        notUnderstood: 'Я не понял. Повторите, пожалуйста.',
        failed: 'К сожалению, не получилось. Попробуйте ещё раз.',
        goodbye: 'До свидания.',
        yes: 'да',
        no: 'нет',
    },
};

/** The phrases of a language; English for a language without its own */
export function phrasesFor(language: string): Phrases {
    return PHRASES[language] || PHRASES.en;
}
