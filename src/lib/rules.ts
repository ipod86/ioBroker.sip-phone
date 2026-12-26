/*
 * The rules for incoming calls as they come from the settings.
 */

import type { IncomingRule } from './phone';

const ACTIONS = ['agent', 'ignore', 'reject', 'voicemail', 'script'];

/**
 * The rows of the table "Incoming calls" that make sense.
 */
export function rulesOf(rows: unknown): IncomingRule[] {
    if (!Array.isArray(rows)) {
        return [];
    }
    const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
    return (rows as Array<Record<string, unknown>>)
        .filter(r => r && text(r.number) && ACTIONS.includes(String(r.action)))
        .map(r => ({
            number: text(r.number),
            action: r.action as IncomingRule['action'],
            language: text(r.language),
            greeting: text(r.greeting),
            pin: r.pin !== false,
            script: text(r.script),
        }));
}
