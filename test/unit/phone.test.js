'use strict';

const assert = require('node:assert/strict');
const { Phone } = require('../../build/lib/phone');
const { tone } = require('../../build/lib/audio/pcm');
const { helpAnswer, COMMANDS } = require('../../build/lib/help');
const { startRegistrar } = require('../helpers/mock-registrar');

const timers = { setTimeout, clearTimeout, setInterval, clearInterval };
const log = { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined };

/**
 * @param {() => boolean} test - Condition
 * @param {number} [ms] - Limit
 */
async function waitFor(test, ms = 5000) {
    const end = Date.now() + ms;
    while (!test()) {
        if (Date.now() > end) {
            throw new Error('timeout');
        }
        await new Promise(r => setTimeout(r, 20));
    }
}

describe('Phone against a mock FRITZ!Box', function () {
    this.timeout(20_000);
    let reg;
    let phone;

    beforeEach(async () => {
        reg = await startRegistrar({
            user: 'iobroker',
            password: 'secret',
            callee: n => {
                if (n === '**611') {
                    return { status: 486 };
                }
                if (n === '**612') {
                    return { ringMs: 60_000 };
                }
                if (n === '**613') {
                    return { digit: '2', digitAfterMs: 300 };
                }
                if (n === '**614') {
                    return { hangupAfterMs: 400 };
                }
                return { digit: '1', digitAfterMs: 1200 };
            },
        });
        phone = new Phone({
            config: {
                registrar: '127.0.0.1',
                registrarPort: reg.port,
                username: 'iobroker',
                password: 'secret',
                displayName: 'ioBroker',
                localAddress: '127.0.0.1',
                sipPort: 0,
                rtpPortMin: 41000,
                rtpPortMax: 41019,
                expires: 300,
                nat: 'auto',
                codecs: ['PCMA', 'PCMU'],
                dtmfMode: 'info',
                allowList: '**6*',
                ringSec: 30,
                maxCallSec: 120,
                callsPerHour: 20,
            },
            timers,
            log,
            audio: { load: async () => tone(440, 300) },
        });
        await phone.start();
        await waitFor(() => phone.registered);
    });

    afterEach(async () => {
        await phone?.stop();
        reg?.close();
    });

    it('registers with Digest and removes old bindings first', () => {
        assert.equal(phone.getStatus().status, 'registered');
        assert.equal(reg.state.contacts.length, 1);
        assert.ok(reg.state.registers >= 4, `${reg.state.registers} REGISTER`); // * with 401, then own with 401
    });

    it('unregisters every binding on stop (Contact: *)', async () => {
        await phone.stop();
        assert.equal(reg.state.contacts.length, 0);
        phone = null;
    });

    it('answers OPTIONS of the registrar', async () => {
        reg.sendOptions();
        await new Promise(r => setTimeout(r, 200));
        // no crash, no change of the registration
        assert.equal(phone.registered, true);
    });

    it('call: dials, sends RTP, speaks and hangs up', async () => {
        const res = await phone.call({ to: '**610', text: 'Hallo' });
        assert.equal(res.result, 'answered');
        assert.equal(reg.state.invites[0].number, '**610');
        assert.match(reg.state.invites[0].sdp, /m=audio 410\d\d RTP\/AVP 8 0 101/);
        assert.ok(reg.state.acks >= 1, 'ACK');
        assert.equal(reg.state.byes, 1, 'BYE');
        assert.ok(reg.state.rtpPackets > 20, `${reg.state.rtpPackets} RTP packets`);
        assert.equal(phone.current, null);
        assert.equal(phone.getCalls().calls[0].result, 'answered');
    });

    it('call: reports busy', async () => {
        const res = await phone.call({ to: '**611', text: 'Hallo' });
        assert.equal(res.result, 'busy');
        assert.equal(reg.state.acks, 1, 'ACK of the 486');
    });

    it('call: cancels after the ring time', async () => {
        const res = await phone.call({ to: '**612', text: 'Hallo', ringSec: 5 });
        assert.equal(res.result, 'no-answer');
        assert.equal(reg.state.cancels, 1);
    });

    it('call: the other side hangs up', async () => {
        phone.audio = { load: async () => tone(440, 3000) };
        const res = await phone.call({ to: '**614', text: 'Hallo' });
        assert.equal(res.result, 'answered');
        assert.equal(reg.state.byes, 0, 'no own BYE');
    });

    it('refuses numbers outside the allow list and emergency numbers without dialling', async () => {
        assert.equal((await phone.call({ to: '0171123', text: 'x' })).reason, 'NOT_ALLOWED');
        assert.equal((await phone.call({ to: '112', text: 'x' })).reason, 'NOT_ALLOWED');
        assert.equal(reg.state.invites.length, 0);
    });

    it('ask: takes the digit sent by SIP INFO', async () => {
        const res = await phone.ask({ to: '**610', text: 'Alarm', answers: { 1: 'confirmed' }, timeoutSec: 10 });
        assert.equal(res.answer, '1');
        assert.equal(res.label, 'confirmed');
        assert.equal(res.number, '**610');
        assert.equal(phone.history[0].result, 'confirmed');
    });

    it('ask: escalates when a digit is not accepted, until someone confirms', async () => {
        const res = await phone.ask({
            to: ['**613', '**610'],
            text: 'Alarm',
            answers: ['1'],
            timeoutSec: 10,
            repeat: 1,
        });
        assert.equal(res.answer, '1');
        assert.equal(res.number, '**610');
        assert.equal(res.attempts.length, 2);
        assert.equal(res.attempts[0].result, 'answered');
    });

    it('ask: NO_ANSWER when nobody confirms', async () => {
        const res = await phone.ask({ to: ['**611'], text: 'Alarm', timeoutSec: 10 });
        assert.equal(res.reason, 'NO_ANSWER');
        assert.equal(res.attempts[0].result, 'busy');
    });

    it('sends digits by SIP INFO during a call', async () => {
        phone.audio = { load: async () => tone(440, 2000) };
        const running = phone.call({ to: '**610', text: 'Hallo' });
        await waitFor(() => phone.current?.state === 'connected');
        assert.deepEqual(await phone.sendDtmf({ digits: '1#' }), { ok: true });
        await running;
        assert.deepEqual(reg.state.infos, ['Signal=1\r\nDuration=160\r\n', 'Signal=#\r\nDuration=160\r\n']);
    });

    it('one call at a time', async () => {
        phone.audio = { load: async () => tone(440, 1500) };
        const running = phone.call({ to: '**610', text: 'Hallo' });
        await waitFor(() => !!phone.current);
        assert.equal((await phone.call({ to: '**620', text: 'x' })).reason, 'BUSY');
        await running;
    });
});

describe('help', () => {
    it('answers {help, commands} and declares it in io-package.json', () => {
        const a = helpAnswer();
        assert.equal(typeof a.help, 'string');
        for (const c of a.commands) {
            assert.equal(typeof c.command, 'string');
            assert.equal(typeof c.write, 'boolean');
        }
        assert.deepEqual(
            COMMANDS.filter(c => c.standard).map(c => c.standard),
            ['phone.call', 'phone.hangup', 'phone.getCalls'],
        );
        const io = require('../../io-package.json');
        assert.equal(io.common.supportedMessages.help, true);
        assert.equal(io.common.messagebox, true);
    });

    it('every command of the help is handled in main.ts', () => {
        const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../src/main.ts'), 'utf8');
        for (const c of COMMANDS) {
            assert.ok(src.includes(`'${c.command}'`), c.command);
        }
    });
});
