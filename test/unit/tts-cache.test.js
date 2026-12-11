'use strict';

const assert = require('node:assert/strict');
const { TtsCache } = require('../../build/lib/tts-cache');

const key = text => ({ instance: 'voice.0', text });
const samples = n => new Int16Array(n);

describe('TTS cache', () => {
    it('synthesizes a text once and answers it again from the cache', async () => {
        const cache = new TtsCache();
        let calls = 0;
        const make = async () => {
            calls++;
            return samples(8000);
        };
        const a = await cache.get(key('Wasseralarm im Keller'), make);
        const b = await cache.get(key('Wasseralarm im Keller'), make);
        assert.equal(calls, 1);
        assert.equal(a, b);
        assert.equal(cache.hits, 1);
        assert.equal(cache.misses, 1);
        assert.equal(cache.usedBytes, 16000);
    });

    it('keeps texts apart by voice, gain and instance', async () => {
        const cache = new TtsCache();
        let calls = 0;
        const make = async () => {
            calls++;
            return samples(10);
        };
        await cache.get({ instance: 'voice.0', text: 'x' }, make);
        await cache.get({ instance: 'voice.0', text: 'x', voice: 'thorsten' }, make);
        await cache.get({ instance: 'voice.0', text: 'x', gainDb: 3 }, make);
        await cache.get({ instance: 'voice.1', text: 'x' }, make);
        assert.equal(calls, 4);
    });

    it('shares one synthesis between two requests at the same time', async () => {
        const cache = new TtsCache();
        let calls = 0;
        let finish = () => undefined;
        const make = () => {
            calls++;
            return new Promise(resolve => (finish = () => resolve(samples(10))));
        };
        const p1 = cache.get(key('x'), make);
        const p2 = cache.get(key('x'), make);
        finish();
        assert.equal(await p1, await p2);
        assert.equal(calls, 1);
    });

    it('does not keep a failed synthesis', async () => {
        const cache = new TtsCache();
        await assert.rejects(
            cache.get(key('x'), async () => {
                throw new Error('voice.0 not running');
            }),
            /not running/,
        );
        assert.equal(cache.size, 0);
        const pcm = await cache.get(key('x'), async () => samples(5));
        assert.equal(pcm.length, 5);
    });

    it('drops the least recently used text first', async () => {
        const cache = new TtsCache(2);
        await cache.get(key('a'), async () => samples(1));
        await cache.get(key('b'), async () => samples(1));
        await cache.get(key('a'), async () => samples(1)); // a is now the most recent
        await cache.get(key('c'), async () => samples(1));
        let calls = 0;
        await cache.get(key('a'), async () => (calls++, samples(1)));
        assert.equal(calls, 0, 'a stays');
        await cache.get(key('b'), async () => (calls++, samples(1)));
        assert.equal(calls, 1, 'b was dropped');
    });

    it('keeps the memory limit', async () => {
        const cache = new TtsCache(50, 40);
        await cache.get(key('a'), async () => samples(10)); // 20 bytes
        await cache.get(key('b'), async () => samples(10)); // 40 bytes
        await cache.get(key('c'), async () => samples(10)); // 60 → a goes
        assert.equal(cache.size, 2);
        assert.equal(cache.usedBytes, 40);
    });
});
