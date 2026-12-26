'use strict';

const assert = require('node:assert/strict');
const { rulesOf } = require('../../build/lib/rules');

describe('Rules for incoming calls from the settings', () => {
    it('keeps every column of the table', () => {
        assert.deepEqual(
            rulesOf([
                {
                    number: ' **611 ',
                    action: 'script',
                    script: ' script.js.Telefon.Menu ',
                    language: 'de',
                    greeting: ' Hallo ',
                    pin: false,
                },
            ]),
            [
                {
                    number: '**611',
                    action: 'script',
                    script: 'script.js.Telefon.Menu',
                    language: 'de',
                    greeting: 'Hallo',
                    pin: false,
                },
            ],
        );
    });

    it('asks for the PIN by default and drops rows without number or with an unknown action', () => {
        const rules = rulesOf([
            { number: '*', action: 'agent' },
            { number: ' ', action: 'agent' },
            { number: '1', action: 'x' },
            null,
        ]);
        assert.equal(rules.length, 1);
        assert.equal(rules[0].pin, true);
        assert.equal(rules[0].script, '');
        assert.deepEqual(rulesOf(undefined), []);
    });
});
