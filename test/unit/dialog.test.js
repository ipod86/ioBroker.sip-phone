'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Vad } = require('../../build/lib/audio/vad');
const { tone, silence } = require('../../build/lib/audio/pcm');
const { isYes, isNo, isGoodbye, toWav, phrasesFor } = require('../../build/lib/speech');
const { runDialog } = require('../../build/lib/dialog');

const timers = { setTimeout, clearTimeout, setInterval, clearInterval };
const log = { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined };
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** 20 ms frames of a signal */
function frames(pcm) {
    const out = [];
    for (let i = 0; i + 160 <= pcm.length; i += 160) {
        out.push(pcm.subarray(i, i + 160));
    }
    return out;
}

/** Low noise like a phone line */
function noise(ms, level = 60) {
    const out = new Int16Array(ms * 8);
    for (let i = 0; i < out.length; i++) {
        out[i] = Math.round((Math.random() * 2 - 1) * level);
    }
    return out;
}

describe('VAD', () => {
    it('finds a phrase between pauses and keeps the start', () => {
        const vad = new Vad({ endSilenceMs: 600 });
        const got = [];
        for (const f of frames(new Int16Array([...noise(500), ...tone(300, 800), ...noise(1000)]))) {
            const p = vad.push(f);
            if (p) {
                got.push(p);
            }
        }
        assert.equal(got.length, 1);
        const ms = got[0].length / 8;
        // 800 ms speech + up to 300 ms before + 200 ms of the pause
        assert.ok(ms >= 900 && ms <= 1400, `${ms} ms`);
    });

    it('ignores a click and silence', () => {
        const vad = new Vad();
        for (const f of frames(new Int16Array([...noise(500), ...tone(300, 100), ...noise(1500)]))) {
            assert.equal(vad.push(f), null);
        }
    });

    it('cuts a phrase that does not end', () => {
        const vad = new Vad({ maxPhraseMs: 2000 });
        let got = null;
        for (const f of frames(tone(300, 5000))) {
            got = vad.push(f) || got;
        }
        assert.ok(got && got.length / 8 <= 2000);
    });
});

describe('Words of the phone', () => {
    it('yes and no in several languages, with polite words', () => {
        assert.ok(isYes('Ja, bitte.'));
        assert.ok(isYes('да да'));
        assert.ok(isYes('Yes'));
        assert.ok(!isYes('ja, aber später'));
        assert.ok(isNo('Nein danke'));
        assert.ok(isNo('нет'));
    });

    it('goodbye only as a short phrase', () => {
        assert.ok(isGoodbye('Tschüss!'));
        assert.ok(isGoodbye('Auf Wiederhören'));
        assert.ok(isGoodbye('Okay, auch wiedersehen.')); // heard live 2026-12-11
        assert.ok(isGoodbye('Пока'));
        assert.ok(isGoodbye('Ну всё, до свидания'));
        assert.ok(isGoodbye('Bye bye'));
        assert.ok(!isGoodbye('Wie warm ist es im Wohnzimmer?'));
        assert.ok(!isGoodbye('Schreib meiner Frau tschüss und dass ich später komme, bitte jetzt gleich'));
    });

    it('built-in phrases fall back to English', () => {
        assert.equal(phrasesFor('ru').yes, 'да');
        assert.equal(phrasesFor('xx').greeting, phrasesFor('en').greeting);
    });

    it('writes a WAV file', () => {
        const wav = toWav(new Int16Array(800));
        assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
        assert.equal(wav.readUInt32LE(24), 8000);
        assert.equal(wav.length, 44 + 1600);
    });
});

/** A connected call without network */
function fakeCall() {
    const call = new EventEmitter();
    call.id = 'c1';
    call.number = '**611';
    call.state = 'connected';
    call.played = [];
    call.rtp = new EventEmitter();
    call.rtp.play = async pcm => {
        call.played.push(pcm.length);
        await sleep(Math.min(200, pcm.length / 8));
    };
    call.rtp.stopPlaying = () => undefined;
    call.hangups = 0;
    call.hangup = async () => {
        call.hangups++;
        call.state = 'ended';
        call.emit('end', 'answered');
    };
    /** Speaks a phrase once the phone listens */
    call.say = async () => {
        while (!call.rtp.listenerCount('audio')) {
            await sleep(10);
        }
        await sleep(200); // after the echo guard
        for (const f of frames(new Int16Array([...noise(200), ...tone(300, 500), ...noise(900)]))) {
            call.rtp.emit('audio', f);
        }
    };
    /** Presses a digit once the phone listens */
    call.press = async digit => {
        while (!call.rtp.listenerCount('audio')) {
            await sleep(10);
        }
        call.emit('dtmf', digit);
    };
    return call;
}

describe('Conversation with the agent', function () {
    this.timeout(15_000);

    it('greets, asks the agent, speaks the answer and ends on goodbye', async () => {
        const call = fakeCall();
        const spoken = [];
        const asked = [];
        const texts = ['Wie warm ist es im Wohnzimmer?', 'Tschüss'];
        const turns = [];
        const done = runDialog(
            call,
            {
                timers,
                log,
                speak: async (text, language) => {
                    spoken.push({ text, language });
                    return silence(100);
                },
                stt: { transcribe: async () => texts.shift() },
                ask: async (text, o) => {
                    asked.push({ text, ...o });
                    return { answer: 'Im Wohnzimmer sind es 21 Grad. [[LISTEN]]', language: 'de' };
                },
                onTurn: t => turns.push(t),
            },
            { language: 'de', conversation: 'phone:**611', endSilenceMs: 600, idleHangupSec: 20 },
        );
        await call.say();
        await call.say();
        await done;
        assert.equal(spoken[0].text, phrasesFor('de').greeting);
        assert.deepEqual(asked, [
            {
                text: 'Wie warm ist es im Wohnzimmer?',
                conversation: 'phone:**611',
                language: 'de',
                requestId: 'c1-1',
            },
        ]);
        assert.equal(spoken[1].text, 'Im Wohnzimmer sind es 21 Grad.');
        assert.equal(spoken.at(-1).text, phrasesFor('de').goodbye);
        assert.equal(call.hangups, 1);
        assert.equal(turns.find(t => t.answer).answer, 'Im Wohnzimmer sind es 21 Grad.');
    });

    it('speaks the answer in the language the agent names', async () => {
        const call = fakeCall();
        const spoken = [];
        const texts = ['Какая температура?', 'пока'];
        const done = runDialog(
            call,
            {
                timers,
                log,
                speak: async (text, language) => {
                    spoken.push({ text, language });
                    return silence(100);
                },
                stt: { transcribe: async () => texts.shift() },
                ask: async () => ({ answer: '21 градус.', language: 'ru' }),
            },
            { language: 'de', conversation: 'x', endSilenceMs: 600, idleHangupSec: 20 },
        );
        await call.say();
        await call.say();
        await done;
        assert.deepEqual(spoken[1], { text: '21 градус.', language: 'ru' });
    });

    it('turns the digit 1 into yes for a question of the agent', async () => {
        const call = fakeCall();
        const asked = [];
        const done = runDialog(
            call,
            {
                timers,
                log,
                speak: async () => silence(100),
                stt: { transcribe: async () => 'Tschüss' },
                ask: async text => {
                    asked.push(text);
                    return { answer: 'Erledigt.' };
                },
            },
            { language: 'de', conversation: 'x', endSilenceMs: 600, idleHangupSec: 20 },
        );
        await call.press('1');
        await call.say();
        await done;
        assert.deepEqual(asked, ['ja']);
    });

    it('says it did not understand an empty recognition, and hangs up after silence', async () => {
        const call = fakeCall();
        const spoken = [];
        const done = runDialog(
            call,
            {
                timers,
                log,
                speak: async text => {
                    spoken.push(text);
                    return silence(100);
                },
                stt: { transcribe: async () => '' },
                ask: async () => assert.fail('no question'),
            },
            { language: 'en', conversation: 'x', endSilenceMs: 600, idleHangupSec: 5 },
        );
        await call.say();
        await done;
        assert.deepEqual(spoken, [phrasesFor('en').greeting, phrasesFor('en').notUnderstood, phrasesFor('en').goodbye]);
        assert.equal(call.hangups, 1);
    });

    it('answers a failure of the agent and goes on', async () => {
        const call = fakeCall();
        const spoken = [];
        const texts = ['Licht an', 'bye'];
        const done = runDialog(
            call,
            {
                timers,
                log,
                speak: async text => {
                    spoken.push(text);
                    return silence(100);
                },
                stt: { transcribe: async () => texts.shift() },
                ask: async () => {
                    throw new Error('pi-agent.0 not running');
                },
            },
            { language: 'en', conversation: 'x', endSilenceMs: 600, idleHangupSec: 20 },
        );
        await call.say();
        await call.say();
        await done;
        assert.equal(spoken[1], phrasesFor('en').failed);
        assert.equal(spoken.at(-1), phrasesFor('en').goodbye);
    });
});
