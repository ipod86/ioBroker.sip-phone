/*
 * What is said in a call: text through the TTS of ioBroker.voice (Piper, local; answer = base64 WAV), or an audio
 * file given as http(s) URL, iobfile://<adapter>.<n>/<path>, data URL or base64. Paths on the host disk are not
 * accepted (rule 7 of the shared command catalog).
 */

import { decodeAudio } from './audio/pcm';

const MAX_FILE = 20 * 1024 * 1024;

/** The adapter functions media needs */
export interface MediaHost {
    /** sendTo with a timeout */
    sendTo(instance: string, command: string, message: unknown, opts?: { timeout: number }): Promise<unknown>;
    /** File API */
    readFile(id: string, file: string): Promise<Buffer | string>;
}

/**
 * Speech from text as 8 kHz samples.
 */
export async function synthesize(
    host: MediaHost,
    o: { instance: string; voice?: string; text: string; gainDb?: number; ffmpeg?: string },
): Promise<Int16Array> {
    const text = String(o.text || '').trim();
    if (!text) {
        throw new Error('no text');
    }
    if (text.length > 1000) {
        throw new Error('the text is longer than 1000 characters');
    }
    const msg: { text: string; format: string; voice?: string } = { text, format: 'wav' };
    if (o.voice) {
        msg.voice = o.voice;
    }
    const res = (await host.sendTo(o.instance, 'synthesize', msg, { timeout: 60_000 })) as
        { audio?: string; error?: string } | null | undefined;
    if (!res || res.error || !res.audio) {
        throw new Error(`TTS of ${o.instance} failed: ${res?.error || 'no answer (is the instance running?)'}`);
    }
    return decodeAudio(Buffer.from(res.audio, 'base64'), { gainDb: o.gainDb, ffmpeg: o.ffmpeg });
}

/**
 * Reads an audio file: URL, iobfile://, data URL or base64.
 */
export async function readMedia(host: MediaHost, file: string): Promise<Buffer> {
    const f = String(file || '').trim();
    if (/^https?:\/\//i.test(f)) {
        const res = await fetch(f, { signal: AbortSignal.timeout(30_000) });
        if (!res.ok) {
            throw new Error(`${f}: HTTP ${res.status}`);
        }
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > MAX_FILE) {
            throw new Error('the file is larger than 20 MB');
        }
        return buf;
    }
    const iob = /^iobfile:\/\/([^/]+)\/(.+)$/i.exec(f);
    if (iob) {
        const data = await host.readFile(iob[1], iob[2]);
        return Buffer.isBuffer(data) ? data : Buffer.from(data);
    }
    const dataUrl = /^data:[^;,]*;base64,(.*)$/is.exec(f);
    if (dataUrl) {
        return Buffer.from(dataUrl[1], 'base64');
    }
    if (f.length > 100 && /^[A-Za-z0-9+/=\s]+$/.test(f)) {
        return Buffer.from(f, 'base64');
    }
    throw new Error('file must be an http(s) URL, iobfile://<instance>/<path>, a data URL or base64');
}

/**
 * Audio from a file as 8 kHz samples.
 */
export async function loadFile(
    host: MediaHost,
    o: { file: string; gainDb?: number; ffmpeg?: string },
): Promise<Int16Array> {
    return decodeAudio(await readMedia(host, o.file), { gainDb: o.gainDb, ffmpeg: o.ffmpeg });
}
