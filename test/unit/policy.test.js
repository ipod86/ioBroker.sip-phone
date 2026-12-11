'use strict';

const assert = require('node:assert/strict');
const { cleanNumber, isEmergency, checkNumber, RateLimit } = require('../../build/lib/policy');

describe('Policy', () => {
    it('cleans numbers', () => {
        assert.equal(cleanNumber(' 0171 / 123-45 '), '017112345');
        assert.equal(cleanNumber('+49 171 1'), '+491711');
        assert.equal(cleanNumber('**610'), '**610');
    });

    it('knows emergency numbers, also with prefixes', () => {
        for (const n of ['110', '112', '+49112', '0049110', '0112', '911']) {
            assert.ok(isEmergency(n), n);
        }
        for (const n of ['**610', '0171112', '1120']) {
            assert.ok(!isEmergency(n), n);
        }
    });

    it('never allows an emergency number, not even with a wildcard', () => {
        const r = checkNumber('112', '1*\n*');
        assert.equal(r.ok, false);
        assert.match(/** @type {any} */ (r).error, /Emergency/);
    });

    it('allows only internal numbers when the list is empty', () => {
        assert.equal(checkNumber('**610', '').ok, true);
        assert.equal(checkNumber('017112345', '').ok, false);
    });

    it('matches patterns', () => {
        const list = '**6*\n0171*\n# comment\n089123456?';
        assert.equal(checkNumber('**610', list).ok, true);
        assert.equal(checkNumber('**620', list).ok, true);
        assert.equal(checkNumber('**9', list).ok, false);
        assert.equal(checkNumber('01711234567', list).ok, true);
        assert.equal(checkNumber('0891234567', list).ok, true);
        assert.equal(checkNumber('08912345678', list).ok, false);
    });

    it('a lone * does not allow everything', () => {
        assert.equal(checkNumber('017112345', '*').ok, false);
    });

    it('refuses garbage', () => {
        assert.equal(/** @type {any} */ (checkNumber('', '*')).reason, 'BAD_REQUEST');
        assert.equal(/** @type {any} */ (checkNumber('abc', '*')).reason, 'BAD_REQUEST');
    });

    it('limits calls per hour', () => {
        const l = new RateLimit(2);
        assert.ok(l.take(0));
        assert.ok(l.take(1));
        assert.ok(!l.take(2));
        assert.ok(l.take(3_600_001));
        assert.ok(new RateLimit(0).take());
    });
});
