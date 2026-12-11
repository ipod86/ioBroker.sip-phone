/*
 * Which numbers this phone may call: never an emergency number (a false alarm there costs others' lives and the
 * owner a fine), only numbers of the allow list, and not more calls per hour than set. The FRITZ!Box call barring
 * (Rufsperre) is the second line of defence.
 */

const EMERGENCY = new Set(['110', '112', '911', '999', '000', '118', '119', '19222', '116117']);

export type Verdict =
    | {
          ok: true;
      }
    | {
          ok: false;
          reason: 'NOT_ALLOWED' | 'BAD_REQUEST';
          error: string;
      };

/**
 * A dialled number reduced to what the exchange sees: digits, * and #, a leading + kept; '' when nothing is left.
 */
export function cleanNumber(number: unknown): string {
    const s = typeof number === 'string' || typeof number === 'number' ? String(number).trim() : '';
    const plus = s.startsWith('+') ? '+' : '';
    return plus + s.replace(/[^0-9*#]/g, '');
}

/**
 * true for an emergency number, also behind a country code or the international prefix
 */
export function isEmergency(number: string): boolean {
    const n = number.replace(/^(\+|00)\d{1,3}(?=\d{3,6}$)/, '');
    if (EMERGENCY.has(number.replace(/^\+/, '')) || EMERGENCY.has(n)) {
        return true;
    }
    // with an outside line prefix (0 or 9) in front
    return /^[09]/.test(number) && EMERGENCY.has(number.slice(1));
}

/**
 * Turns one line of the allow list into a test. `*` stands for any digits, `?` for one digit; everything else must
 * match as written. `**6*` allows every internal phone **6…, `0171*` every number that starts with 0171.
 *
 * @returns null for an empty line or a comment
 */
export function patternToRegExp(pattern: string): RegExp | null {
    const p = pattern.trim();
    if (!p || p.startsWith('#')) {
        return null;
    }
    // a lone * must not allow everything by accident: it needs at least one digit in front
    if (/^\*+$/.test(p) && p !== '**') {
        return null;
    }
    let re = '';
    for (let i = 0; i < p.length; i++) {
        const ch = p[i];
        // ** at the start is the FRITZ!Box prefix of internal numbers, not two wildcards
        if (i === 0 && p.startsWith('**')) {
            re += '\\*\\*';
            i++;
        } else if (ch === '*') {
            re += '[0-9*#]*';
        } else if (ch === '?') {
            re += '[0-9]';
        } else {
            re += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
        }
    }
    return new RegExp(`^${re}$`);
}

/**
 * Checks a clean number against the rules; allowList has one pattern per line.
 */
export function checkNumber(number: string, allowList: string): Verdict {
    if (!number || !/^\+?[0-9*#]{2,32}$/.test(number)) {
        return { ok: false, reason: 'BAD_REQUEST', error: `"${number}" is not a phone number` };
    }
    if (isEmergency(number)) {
        return { ok: false, reason: 'NOT_ALLOWED', error: 'Emergency numbers are never called by this adapter' };
    }
    const tests = String(allowList || '')
        .split(/\r?\n|,/)
        .map(patternToRegExp)
        .filter((t): t is RegExp => t !== null);
    if (!tests.length) {
        // empty list: only internal phones of the FRITZ!Box
        if (/^\*\*\d{1,4}$/.test(number)) {
            return { ok: true };
        }
        return {
            ok: false,
            reason: 'NOT_ALLOWED',
            error: `${number} is not allowed: the allow list is empty, so only internal numbers (**…) may be called`,
        };
    }
    if (tests.some(t => t.test(number))) {
        return { ok: true };
    }
    return { ok: false, reason: 'NOT_ALLOWED', error: `${number} is not in the allow list of the adapter settings` };
}

/** Counts calls per hour. */
export class RateLimit {
    private times: number[] = [];

    /** @param perHour - Allowed calls per hour, 0 = no limit */
    constructor(private readonly perHour: number) {}

    /**
     * true when one more call is allowed (and counts it)
     */
    take(now = Date.now()): boolean {
        this.times = this.times.filter(t => now - t < 3_600_000);
        if (this.perHour > 0 && this.times.length >= this.perHour) {
            return false;
        }
        this.times.push(now);
        return true;
    }
}
