/*
 * Where the API key of the speech server comes from (native.ttsKeySource), as in ioBroker.pi-agent:
 *  - "adapter": the encrypted field ttsApiKey of this instance
 *  - "central": a credential of the central credential store of admin 8 (system.credentials.*), named by
 *               native.ttsCredentialId
 *  - "system":  the credential of the system-wide AI settings of admin (object system.ai, tab "AI" of the system
 *               settings), when its provider is the provider of the speech output
 * The key is read at every synthesis (spoken texts are cached), so a changed credential needs no restart.
 */

/** A text value, '' for anything else */
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

export type KeySource = 'adapter' | 'central' | 'system';

/** ID of the object with the system-wide AI settings */
export const SYSTEM_AI_OBJECT_ID = 'system.ai';

/** What reading a key needs from the adapter */
export interface KeyHost {
    getForeignObjectAsync(id: string): Promise<{ native?: Record<string, unknown> } | null | undefined>;
    /** Credential of the central store, decrypted ({values: {key}}) */
    getCredential(id: string): Promise<{ values?: Record<string, unknown> } | null | undefined>;
}

/** The key source of a configuration; anything unknown is the key of the adapter */
export function keySourceOf(value: unknown): KeySource {
    return value === 'central' || value === 'system' ? value : 'adapter';
}

/**
 * The API key.
 *
 * @param host reads objects and credentials
 * @param o the settings
 * @param o.source where the key comes from
 * @param o.apiKey the key stored in the adapter
 * @param o.credentialId the credential of the central store
 * @param o.provider the provider of the speech output (openrouter, openai)
 * @returns the key, '' when none is set
 */
export async function resolveApiKey(
    host: KeyHost,
    o: { source: KeySource; apiKey?: string; credentialId?: string; provider: string },
): Promise<string> {
    if (o.source === 'adapter') {
        return String(o.apiKey || '').trim();
    }
    let id = String(o.credentialId || '').trim();
    if (o.source === 'system') {
        const ai = (await host.getForeignObjectAsync(SYSTEM_AI_OBJECT_ID))?.native || {};
        const provider = text(ai.provider);
        if (provider !== o.provider) {
            throw new Error(
                provider
                    ? `the system-wide AI settings of admin use ${provider}, not ${o.provider}`
                    : 'the system-wide AI settings of admin have no provider (System settings, tab "AI")',
            );
        }
        id = text(ai.credentialId);
        if (!id) {
            throw new Error('the system-wide AI settings of admin name no credential');
        }
    }
    if (!id) {
        throw new Error('no credential chosen');
    }
    const credential = await host.getCredential(id);
    const key = text(credential?.values?.key);
    if (!key) {
        throw new Error(`the credential ${id} has no key`);
    }
    return key;
}
