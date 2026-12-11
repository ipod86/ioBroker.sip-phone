const path = require('node:path');
const assert = require('node:assert/strict');
const { tests } = require('@iobroker/testing');
const { startRegistrar } = require('./helpers/mock-registrar');

// Run integration tests - See https://github.com/ioBroker/testing for a detailed explanation and further options
tests.integration(path.join(__dirname, '..'), {
    defineAdditionalTests({ suite }) {
        suite('Registering at a mock FRITZ!Box and calling', getHarness => {
            let harness;
            let reg;

            before(async function () {
                this.timeout(60_000);
                harness = getHarness();
                reg = await startRegistrar({ user: 'iobroker', password: 'secret' });
                await harness.changeAdapterConfig('sip-phone', {
                    native: {
                        registrar: '127.0.0.1',
                        registrarPort: reg.port,
                        username: 'iobroker',
                        password: 'secret',
                        localAddress: '127.0.0.1',
                        sipPort: 0,
                        allowList: '**6*',
                        // no TTS in the test installation: calls without text only ring
                    },
                });
                await harness.startAdapterAndWait(true);
                harness.enableSendTo();
            });

            after(async function () {
                this.timeout(30_000);
                reg?.close();
                if (!harness) {
                    return;
                }
                const stopped = harness.stopAdapter();
                // js-controller 8 (dev builds from 2026-11-22) obeys sigKill only from the controller of its own host
                const host = (await harness.objects.getObjectAsync('system.adapter.sip-phone.0'))?.common?.host;
                if (host && harness.isAdapterRunning()) {
                    await harness.states.setStateAsync('system.adapter.sip-phone.0.sigKill', {
                        val: -1,
                        ack: false,
                        from: `system.host.${host}`,
                    });
                }
                await stopped;
            });

            const state = async id => (await harness.states.getStateAsync(id))?.val;
            const waitFor = async (id, test, ms = 15_000) => {
                let val;
                for (let i = 0; i < ms / 100; i++) {
                    val = await state(id);
                    if (test(val)) {
                        return val;
                    }
                    await new Promise(r => setTimeout(r, 100));
                }
                assert.fail(`${id} = ${JSON.stringify(val)}`);
            };
            const send = (command, message) =>
                new Promise((resolve, reject) => {
                    const timer = setTimeout(() => reject(new Error(`${command}: no answer`)), 20_000);
                    harness.sendTo('sip-phone.0', command, message, res => {
                        clearTimeout(timer);
                        resolve(res);
                    });
                });

            it('registers (info.connection) with the encrypted password', async function () {
                this.timeout(20_000);
                await waitFor('sip-phone.0.info.connection', v => v === true);
                await waitFor('sip-phone.0.info.status', v => v === 'registered', 2_000);
            });

            it('answers help and getStatus', async function () {
                this.timeout(30_000);
                const help = await send('help', {});
                assert.equal(typeof help.help, 'string');
                const s = await send('getStatus', {});
                assert.equal(s.registered, true);
            });

            it('calls a number through the message call and records it', async function () {
                this.timeout(30_000);
                const res = await send('call', { to: '**610', wait: true });
                assert.equal(res.result, 'answered', JSON.stringify(res));
                assert.equal(await waitFor('sip-phone.0.call.result', v => v === 'answered'), 'answered');
                const last = JSON.parse(String(await state('sip-phone.0.history.lastCalls')));
                assert.equal(last[0].number, '**610');
            });

            it('refuses an emergency number', async function () {
                this.timeout(30_000);
                const res = await send('call', { to: '112' });
                assert.equal(res.reason, 'NOT_ALLOWED');
            });
        });
    },
});
