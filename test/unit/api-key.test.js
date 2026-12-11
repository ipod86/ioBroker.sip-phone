'use strict';

const assert = require('node:assert/strict');
const { resolveApiKey, keySourceOf } = require('../../build/lib/api-key');

/** A fake adapter with system.ai and two credentials */
function host(ai) {
    const creds = {
        'system.credentials.openrouter': { values: { key: 'or-key' } },
        'system.credentials.empty': { values: {} },
    };
    return {
        getForeignObjectAsync: async id => (id === 'system.ai' ? ai : null),
        getCredential: async id => {
            if (!creds[id]) {
                throw new Error(`${id} not found`);
            }
            return creds[id];
        },
    };
}

describe('API key of the speech server', () => {
    it('stored in the adapter', async () => {
        assert.equal(keySourceOf(undefined), 'adapter');
        assert.equal(keySourceOf('other'), 'adapter');
        assert.equal(
            await resolveApiKey(host(null), { source: 'adapter', apiKey: ' k ', provider: 'openrouter' }),
            'k',
        );
    });

    it('a credential of the central store', async () => {
        const h = host(null);
        const key = await resolveApiKey(h, {
            source: 'central',
            credentialId: 'system.credentials.openrouter',
            provider: 'openrouter',
        });
        assert.equal(key, 'or-key');
        await assert.rejects(resolveApiKey(h, { source: 'central', provider: 'openrouter' }), /no credential chosen/);
        await assert.rejects(
            resolveApiKey(h, { source: 'central', credentialId: 'system.credentials.empty', provider: 'openrouter' }),
            /has no key/,
        );
    });

    it('the system-wide AI settings, only for the same provider', async () => {
        const ai = { native: { provider: 'openrouter', credentialId: 'system.credentials.openrouter' } };
        assert.equal(await resolveApiKey(host(ai), { source: 'system', provider: 'openrouter' }), 'or-key');
        await assert.rejects(
            resolveApiKey(host(ai), { source: 'system', provider: 'openai' }),
            /use openrouter, not openai/,
        );
        await assert.rejects(resolveApiKey(host(null), { source: 'system', provider: 'openrouter' }), /no provider/);
        await assert.rejects(
            resolveApiKey(host({ native: { provider: 'openrouter' } }), { source: 'system', provider: 'openrouter' }),
            /name no credential/,
        );
    });
});
