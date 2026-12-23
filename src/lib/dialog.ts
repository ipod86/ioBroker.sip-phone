/*
 * A conversation on the phone with an AI agent (pi-agent) or smart-text2command: greet, then turn by turn — listen to a phrase, turn it
 * into text, ask the agent, speak its answer. Half duplex: while the phone speaks it does not listen, so its own
 * voice coming back on the line is never taken for the caller (talking over the answer comes in a later stage).
 * A short tone every 2 s while the agent thinks tells the caller the line is still there.
 */

import { concat, silence, tone } from './audio/pcm';
import { isGoodbye, listen, phrasesFor, type Transcriber } from './speech';
import type { Call } from './call';
import type { Logger, Timers } from './types';

/** Mark of pi-agent: the answer is a question, the caller should answer (we listen anyway) */
const LISTEN_MARK = /\s*\[\[LISTEN\]\]\s*/g;
/** Mark of the answer that ends the call after it was spoken (answering machine with the agent) */
const HANGUP_MARK = /\s*\[\[HANGUP\]\]\s*/g;

export interface AgentAnswer {
    answer: string;
    /** Language of the answer, when the agent says it */
    language?: string;
}

export interface DialogDeps {
    timers: Timers;
    log: Logger;
    /** Text to 8 kHz speech in a language */
    speak(text: string, language: string): Promise<Int16Array>;
    stt: Transcriber;
    /** Asks the agent; throws on failure */
    ask(text: string, o: { conversation: string; language: string; requestId: string }): Promise<AgentAnswer>;
    /** What was heard and answered, for the states */
    onTurn?(t: { heard: string; answer?: string }): void;
}

export interface DialogOptions {
    language: string;
    /** Own greeting; '' = the built-in one */
    greeting?: string;
    /** Conversation of the agent; one per caller number keeps what was said before */
    conversation: string;
    /** Pause that ends a phrase */
    endSilenceMs: number;
    /** Hang up after this long without a word of the caller */
    idleHangupSec: number;
    /** The agent may end the call with [[HANGUP]] at the end of its answer (answering machine) */
    allowHangup?: boolean;
    /** Lowest level that counts as speech (default of the VAD: 400); lower for short answers of strangers */
    minLevel?: number;
}

/** Waits, with the adapter's timers. */
function delay(timers: Timers, ms: number): Promise<void> {
    return new Promise(resolve => timers.setTimeout(resolve, ms));
}

/**
 * Runs the conversation until either side hangs up.
 */
export async function runDialog(call: Call, deps: DialogDeps, o: DialogOptions): Promise<void> {
    const { timers, log } = deps;
    const phrases = phrasesFor(o.language);
    let turn = 0;
    const connected = (): boolean => call.state === 'connected';
    const say = async (text: string, language = o.language): Promise<void> => {
        if (!connected()) {
            return;
        }
        const pcm = await deps.speak(text, language);
        await call.rtp?.play(concat(pcm, silence(200)));
    };
    const goodbye = async (): Promise<void> => {
        try {
            await say(phrases.goodbye);
        } catch {
            // hung up meanwhile
        }
        await call.hangup();
    };
    try {
        await delay(timers, 300); // the handset comes to the ear
        await say(o.greeting || phrases.greeting);
        let lastWord = Date.now();
        while (connected()) {
            const left = o.idleHangupSec * 1000 - (Date.now() - lastWord);
            if (left <= 0) {
                log.info(`Call with ${call.number}: ${o.idleHangupSec} s without a word, hanging up`);
                await goodbye();
                return;
            }
            const heard = await listen(call, {
                timers,
                waitMs: left,
                ignoreMs: 150,
                vad: {
                    endSilenceMs: o.endSilenceMs,
                    ...(o.minLevel ? { minLevel: o.minLevel, minSpeechMs: 150 } : {}),
                },
            });
            if (heard.kind === 'ended') {
                return;
            }
            if (heard.kind === 'silence') {
                continue;
            }
            lastWord = Date.now();
            let text = '';
            const t0 = Date.now();
            if (heard.kind === 'digit') {
                // digits answer a question of the agent: 1 = yes, 2 = no
                if (heard.digit !== '1' && heard.digit !== '2') {
                    continue;
                }
                text = heard.digit === '1' ? phrases.yes : phrases.no;
            } else {
                try {
                    text = await deps.stt.transcribe(heard.pcm, o.language);
                } catch (e) {
                    log.warn((e as Error).message);
                    await say(phrases.failed);
                    continue;
                }
            }
            const sttMs = Date.now() - t0;
            if (!text) {
                await say(phrases.notUnderstood);
                continue;
            }
            if (isGoodbye(text)) {
                deps.onTurn?.({ heard: text });
                await goodbye();
                return;
            }
            deps.onTurn?.({ heard: text });
            turn++;
            const t1 = Date.now();
            let answer: AgentAnswer;
            try {
                answer = await whileWaiting(
                    call,
                    timers,
                    deps.ask(text, {
                        conversation: o.conversation,
                        language: o.language,
                        requestId: `${call.id}-${turn}`,
                    }),
                );
            } catch (e) {
                log.warn(`Agent: ${(e as Error).message}`);
                await say(phrases.failed);
                lastWord = Date.now();
                continue;
            }
            const agentMs = Date.now() - t1;
            const hangUp = !!o.allowHangup && answer.answer.includes('[[HANGUP]]');
            const reply = answer.answer.replace(LISTEN_MARK, ' ').replace(HANGUP_MARK, ' ').trim();
            deps.onTurn?.({ heard: text, answer: reply });
            if (!reply) {
                if (hangUp) {
                    await call.hangup();
                    return;
                }
                continue;
            }
            const t2 = Date.now();
            const pcm = await deps.speak(reply, answer.language || o.language);
            log.debug(
                `Turn ${turn} with ${call.number}: speech recognition ${sttMs} ms, agent ${agentMs} ms, ` +
                    `speech ${Date.now() - t2} ms`,
            );
            if (connected()) {
                await call.rtp?.play(concat(pcm, silence(200)));
            }
            if (hangUp) {
                await call.hangup();
                return;
            }
            lastWord = Date.now();
        }
    } catch (e) {
        if (connected()) {
            log.warn(`Call with ${call.number}: ${(e as Error).message}`);
            await call.hangup();
        }
    }
}

/**
 * Waits for a promise and plays a soft tone every 2 s meanwhile.
 */
async function whileWaiting<T>(call: Call, timers: Timers, task: Promise<T>): Promise<T> {
    let done = false;
    const beep = concat(tone(660, 90, 0.12), silence(60), tone(660, 90, 0.12));
    const ticker = (async () => {
        while (!done && call.state === 'connected') {
            await delay(timers, 2000);
            if (!done && call.state === 'connected') {
                await call.rtp?.play(beep);
            }
        }
    })().catch(() => undefined);
    try {
        return await task;
    } finally {
        done = true;
        call.rtp?.stopPlaying();
        void ticker;
    }
}
