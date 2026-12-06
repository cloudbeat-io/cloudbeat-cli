const fs = require('fs');
const assert = require('node:assert');
const { describe, it, before, after } = require('node:test');
const os = require('os');
const path = require('path');
const { readSetupProject } = require('../../build/cli-commands/tests');
const th = require('../../build/lib/testHealth');
const { fixContext, items, optimizeReport } = require('../fixtures/test-health');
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
        assert.match(lines[4], /^Reports › Legacy PDF export\s+Broken\s+manual\s+Muted\s+Aug 30$/);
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
        assert.strictEqual(th.formatTestsFooter(items, ['broken', 'regressed', 'flaky', 'environment']), '7 tests (4 broken, 1 regressed, 1 flaky, 1 environment) · --json for machine-readable output');
    });

    it('respects NO_COLOR, non-TTY output and --json', () => {
        assert.strictEqual(th.shouldUseColor(false, { isTTY: true }, {}), true);
        assert.strictEqual(th.shouldUseColor(false, { isTTY: true }, { NO_COLOR: '1' }), false);
        assert.strictEqual(th.shouldUseColor(false, { isTTY: false }, {}), false);
        assert.strictEqual(th.shouldUseColor(true, { isTTY: true }, { FORCE_COLOR: '1' }), false);
    });
});

describe('durations and optimizations', () => {
    it('formats durations', () => {
        assert.strictEqual(th.formatMs(450), '450 ms');
        assert.strictEqual(th.formatMs(2485), '2.5 s');
        assert.strictEqual(th.formatMs(30000), '30 s');
        assert.strictEqual(th.formatMs(90000), '1.5 min');
        assert.strictEqual(th.formatMs(null), '—');
    });

    it('tests broken adds a DURATION column only when durations are known, with a trend arrow from 20%', () => {
        const broken = items.filter(i => i.status === 'broken');
        const withDuration = [
            { ...broken[0], durationP50Ms: 41000, durationTrendPct: 35 },
            { ...broken[1], durationP50Ms: 8200, durationTrendPct: -22.4 },
            { ...broken[2], durationP50Ms: 5000, durationTrendPct: 12.5 },
            { ...broken[3], durationP50Ms: null, durationTrendPct: null },
        ];
        const lines = th.formatTestsTable(withDuration, th.createStyle(false), NOW).split('\n');
        assert.match(lines[0], /^TEST\s+STATUS\s+CONF\s+HANDLING\s+DURATION\s+SINCE$/);
        assert.match(lines[1], /Quarantined\s+41 s ↑ 35%\s+Nov 12$/);
        assert.match(lines[2], /8\.2 s ↓ 22%\s+Nov 15$/);
        assert.match(lines[3], /Verifying \(2\/3\)\s+5 s\s+Nov 9$/);
        assert.match(lines[4], /Muted\s+—\s+Aug 30$/);
        assert.doesNotMatch(th.formatTestsTable(broken, th.createStyle(false), NOW), /DURATION/);
    });

    it('formats the optimize table and footer', () => {
        const lines = th.formatOptimizeTable(optimizeReport.items).split('\n');
        assert.match(lines[0], /^TEST\s+KIND\s+DETAIL\s+CURRENT → SUGGESTED\s+SAVING\/RUN$/);
        assert.match(lines[1], /^Checkout › Apply promo code\s+Long timeout\s+Timeout too long: locator\.click 30 s → 5 s\s+30 s → 5 s\s+1 min$/);
        assert.match(lines[2], /Sleep\s+Explicit sleep: page\.waitForTimeout 3 s\s+3 s → wait\s+3 s$/);
        assert.match(lines[3], /Timeout failures\s+.*\s+30 s\s+20 s$/);
        assert.match(lines[4], /Slower\s+.*\s+14 s → 10 s\s+1 s$/);
        assert.match(lines[5], /Slow\s+.*\s+1\.6 min\s+—$/);
        const savingCol = lines[0].indexOf('SAVING/RUN');
        lines.slice(1).forEach(l => assert.ok(l.length > savingCol));
        assert.strictEqual(th.formatOptimizeFooter(optimizeReport), '~1.4 min per run could be saved · 3 tests');
        // without a server total: long-timeout and timeout-failures of one test count once (the larger)
        assert.strictEqual(th.totalSavingMs([
            { caseId: 1, kind: 'long-timeout', savingMsPerRun: 5000 }, { caseId: 1, kind: 'timeout-failures', savingMsPerRun: 8000 },
            { caseId: 1, kind: 'sleep', savingMsPerRun: 3000 }, { caseId: 2, kind: 'long-timeout', savingMsPerRun: 1000 },
        ]), 12000);
    });

    it('formats the evidence and the history analysis progress', () => {
        assert.strictEqual(th.formatEvidence(optimizeReport.items[0].evidence),
            'timeout 30 s, p50 1.3 s, p99 2.5 s, max 2.5 s, successful samples 7, timeout failures 2, matched by step, step key 2|locator.click');
        assert.match(th.formatEvidence(optimizeReport.items[1].evidence), /saving per day 12 s/);
        assert.strictEqual(th.formatBackfillProgress({ state: 'running', resultsProcessed: 340, resultsTotal: 1200 }), 'Analyzing history · 340/1200 results');
        assert.strictEqual(th.formatBackfillDone({ state: 'done', resultsProcessed: 1200, days: 60, casesWritten: 311, eventsWritten: 57 }),
            'History analyzed · 1200 results of the last 60 days · 311 tests · 57 events');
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
        assert.match(md, /- Handling: Quarantined \(set by policy on Nov 13 \d\d:\d\d\)/);
        assert.match(md, /- Reason \(when it was marked Broken, Nov 12 08:14\): #promo-input no longer exists.* \(decided by rule #14, 92% confidence\)/);
        assert.match(md, /- Failed step: Fill promo code/);
        assert.match(md, /waiting for locator\('#promo-input'\)/);
        assert.match(md, /promo\.spec\.ts:42:28/);
        assert.match(md, /2\. ✖ Fill promo code — failed, 30\.0s/);
        assert.match(md, /10 runs, failing since Nov 12, same signature\./);
        assert.match(md, /\| Nov 17 08:14 \| #1843 \| failed \| TimeoutError:#promo-input \| Timeout 30000ms exceeded \\\| waiting \|/);
        assert.match(md, /- Browser: Chrome 149/);
        assert.match(md, /- `trace\.zip` — trace/);
        assert.match(md, /## Optimization/);
        assert.match(md, /- \*\*Long timeout\*\* · step `locator\.click`: 30 s → 5 s, saves ~5\.6 s per run \(7 runs\)/);
        assert.match(md, /- \*\*Sleep\*\* · step `page\.waitForTimeout`: 3 s → wait, saves ~3 s per run \(12 runs\)/);
        assert.match(md, /Evidence: timeout 30 s, p50 1\.3 s, p99 2\.5 s/);
        assert.doesNotMatch(th.buildContextMarkdown({ ...ctx, optimizations: [] }, files, NOW), /Optimization/);
    });

    it('PROMPT.md tells the agent what failed, where, how to verify and how to unquarantine', () => {
        const md = th.buildPromptMarkdown(ctx, { dir: '.cloudbeat/fix/checkout-apply-promo-code', files, now: NOW });
        assert.match(md, /^# Fix the failing test: Checkout › Apply promo code/);
        assert.match(md, /\*\*Broken\*\* \(handling: Quarantined\)/);
        assert.match(md, /CloudBeat does not fix tests/);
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
        // optimizations are applied in the same fix
        assert.match(md, /## Optimization\n/);
        assert.match(md, /To do: replace the explicit sleep with a wait for the element or condition/);
        assert.match(md, /To do: lower the timeout to the suggested value/);
        assert.match(md, /As part of the same fix, apply the \*\*Optimization\*\* items above: replace each explicit sleep with a wait .* lower each listed timeout to the suggested value .* Keep what the test checks unchanged/);
        assert.match(md, /including the optimizations applied and the run time they save/);
        const plain = th.buildPromptMarkdown({ ...ctx, optimizations: undefined }, { dir: 'x', files, now: NOW });
        assert.doesNotMatch(plain, /Optimization|optimizations applied/);
    });

    it('PROMPT.md skips missing evidence and uses unmute for muted tests', () => {
        const ignored = { ...ctx, item: { ...ctx.item, handling: 'ignored', status: 'flaky' } };
        const md = th.buildPromptMarkdown(ignored, { dir: 'out/x', files: [{ path: 'context.md', description: '' }], now: NOW });
        assert.doesNotMatch(md, /show-trace|baseline\.png/);
        assert.match(md, /tests unmute "Checkout › Apply promo code"/);
        assert.match(md, /--repeat-each 5/);
        const running = th.buildPromptMarkdown({ ...ctx, item: { ...ctx.item, handling: 'running' } }, { dir: 'out/x', files: [], now: NOW });
        assert.doesNotMatch(running, /tests unquarantine/);
    });

    it('context.md: local location, runs of older code, no failure reason that repeats the status', () => {
        const offline = { export: 'x.cb-failures.zip', hasHealth: true, failureReason: 'Broken', code: { syncType: 'manual', syncedAt: '2026-11-12T00:00:00' } };
        const md = th.buildContextMarkdown(ctx, [], NOW, offline, ['e2e/tests/checkout/promo.spec.ts']);
        assert.match(md, /- Location: e2e\/tests\/checkout\/promo\.spec\.ts:42 \(reported as `tests\/checkout\/promo\.spec\.ts:42`\)/);
        assert.match(md, /The 4 runs before Nov 12 00:00 ran an earlier version of the code \(it was uploaded then\)\./);
        assert.doesNotMatch(md, /Failure reason set in CloudBeat/);
        const own = th.buildContextMarkdown(ctx, [], NOW, { ...offline, failureReason: 'Test data' });
        assert.match(own, /- Failure reason set in CloudBeat: Test data/);
    });

    it('says that an AI classification gives no cause, and when a passing screenshot exists', () => {
        const ai = th.buildPromptMarkdown({ ...ctx, item: { ...ctx.item, source: 'ai', confidence: null } }, { dir: 'out/x', files: [{ path: 'screenshots/error.png' }], now: NOW });
        assert.match(ai, /decided by AI\) - the AI only classified the failure; it gave no cause/);
        assert.match(ai, /no screenshot of a passing run to compare with \(CloudBeat keeps one only from a run started as a baseline\)/);
    });

    it('PROMPT.md names the local files of the failure location', () => {
        const md = th.buildPromptMarkdown(ctx, { dir: 'out/x', files: [], now: NOW, projectFiles: ['e2e/tests/checkout/promo.spec.ts', 'package.json'] });
        assert.match(md, /- `e2e\/tests\/checkout\/promo\.spec\.ts:42`/);
        assert.doesNotMatch(md, /match them by the trailing part/);
        const elsewhere = th.buildPromptMarkdown(ctx, { dir: 'out/x', files: [], now: NOW, projectFiles: ['package.json'] });
        assert.match(elsewhere, /- `tests\/checkout\/promo\.spec\.ts:42`/);
        assert.match(elsewhere, /match them by the trailing part/);
    });

    it('says which time zone the times are in', () => {
        const { utcOffsetLabel } = require('../../build/lib/timeZone');
        assert.strictEqual(utcOffsetLabel({ getTimezoneOffset: () => 0 }), 'UTC');
        assert.strictEqual(utcOffsetLabel({ getTimezoneOffset: () => -60 }), 'UTC+1');
        assert.strictEqual(utcOffsetLabel({ getTimezoneOffset: () => 210 }), 'UTC-3:30');
        const md = th.buildPromptMarkdown(ctx, { dir: 'out/x', files: [], now: NOW });
        assert.match(md, /Times are this machine's local time \(UTC[^)]*\); times in JSON files and export file names are UTC\./);
        assert.match(th.buildContextMarkdown(ctx, [], NOW), /Times are this machine's local time/);
    });

    it('a timeout failure is one line: fixing the failure removes the wait', () => {
        const { optimizationLines } = require('../../build/lib/testOptimize');
        const lines = optimizationLines([{
            caseId: 1, kind: 'timeout-failures', stepName: 'Click getByRole(\'button\')', currentMs: 10000, savingMsPerRun: 10000, runs: 3,
            title: '3 timeout failures at the full 10 s timeout', detail: 'Each of these failures waited the whole timeout',
            evidence: { failures: 3, timeout: '10 s' },
        }], true);
        assert.deepStrictEqual(lines, [
            '- **Timeout failures** · step `Click getByRole(\'button\')`: 3 failures in the last 3 runs waited the full 10 s timeout (~10 s per run)',
            '  - To do: nothing separate - fixing the failure removes this wait; do not lower the timeout for it',
        ]);
    });

    it('PROMPT.md names screenshots in any format, and says when there is no passing one', () => {
        const jpg = [{ path: 'context.md', description: '' }, { path: 'screenshots/error.jpg', description: '' }];
        const md = th.buildPromptMarkdown(ctx, { dir: 'out/x', files: jpg, now: NOW });
        assert.match(md, /Look at `screenshots\/error\.jpg`: the page at the moment of the failure\. There is no screenshot of a passing run/);
        const both = th.buildPromptMarkdown(ctx, { dir: 'out/x', files: [...jpg, { path: 'screenshots/baseline.jpg', description: '' }], now: NOW });
        assert.match(both, /Compare `screenshots\/baseline\.jpg` \(last passing run\) with `screenshots\/error\.jpg`/);
    });

    it('tells the agent that a regressed test points to the application, not the test', () => {
        const regressed = { ...ctx, item: { ...ctx.item, status: 'regressed', handling: 'running' } };
        const md = th.buildPromptMarkdown(regressed, { dir: 'out/x', files: [], now: NOW });
        assert.match(md, /flagged this test as \*\*Regressed\*\*/);
        assert.match(md, /the application most likely changed or broke, not the test\. Do not change what the test checks to make it pass/);
    });

    it('describes the new handling after an action', () => {
        assert.strictEqual(th.formatActionResult('unquarantine', { ...ctx.item, handling: 'verifying', passesToConfirm: 3 }),
            'Unquarantined → Verifying. Runs in suites again and its failures alert as usual; it is back to normal after it passes 3 times in a row.');
        assert.match(th.formatActionResult('quarantine', { ...ctx.item, handling: 'quarantined' }), /^Quarantined → Quarantined\. Skipped in suite and monitor runs/);
        assert.match(th.formatActionResult('stop-ignoring', { ...ctx.item, handling: 'running' }), /^Unmuted → Running\. Runs in suites again, and its failures alert as usual\./);
        assert.match(th.formatActionResult('ignore', { ...ctx.item, handling: 'ignored' }), /^Muted → Muted\. Still runs in suites; its failures send no alert/);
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

    it('project export shows and changes what a project writes to the export folder', async () => {
        const shown = await cli(['project', 'export', 'Web Store Regression']);
        assert.strictEqual(shown.code, 0, shown.stdout + shown.stderr);
        assert.match(shown.stdout, /Failed runs: off\n {2}Monitor runs: off/);
        assert.strictEqual(lastRequest('/folder-export/api/projects').method, 'GET');

        const on = await cli(['--json', 'project', 'export', '12432', '--failures', 'on', '--suites', '1001489,7', '--include', 'trace,screenshots']);
        assert.strictEqual(on.code, 0, on.stdout + on.stderr);
        const put = lastRequest('/folder-export/api/projects');
        assert.strictEqual(put.method, 'PUT');
        assert.deepStrictEqual(put.query, { projectId: '12432' });
        assert.deepStrictEqual(put.data.failures, { enabled: true, suiteIds: [1001489, 7], caseRuns: true, newOnly: false, include: ['trace', 'screenshots'] });
        assert.deepStrictEqual(put.data.monitors, { enabled: false, monitorIds: null });
        assert.strictEqual(on.json.changed, true);

        // only what an option names changes
        const text = await cli(['project', 'export', '12432', '--suites', 'all', '--new-only', 'on']);
        assert.match(text.stdout, /Failed runs: on - suites: all; runs of single test cases: yes; only failures new since the previous run; files: trace, screenshots/);

        const bad = await cli(['--json', 'project', 'export', '12432', '--failures', 'maybe']);
        assert.strictEqual(bad.json.code, 'invalid_args');
        const off = await cli(['--json', 'project', 'export', 'No Export']);
        assert.strictEqual(off.json.code, 'not_found');
        assert.match(off.json.error, /not turned on for this CloudBeat installation/);
    });

    it('tests broken requires a project', async () => {
        const r = await cli(['--json', 'tests', 'broken']);
        assert.strictEqual(r.code, 1);
        assert.strictEqual(r.json.code, 'invalid_args');
        assert.match(r.json.error, /--project/);
    });

    it('tests broken lists broken and regressed tests, --all adds flaky and environment ones', async () => {
        const r = await cli(['--json', 'tests', 'broken', '--project', 'Web Store Regression']);
        assert.strictEqual(r.code, 0, r.stdout + r.stderr);
        assert.deepStrictEqual(lastRequest('/test-health/api/tests').query, { projectName: 'Web Store Regression', status: 'broken,regressed' });
        assert.strictEqual(r.json.ok, true);
        assert.deepStrictEqual(r.json.items.map(i => i.status), ['broken', 'broken', 'broken', 'broken', 'regressed']);

        const all = await cli(['--json', 'tests', 'broken', '--all'], { env: { CB_PROJECT: '7' } });
        assert.deepStrictEqual(lastRequest('/test-health/api/tests').query, { projectId: '7', status: 'broken,regressed,flaky,environment' });
        assert.deepStrictEqual(all.json.items.map(i => i.status), ['broken', 'broken', 'broken', 'broken', 'regressed', 'flaky', 'environment']);

        const human = await cli(['tests', 'broken', '--project', 'Web Store Regression', '--flaky']);
        assert.match(human.stdout, /^TEST\s+STATUS/);
        assert.match(human.stdout, /Search › Suggestions\s+Flaky/);
        assert.match(human.stdout, /6 tests \(4 broken, 1 regressed, 1 flaky\) · add --environment for environment ones/);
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

    it('tests fix saves the optimizations and lists them in the summary', async () => {
        const r = await cli(['tests', 'fix', '123', '--out', 'opt']);
        assert.strictEqual(r.code, 0, r.stdout + r.stderr);
        assert.match(r.stdout, /✔ Optimization {3}2 insights · ~8\.6 s per run/);
        const dir = path.join(tmpDir, 'opt', 'checkout-apply-promo-code');
        assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'failure.json'), 'utf8')).optimizations.length, 2);
        assert.match(fs.readFileSync(path.join(dir, 'PROMPT.md'), 'utf8'), /## Optimization/);
    });

    it('tests optimize prints the insights, --json the report', async () => {
        const r = await cli(['tests', 'optimize', '--project', 'Web Store Regression']);
        assert.strictEqual(r.code, 0, r.stdout + r.stderr);
        assert.deepStrictEqual(lastRequest('/test-health/api/optimize').query, { projectName: 'Web Store Regression', days: '30' });
        assert.match(r.stdout, /^TEST\s+KIND\s+DETAIL\s+CURRENT → SUGGESTED\s+SAVING\/RUN/);
        assert.match(r.stdout, /~1\.4 min per run could be saved · 3 tests/);

        const j = await cli(['--json', 'tests', 'optimize', '--days', '14'], { env: { CB_PROJECT: '7' } });
        assert.deepStrictEqual(lastRequest('/test-health/api/optimize').query, { projectId: '7', days: '14' });
        assert.strictEqual(j.json.report.items.length, 5);
        assert.strictEqual(j.json.report.days, 14);

        const bad = await cli(['--json', 'tests', 'optimize', '--days', '365'], { env: { CB_PROJECT: '7' } });
        assert.strictEqual(bad.json.code, 'invalid_args');
    });

    it('tests analyze-history starts the analysis and follows its progress', async () => {
        const fast = { CB_POLL_INTERVAL_MS: '10' };
        const r = await cli(['tests', 'analyze-history', '--project', 'Web Store Regression', '--wait'], { env: fast });
        assert.strictEqual(r.code, 0, r.stdout + r.stderr);
        const post = [...api.state.requests].reverse().find(q => q.path === '/test-health/api/projects/backfill' && q.method === 'POST');
        assert.deepStrictEqual(post.data, { projectName: 'Web Store Regression', days: 60, reset: true });
        assert.match(r.stdout, /Analyzing history · 340\/1200 results\nAnalyzing history · 770\/1200 results\nAnalyzing history · 1200\/1200 results\n/);
        assert.match(r.stdout, /✔ History analyzed · 1200 results of the last 60 days · 311 tests · 57 events · 1\.5 min/);

        // not a terminal: returns right away unless --wait
        const started = await cli(['--json', 'tests', 'analyze-history', '--project', 'Other', '--days', '30', '--no-reset'], { env: fast });
        assert.strictEqual(started.code, 0, started.stdout);
        assert.deepStrictEqual(started.json.status.state, 'running');
        const post2 = [...api.state.requests].reverse().find(q => q.method === 'POST' && q.path === '/test-health/api/projects/backfill');
        assert.deepStrictEqual(post2.data, { projectName: 'Other', days: 30, reset: false });
    });

    it('tests analyze-history attaches to a running analysis, and explains a missing policy and failures', async () => {
        const fast = { CB_POLL_INTERVAL_MS: '10' };
        const busy = await cli(['tests', 'analyze-history', '--project', 'Busy', '--wait'], { env: fast });
        assert.strictEqual(busy.code, 0, busy.stdout + busy.stderr);
        assert.match(busy.stdout, /already running for this project .* following it/);
        assert.match(busy.stdout, /✔ History analyzed/);

        const noPolicy = await cli(['--json', 'tests', 'analyze-history', '--project', 'No Policy']);
        assert.strictEqual(noPolicy.code, 1);
        assert.strictEqual(noPolicy.json.code, 'no_policy');
        assert.strictEqual(noPolicy.json.error, 'Assign a failure policy to this project first (Test Health › Policies).');

        const failed = await cli(['--json', 'tests', 'analyze-history', '--project', 'Broken Job', '--wait'], { env: fast });
        assert.strictEqual(failed.code, 1);
        assert.strictEqual(failed.json.error, 'History analysis failed: database timeout');
        assert.strictEqual(failed.json.status.state, 'failed');
    });

    it('quarantine, unquarantine, mute and unmute post the action (ignore and stop-ignoring still work)', async () => {
        const r = await cli(['tests', 'unquarantine', 'Checkout › Apply promo code', '--project', 'Web Store Regression', '--note', 'locator updated']);
        assert.strictEqual(r.code, 0, r.stdout + r.stderr);
        assert.deepStrictEqual(lastRequest('/test-health/api/tests/action').data,
            { caseName: 'Checkout › Apply promo code', projectName: 'Web Store Regression', action: 'unquarantine', note: 'locator updated' });
        assert.strictEqual(r.stdout.trim(), '✔ Unquarantined → Verifying. Runs in suites again and its failures alert as usual; it is back to normal after it passes 3 times in a row.');

        // the commands are mute / unmute; the API (and --json) keep ignore / stop-ignoring
        for (const [command, action] of [['quarantine', 'quarantine'], ['mute', 'ignore'], ['unmute', 'stop-ignoring'], ['ignore', 'ignore'], ['stop-ignoring', 'stop-ignoring']]) {
            const j = await cli(['--json', 'tests', command, '123']);
            assert.strictEqual(j.json.ok, true, command);
            assert.strictEqual(j.json.action, action);
            assert.deepStrictEqual(lastRequest('/test-health/api/tests/action').data, { caseId: 123, action });
        }
        const muted = await cli(['tests', 'mute', '123']);
        assert.strictEqual(muted.stdout.trim(), '✔ Muted → Muted. Still runs in suites; its failures send no alert (the run still shows as failed).');
    });

    it('start --include-quarantined sends includeQuarantined in the run request', async () => {
        await cli(['start', 'suite', '42', '--include-quarantined']);
        assert.strictEqual(lastRequest('/suites/api/suite/42/run').data.includeQuarantined, true);
        await cli(['start', 'suite', '42']);
        assert.strictEqual(lastRequest('/suites/api/suite/42/run').data.includeQuarantined, undefined);
    });
});
