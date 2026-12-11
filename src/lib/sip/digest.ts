/*
 * HTTP Digest authentication for SIP (RFC 2617, RFC 3261 section 22). The FRITZ!Box asks for MD5 without qop
 * (stage 0, FRITZ!OS 7.57); qop=auth and SHA-256 (RFC 7616/8760) are supported for other registrars.
 */

import { createHash, randomBytes } from 'node:crypto';

export interface Challenge {
    realm: string;
    nonce: string;
    /** Opaque value to return */
    opaque?: string;
    /** MD5, MD5-sess, SHA-256 … */
    algorithm?: string;
    /** Offered qop values */
    qop?: string;
    /** The nonce was stale, the password may be right */
    stale?: boolean;
}

export interface Credentials {
    username: string;
    password: string;
    method: string;
    uri: string;
    nc?: number;
    cnonce?: string;
}

/**
 * Parses a WWW-Authenticate or Proxy-Authenticate value; null when it is no Digest challenge.
 */
export function parseChallenge(value: string): Challenge | null {
    if (!/^\s*Digest\s/i.test(value || '')) {
        return null;
    }
    const p: Record<string, string> = {};
    for (const m of value
        .replace(/^\s*Digest\s+/i, '')
        .matchAll(/([A-Za-z0-9_-]+)\s*=\s*("((?:[^"\\]|\\.)*)"|[^,\s]+)/g)) {
        p[m[1].toLowerCase()] = m[3] !== undefined ? m[3] : m[2];
    }
    if (p.nonce === undefined || p.realm === undefined) {
        return null;
    }
    return {
        realm: p.realm,
        nonce: p.nonce,
        opaque: p.opaque,
        algorithm: p.algorithm,
        qop: p.qop,
        stale: String(p.stale).toLowerCase() === 'true',
    };
}

function hasher(algorithm: string): (s: string) => string {
    const name = /^SHA-256/i.test(algorithm || '') ? 'sha256' : 'md5';
    return s => createHash(name).update(s).digest('hex');
}

/**
 * Builds the value of the Authorization (or Proxy-Authorization) header.
 */
export function authorize(ch: Challenge, req: Credentials): string {
    const algorithm = ch.algorithm || 'MD5';
    const h = hasher(algorithm);
    const qops = (ch.qop || '')
        .split(',')
        .map(s => s.trim().toLowerCase())
        .filter(Boolean);
    const qop = qops.includes('auth') ? 'auth' : '';
    const nc = (req.nc || 1).toString(16).padStart(8, '0');
    const cnonce = req.cnonce || randomBytes(8).toString('hex');
    let ha1 = h(`${req.username}:${ch.realm}:${req.password}`);
    if (/-sess$/i.test(algorithm)) {
        ha1 = h(`${ha1}:${ch.nonce}:${cnonce}`);
    }
    const ha2 = h(`${req.method}:${req.uri}`);
    const response = qop ? h(`${ha1}:${ch.nonce}:${nc}:${cnonce}:${qop}:${ha2}`) : h(`${ha1}:${ch.nonce}:${ha2}`);
    const parts = [
        `username="${req.username}"`,
        `realm="${ch.realm}"`,
        `nonce="${ch.nonce}"`,
        `uri="${req.uri}"`,
        `response="${response}"`,
        `algorithm=${algorithm}`,
    ];
    if (qop) {
        parts.push(`qop=${qop}`, `nc=${nc}`, `cnonce="${cnonce}"`);
    }
    if (ch.opaque !== undefined) {
        parts.push(`opaque="${ch.opaque}"`);
    }
    return `Digest ${parts.join(', ')}`;
}
