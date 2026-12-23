'use strict';

const assert = require('node:assert/strict');
const { textCommandAsker, textCommandSpeaks } = require('../../build/lib/text-command');
const { phrasesFor } = require('../../build/lib/speech');

/** ioBroker.smart-text2command that gives the prepared answers and keeps the requests */
function fake(...answers) {
    const sent = [];
    const ask = textCommandAsker(async (instance, command, message, opts) => {
        sent.push({ instance, command, message, opts });
        return answers.shift();
    }, 'smart-text2command.0');
    return { ask: (text, language = 'de') => ask(text, { language }), sent };
}
const question = (id, key = 'room') => ({
    status: 'clarification',
    response: 'Welchen Raum meinst du?',
    clarification: { id, key },
});
const done = { status: 'success', response: 'Der Befehl wurde übergeben.' };

describe('smart-text2command as conversation partner', () => {
    it('knows its languages', () => {
        assert.ok(textCommandSpeaks('de'));
        assert.ok(textCommandSpeaks('de-DE'));
        assert.ok(textCommandSpeaks('EN'));
        assert.ok(!textCommandSpeaks('ru'));
        assert.ok(!textCommandSpeaks(''));
        assert.ok(!textCommandSpeaks('constructor'));
        assert.match(phrasesFor('ru').languageUnsupported, /немецкий/);
    });

    it('sends a phrase to be executed, in the format processText accepts', async () => {
        const { ask, sent } = fake(done);
        assert.deepEqual(await ask(' Schalte die Lampe ein ', 'de-DE'), { answer: done.response, language: 'de' });
        const { instance, command, message, opts } = sent[0];
        assert.equal(instance, 'smart-text2command.0');
        assert.equal(command, 'processText');
        assert.equal(message.text, 'Schalte die Lampe ein');
        assert.equal(message.mode, 'execute');
        assert.equal(message.language, 'de');
        assert.ok(opts.timeout > 0);
        assert.ok(!('clarificationId' in message));
        for (const id of [message.requestId, message.sessionId]) {
            assert.match(id, /^[A-Za-z0-9._:-]{1,100}$/);
        }
    });

    it('answers a question back, and starts anew after it', async () => {
        const { ask, sent } = fake(question('q1'), question('q2', 'device'), done, done);
        await ask('Schalte die Lampe ein');
        await ask('Wohnzimmer');
        await ask('Stehlampe');
        await ask('Schalte sie aus');
        assert.deepEqual(
            sent.map(s => s.message.clarificationId),
            [undefined, 'q1', 'q2', undefined],
        );
        assert.equal(new Set(sent.map(s => s.message.sessionId)).size, 1);
        assert.equal(new Set(sent.map(s => s.message.requestId)).size, 4);
    });

    it('turns yes and no into the words it knows, only while it asks', async () => {
        const { ask, sent } = fake(done, question('q1'), question('q2'), done);
        await ask('Nein');
        await ask('Lampe an');
        await ask('Ja, bitte.');
        await ask('Nein danke');
        assert.deepEqual(
            sent.map(s => s.message.text),
            ['Nein', 'Lampe an', 'ja', 'abbrechen'],
        );
    });

    it('leaves yes and no to the question of an own intent', async () => {
        const { ask, sent } = fake(question('q1', 'parameter'), done);
        await ask('Send it', 'en');
        await ask('No', 'en');
        assert.equal(sent[1].message.text, 'No');
    });

    it('speaks a refusal, but throws on an error without a text or no answer', async () => {
        const refusal = { status: 'rejected', response: 'Ich kenne das Gerät nicht.', errorCode: 'DEVICE_NOT_FOUND' };
        const { ask } = fake(refusal, { error: 'RATE_LIMITED' }, undefined);
        assert.equal((await ask('x')).answer, refusal.response);
        await assert.rejects(ask('x'), /RATE_LIMITED/);
        await assert.rejects(ask('x'), /is it running/);
    });

    it('cuts a text that is too long for it', async () => {
        const { ask, sent } = fake(done);
        await ask('a'.repeat(1500));
        assert.equal(sent[0].message.text.length, 1000);
    });
});
