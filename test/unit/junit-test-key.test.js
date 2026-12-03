const assert = require('node:assert');
const { describe, it } = require('node:test');
const { getFirstXrayOrJiraTag } = require('../../build/reporters/junit-report-builder/populateTestRunResult');

describe('JUnit test_key from case tags', () => {
    it('reads the Xray test from every form of the tag', () => {
        for (const tag of ['xray=BREW-4', '@xray=BREW-4', '@xray:case=BREW-4', '@Xray:Test=BREW-4', '@TEST_BREW-4', 'TEST_BREW-4']) {
            assert.strictEqual(getFirstXrayOrJiraTag(['smoke', tag]), 'BREW-4', tag);
        }
    });

    it('ignores links to other Xray entities', () => {
        assert.strictEqual(getFirstXrayOrJiraTag(['@xray:plan=BREW-20', '@xray:exec=BREW-8', '@TEST_smoke', '@REQ_BREW-1']), undefined);
    });

    it('prefers an Xray tag over a Jira tag, whatever the order', () => {
        assert.strictEqual(getFirstXrayOrJiraTag(['@jira=BREW-1', '@xray:plan=BREW-20', '@xray=BREW-4']), 'BREW-4');
        assert.strictEqual(getFirstXrayOrJiraTag(['@jira=BREW-1', '@TEST_BREW-5']), 'BREW-5');
        assert.strictEqual(getFirstXrayOrJiraTag(['@jira=BREW-1']), 'BREW-1');
    });

    it('copes with missing or odd tags', () => {
        assert.strictEqual(getFirstXrayOrJiraTag(undefined), undefined);
        assert.strictEqual(getFirstXrayOrJiraTag([null, 7, '']), undefined);
    });
});
