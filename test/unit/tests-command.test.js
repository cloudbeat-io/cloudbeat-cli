const fs = require('fs');
const assert = require('node:assert');
const { describe, it, before, after } = require('node:test');
const os = require('os');
const path = require('path');
const { readSetupProject } = require('../../build/cli-commands/tests');
const th = require('../../build/lib/testHealth');
const { fixContext, items } = require('../fixtures/test-health');
const { API_KEY, startMockApi } = require('./helpers/mock-api');
const { runCli } = require('./helpers/run-cli');

const NOW = new Date('2026-11-17T12:00:00');

describe('slugify', () => {
    it('turns test names into folder names', () => {
        assert.strictEqual(th.slugify('Checkout › Apply promo code'), 'checkout-apply-promo-code');
        assert.strictEqual(th.slugify('  Login > SSO: redirect "to" Okta / v2  '), 'login-sso-redirect-to-okta-v2');
        assert.strictEqual(th.slugify('Café crème ünïcode'), 'cafe-creme-unicode');
        assert.strictEqual(th.slugify('בדיקת התחברות'), 'בדיקת-התחברות');
        assert.strictEqual(th.slugify('../../etc/passwd'), 'etc-passwd');
    });

    it('falls back for empty names, avoids Windows device names and limits the length', () => {
        assert.strictEqual(th.slugify('›››', 'case-7'), 'case-7');
        assert.strictEqual(th.slugify('CON'), 'con-test');
        const long = th.slugify('a b '.repeat(100));
        assert.ok(long.length <= 80 && !long.endsWith('-'));
    });
});

describe('tests broken table', () => {
    const broken = items.filter(i => i.status === 'broken');

    it('formats the columns like the mockup', () => {
        const lines = th.formatTestsTable(broken, th.createStyle(false), NOW).split('\n');
        assert.match(lines[0], /^TEST\s+STATUS\s+CONF\s+HANDLING\s+SINCE$/);
        assert.match(lines[1], /^Checkout › Apply promo code\s+Broken\s+92%\s+Quarantined\s+Nov 12$/);
        assert.match(lines[3], /^Profile › Upload avatar\s+Broken\s+100%\s+Verifying \(2\/3\)\s+Nov 9$/);
        assert.match(lines[4], /^Reports › Legacy PDF export\s+Broken\s+manual\s+Ignored\s+Aug 30$/);
        // columns are aligned
        const statusCol = lines[0].indexOf('STATUS');
        lines.slice(1).forEach(l => assert.strictEqual(l.indexOf('Broken'), statusCol));
    });

    it('shows the classification source when no confidence is known, and the year for old dates', () => {
        const table = th.formatTestsTable([{ ...broken[0], confidence: null, source: 'rule', statusSince: '2025-08-30T10:00:00' }], th.createStyle(false), NOW);
        assert.match(table, /^TEST\s+STATUS\s+SOURCE/);
        assert.match(table, /rule\s+Quarantined\s+Aug 30 2025$/);
    });

    it('prints hints for the statuses not shown', () => {
        assert.strictEqual(th.formatTestsFooter(broken, ['broken']), '4 broken tests · add --flaky for flaky ones, --json for machine-readable output');
        assert.strictEqual(th.formatTestsFooter(items, ['broken', 'flaky', 'environment']), '6 tests (4 broken, 1 flaky, 1 environment) · --json for machine-readable output');
    });

    it('respects NO_COLOR, non-TTY output and --json', () => {
        assert.strictEqual(th.shouldUseColor(false, { isTTY: true }, {}), true);
        assert.strictEqual(th.shouldUseColor(false, { isTTY: true }, { NO_COLOR: '1' }), false);
        assert.strictEqual(th.shouldUseColor(false, { isTTY: false }, {}), false);
        assert.strictEqual(th.shouldUseColor(true, { isTTY: true }, { FORCE_COLOR: '1' }), false);
    });
});

describe('fix bundle documents', () => {
    const ctx = fixContext();
    const files = [
        { path: 'context.md', description: 'summary' },
        { path: 'failure.json', description: 'raw' },
        { path: 'screenshots/error.png', description: 'error' },
        { path: 'screenshots/baseline.png', description: 'baseline' },
        { path: 'trace.zip', description: 'trace' },
        { path: 'PROMPT.md', description: 'prompt' },
    ];

    it('context.md has the test, the reason, the failure, steps, history and environment', () => {
        const md = th.buildContextMarkdown(ctx, files, NOW);
        assert.match(md, /^# Checkout › Apply promo code/);
        assert.match(md, /- Status: Broken since Nov 12 08:14/);
        assert.match(md, /- Handling: Quarantined \(set by policy on Nov 13\)/);
        assert.match(md, /- Reason: #promo-input no longer exists.* \(decided by rule #14, 92% confidence\)/);
        assert.match(md, /- Failed step: Fill promo code/);
        assert.match(md, /waiting for locator\('#promo-input'\)/);
        assert.match(md, /promo\.spec\.ts:42:28/);
        assert.match(md, /2\. ✖ Fill promo code — failed, 30\.0s/);
        assert.match(md, /10 runs, failing since Nov 12, same signature\./);
        assert.match(md, /\| Nov 17 08:14 \| #1843 \| failed \| TimeoutError:#promo-input \| Timeout 30000ms exceeded \\\| waiting \|/);
        assert.match(md, /- Browser: Chrome 149/);
        assert.match(md, /- `trace\.zip` — trace/);
    });

    it('PROMPT.md tells the agent what failed, where, how to verify and how to unquarantine', () => {
        const md = th.buildPromptMarkdown(ctx, { dir: '.cloudbeat/fix/checkout-apply-promo-code', files, now: NOW });
        assert.match(md, /^# Fix the failing test: Checkout › Apply promo code/);
        assert.match(md, /\*\*Broken\*\* \(handling: Quarantined\)/);
        assert.match(md, /did not use any AI/);
        assert.match(md, /- `tests\/checkout\/promo\.spec\.ts:42`/);
        assert.doesNotMatch(md, /node_modules/);
        assert.match(md, /Compare `screenshots\/baseline\.png`/);
        assert.match(md, /npx playwright show-trace \.cloudbeat\/fix\/checkout-apply-promo-code\/trace\.zip/);
        assert.match(md, /\*\*minimal\*\* change to the \*\*test code\*\*/);
        assert.match(md, /product defect.*\*\*stop\*\*/);
        assert.match(md, /npx playwright test <file> -g "Apply promo code"/);
        assert.match(md, /cloudbeat-cli tests unquarantine "Checkout › Apply promo code" --project "Web Store Regression" --note "<what changed, one line>"/);
        assert.match(md, /after 3 passes in a row/);
        assert.match(md, /Do not commit or push unless the user asks/);
    });

    it('PROMPT.md skips missing evidence and uses stop-ignoring for ignored tests', () => {
        const ignored = { ...ctx, item: { ...ctx.item, handling: 'ignored', status: 'flaky' } };
        const md = th.buildPromptMarkdown(ignored, { dir: 'out/x', files: [{ path: 'context.md', description: '' }], now: NOW });
        assert.doesNotMatch(md, /show-trace|baseline\.png/);
        assert.match(md, /tests stop-ignoring "Checkout › Apply promo code"/);
        assert.match(md, /--repeat-each 5/);
        const running = th.buildPromptMarkdown({ ...ctx, item: { ...ctx.item, handling: 'running' } }, { dir: 'out/x', files: [], now: NOW });
        assert.doesNotMatch(running, /tests unquarantine/);
    });

    it('describes the new handling after an action', () => {
        assert.strictEqual(th.formatActionResult('unquarantine', { ...ctx.item, handling: 'verifying', passesToConfirm: 3 }),
            'Unquarantined → Verifying. Runs in suites again; failures won’t fail the run until it passes 3 times in a row.');
        assert.match(th.formatActionResult('quarantine', { ...ctx.item, handling: 'quarantined' }), /^Quarantined → Quarantined\. Skipped in suite runs/);
        assert.match(th.formatActionResult('stop-ignoring', { ...ctx.item, handling: 'running' }), /^Stopped ignoring → Running\./);
    });
});

describe('project from the setup wizard state', () => {
    it('reads the project recorded in .cloudbeat/setup.md of the directory or a parent', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-setup-'));
        try {
            fs.mkdirSync(path.join(dir, '.cloudbeat'));
            fs.mkdirSync(path.join(dir, 'tests', 'deep'), { recursive: true });
            fs.writeFileSync(path.join(dir, '.cloudbeat', 'setup.md'), '# CloudBeat setup state\n\n## CloudBeat project\n- api url: x\n- project id / name / type: 12 / Web Store / Regression / Playwright\n');
            assert.deepStrictEqual(readSetupProject(path.join(dir, 'tests', 'deep')), { projectName: 'Web Store / Regression', projectId: undefined, source: 'setup' });
            fs.writeFileSync(path.join(dir, '.cloudbeat', 'setup.md'), '- project id / name / type: ...\n');
            assert.strictEqual(readSetupProject(dir), undefined);
        }
        finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('tests commands against a mocked API', () => {
    let api;
    let tmpDir;
    let env;
    const cli = (args, opts = {}) => runCli(args, { cwd: tmpDir, ...opts, env: { ...env, ...(opts.env || {}) } });
    const lastRequest = pathname => [...api.state.requests].reverse().find(r => r.path === pathname);

    before(async () => {
        api = await startMockApi();
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-tests-'));
        env = { CB_CONFIG_DIR: path.join(tmpDir, 'config'), CB_API_KEY: API_KEY, CB_API_URL: api.url, CB_PROJECT: '' };
    });

    after(async () => {
        await api.close();
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    it('tests broken requires a project', async () => {
        const r = await cli(['--json', 'tests', 'broken']);
        assert.strictEqual(r.code, 1);
        assert.strictEqual(r.json.code, 'invalid_args');
        assert.match(r.json.error, /--project/);
    });

    it('tests broken lists broken tests, --all adds flaky and environment ones', async () => {
        const r = await cli(['--json', 'tests', 'broken', '--project', 'Web Store Regression']);
        assert.strictEqual(r.code, 0, r.stdout + r.stderr);
        assert.deepStrictEqual(lastRequest('/test-health/api/tests').query, { projectName: 'Web Store Regression', status: 'broken' });
        assert.strictEqual(r.json.ok, true);
        assert.strictEqual(r.json.items.length, 4);

        const all = await cli(['--json', 'tests', 'broken', '--all'], { env: { CB_PROJECT: '7' } });
        assert.deepStrictEqual(lastRequest('/test-health/api/tests').query, { projectId: '7', status: 'broken,flaky,environment' });
        assert.deepStrictEqual(all.json.items.map(i => i.status), ['broken', 'broken', 'broken', 'broken', 'flaky', 'environment']);

        const human = await cli(['tests', 'broken', '--project', 'Web Store Regression', '--flaky']);
        assert.match(human.stdout, /^TEST\s+STATUS/);
        assert.match(human.stdout, /Search › Suggestions\s+Flaky/);
        assert.match(human.stdout, /5 tests \(4 broken, 1 flaky\) · add --environment for environment ones/);
        assert.ok(!human.stdout.includes(String.fromCharCode(27)), 'no colours when not a terminal');
    });

    it('tests fix writes the bundle, warns about failed downloads and keeps going', async () => {
        const r = await cli(['tests', 'fix', 'Checkout › Apply promo code', '--project', 'Web Store Regression']);
        assert.strictEqual(r.code, 0, r.stdout + r.stderr);
        assert.deepStrictEqual(lastRequest('/test-health/api/tests/fix-context').query, { caseName: 'Checkout › Apply promo code', projectName: 'Web Store Regression' });
        const dir = path.join(tmpDir, '.cloudbeat', 'fix', 'checkout-apply-promo-code');
        for (const f of ['context.md', 'PROMPT.md', 'failure.json', 'history.json', 'logs/console.txt', 'logs/network.har', 'screenshots/error.png', 'screenshots/baseline.png', 'trace.zip']) {
            assert.ok(fs.existsSync(path.join(dir, f)), `${f} missing`);
        }
        assert.strictEqual(fs.readFileSync(path.join(dir, 'trace.zip'), 'utf8'), 'content of /files/trace.zip');
        assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'history.json'), 'utf8')).length, 10);
        assert.match(fs.readFileSync(path.join(dir, 'logs', 'console.txt'), 'utf8'), /\[INFO\] navigating to \/cart\nplain line/);
        assert.ok(fs.existsSync(path.join(tmpDir, '.cloudbeat', 'fix', '.gitignore')));
        assert.match(r.stdout, /✔ Last failure {3}result #1842 · Chrome 149 · Linux · Nov 17 08:14/);
        assert.match(r.stdout, /✔ Classification Broken · 92% · “#promo-input no longer exists/);
        assert.match(r.stdout, /⚠ Could not download attachments\/video\.webm: .*404/);
        assert.match(r.stdout, /Wrote \.cloudbeat\/fix\/checkout-apply-promo-code\//);
        assert.match(r.stdout, /Next: give \.cloudbeat\/fix\/checkout-apply-promo-code\/PROMPT\.md to your AI agent/);

        // a rerun replaces the earlier bundle
        const again = await cli(['--json', 'tests', 'fix', '123']);
        assert.strictEqual(again.code, 0, again.stdout);
        assert.deepStrictEqual(lastRequest('/test-health/api/tests/fix-context').query, { caseId: '123' });
        assert.ok(again.json.files.includes('PROMPT.md'));
        assert.strictEqual(again.json.warnings.length, 1);
    });

    it('tests fix reports unknown tests and agents', async () => {
        const missing = await cli(['--json', 'tests', 'fix', 'Nope', '--project', 'P']);
        assert.strictEqual(missing.json.code, 'not_found');
        assert.match(missing.json.error, /Test not found/);
        const agent = await cli(['--json', 'tests', 'fix', '123', '--agent', 'clippy']);
        assert.strictEqual(agent.json.code, 'invalid_args');
        const noAgent = await cli(['tests', 'fix', '123', '--agent', 'claude', '--out', 'out'], { env: { PATH: '' } });
        assert.strictEqual(noAgent.code, 1);
        assert.match(noAgent.stderr, /Claude Code \("claude"\) was not found on PATH/);
    });

    it('quarantine, unquarantine, ignore and stop-ignoring post the action', async () => {
        const r = await cli(['tests', 'unquarantine', 'Checkout › Apply promo code', '--project', 'Web Store Regression', '--note', 'locator updated']);
        assert.strictEqual(r.code, 0, r.stdout + r.stderr);
        assert.deepStrictEqual(lastRequest('/test-health/api/tests/action').data,
            { caseName: 'Checkout › Apply promo code', projectName: 'Web Store Regression', action: 'unquarantine', note: 'locator updated' });
        assert.strictEqual(r.stdout.trim(), '✔ Unquarantined → Verifying. Runs in suites again; failures won’t fail the run until it passes 3 times in a row.');

        for (const action of ['quarantine', 'ignore', 'stop-ignoring']) {
            const j = await cli(['--json', 'tests', action, '123']);
            assert.strictEqual(j.json.ok, true);
            assert.strictEqual(j.json.action, action);
            assert.deepStrictEqual(lastRequest('/test-health/api/tests/action').data, { caseId: 123, action });
        }
    });

    it('start --include-quarantined sends includeQuarantined in the run request', async () => {
        await cli(['start', 'suite', '42', '--include-quarantined']);
        assert.strictEqual(lastRequest('/suites/api/suite/42/run').data.includeQuarantined, true);
        await cli(['start', 'suite', '42']);
        assert.strictEqual(lastRequest('/suites/api/suite/42/run').data.includeQuarantined, undefined);
    });
});
