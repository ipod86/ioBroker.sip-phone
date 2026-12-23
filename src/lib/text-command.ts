/*
 * The conversation partner without AI: ioBroker.smart-text2command understands German and English commands for the
 * devices the user has released there. One phrase of the caller is one processText request; a question back
 * ("Which room?") stays open until the next phrase answers it.
 */

import { randomUUID } from 'node:crypto';
import { isNo, isYes, languageKey } from './speech';
import type { AgentAnswer } from './dialog';

/** The languages smart-text2command understands */
const WORDS: Record<string, { yes: string; cancel: string }> = {
    de: { yes: 'ja', cancel: 'abbrechen' },
    en: { yes: 'yes', cancel: 'cancel' },
};

/** Questions of an own intent: "yes" and "no" can be the answer itself there */
const OWN_QUESTIONS = ['parameter', 'sendToOption'];

/** Longest text it takes */
const MAX_TEXT = 1000;

interface CommandResult {
    status?: string;
    response?: string;
    error?: string;
    errorCode?: string;
    clarification?: { id?: string; key?: string };
}

/** true when smart-text2command understands the language */
export function textCommandSpeaks(language: string): boolean {
    return Object.hasOwn(WORDS, languageKey(language));
}

/**
 * Asks smart-text2command, for one call: keeps its open question between the phrases.
 *
 * @param sendTo sendTo with a timeout
 * @param instance the instance, e.g. smart-text2command.0
 */
export function textCommandAsker(
    sendTo: (instance: string, command: string, message: unknown, opts: { timeout: number }) => Promise<unknown>,
    instance: string,
): (text: string, o: { language: string }) => Promise<AgentAnswer> {
    const sessionId = `phone-${randomUUID()}`;
    let open: { id: string; key: string } | null = null;
    return async (text, o) => {
        const language = languageKey(o.language);
        const own = WORDS[language];
        let phrase = text.trim().slice(0, MAX_TEXT);
        if (open && own && !OWN_QUESTIONS.includes(open.key)) {
            // it knows only the bare "ja", and no "nein" at all: a no ends its question
            phrase = isYes(phrase) ? own.yes : isNo(phrase) ? own.cancel : phrase;
        }
        const res = (await sendTo(
            instance,
            'processText',
            {
                requestId: randomUUID(),
                sessionId,
                language,
                text: phrase,
                mode: 'execute',
                ...(open ? { clarificationId: open.id } : {}),
            },
            { timeout: 30_000 },
        )) as CommandResult | null | undefined;
        if (!res || typeof res !== 'object') {
            throw new Error(`no answer of ${instance} (is it running?)`);
        }
        if (res.error || typeof res.response !== 'string') {
            throw new Error(`${instance}: ${res.error || 'answer without a text'}`);
        }
        const next = res.status === 'clarification' ? res.clarification : undefined;
        open = next?.id ? { id: next.id, key: next.key || '' } : null;
        return { answer: res.response, language };
    };
}
