/*
 * Sample Test Health data, following the contracts of the CloudBeat Test Health API (TestHealthItem, FixContext).
 * Times are local, so the formatted output does not depend on the time zone of the machine running the tests.
 */
const promoItem = {
    caseId: 123, caseName: 'Checkout › Apply promo code', projectId: 7, projectName: 'Web Store Regression',
    suiteNames: ['Checkout E2E'],
    status: 'broken', statusSince: '2026-11-12T08:14:00',
    handling: 'quarantined', handlingSince: '2026-11-13T08:15:00', handlingSetBy: 'policy', handlingUserName: null,
    source: 'rule', ruleId: 14, confidence: 92,
    reason: '#promo-input no longer exists; baseline shows the field renamed to #coupon-code in build 4.18',
    typicalCause: 'Locator changed, or element not loaded yet',
    verifyPasses: 0, passesToConfirm: 3,
    lastRuns: ['P', 'P', 'P', 'P', 'F', 'F', 'F', 'F', 'S', 'S'],
    lastResultId: 1842, lastIterationId: 55555,
};

const items = [
    promoItem,
    { ...promoItem, caseId: 124, caseName: 'Login › SSO redirect to Okta', confidence: 87, statusSince: '2026-11-15T09:00:00', reason: 'Timeout waiting for Okta redirect' },
    { ...promoItem, caseId: 125, caseName: 'Profile › Upload avatar', confidence: 100, handling: 'verifying', verifyPasses: 2, statusSince: '2026-11-09T10:00:00' },
    { ...promoItem, caseId: 126, caseName: 'Reports › Legacy PDF export', confidence: null, source: 'manual', handling: 'ignored', statusSince: '2026-08-30T10:00:00' },
    { ...promoItem, caseId: 127, caseName: 'Search › Suggestions', status: 'flaky', confidence: null, source: 'history', handling: 'ignored', statusSince: '2026-11-10T10:00:00' },
    { ...promoItem, caseId: 128, caseName: 'Payments › 3DS challenge', status: 'environment', confidence: null, source: 'cross-test', handling: 'ignored', statusSince: '2026-11-16T10:00:00' },
    { ...promoItem, caseId: 129, caseName: 'Cart › Remove item', status: 'regressed', confidence: 95, source: 'ai', handling: 'running', handlingSetBy: null, statusSince: '2026-11-17T07:30:00', reason: 'Item stays in the cart after Remove (expected 0 items, got 1)' },
];

// OptimizeItem / OptimizeReport (SPEC §10a)
const optimizations = [
    {
        caseId: 123, caseName: promoItem.caseName, kind: 'long-timeout',
        title: 'Timeout too long: locator.click 30 s → 5 s',
        detail: 'When it succeeds this step takes at most 2.5 s (p99 of 7 runs), but a failure waits 30 s. Lower the timeout to 5 s (2 × p99, at least 2 s).',
        stepName: 'locator.click', currentMs: 30000, suggestedMs: 5000, savingMsPerRun: 5556, runs: 7,
        evidence: { timeoutMs: 30000, p50Ms: 1300, p99Ms: 2485, maxMs: 2500, successfulSamples: 7, timeoutFailures: 2, matchedBy: 'step', stepKey: '2|locator.click' },
    },
    {
        caseId: 123, caseName: promoItem.caseName, kind: 'sleep',
        title: 'Explicit sleep: page.waitForTimeout 3 s',
        detail: 'Replace the 3 s sleep with a wait for the element or condition.',
        stepName: 'page.waitForTimeout', currentMs: 3000, suggestedMs: 0, savingMsPerRun: 3000, runs: 12,
        evidence: { matchedBy: 'name', stepKey: '3|page.waitForTimeout', avgMs: 3000, minMs: 3000, maxMs: 3010, cvPct: 0.1, runsAnalyzed: 12, runsPerDay: 4, savingMsPerDay: 12000 },
    },
];

const optimizeReport = {
    projectId: 7, days: 30, generatedAt: '2026-11-17T10:00:00', tests: 3, totalSavingMsPerRun: 84000,
    items: [
        { ...optimizations[0], savingMsPerRun: 60000 },
        optimizations[1],
        {
            caseId: 125, caseName: 'Profile › Upload avatar', kind: 'timeout-failures', title: '3 failures waited the full 30 s timeout',
            detail: null, stepName: 'locator.setInputFiles', currentMs: 30000, suggestedMs: null, savingMsPerRun: 20000, runs: 9,
            evidence: { failures: 3, timeoutMs: 30000, wastedMs: 90000, runsPerDay: 2, wastedMsPerDay: 60000, iterationIds: [1, 2, 3] },
        },
        {
            caseId: 126, caseName: 'Reports › Legacy PDF export', kind: 'slower', title: 'Slower than usual: +40%',
            detail: null, stepName: null, currentMs: 14000, suggestedMs: 10000, savingMsPerRun: 1000, runs: 15,
            evidence: { recentP50Ms: 14000, baselineP50Ms: 10000, trendPct: 40, recentRuns: 5, baselineRuns: 10, since: '2026-11-10T00:00:00' },
        },
        {
            caseId: 127, caseName: 'Search › Suggestions', kind: 'slow', title: 'Slow test: 12% of the suite time',
            detail: null, stepName: null, currentMs: 95000, suggestedMs: null, savingMsPerRun: 0, runs: 30,
            evidence: { p50Ms: 95000, p95Ms: 120000, projectMedianMs: 8000, sharePct: 12, cases: 40 },
        },
    ],
};

const summary = { flaky: 1, broken: 4, environment: 1, quarantined: 2, ignored: 3, verifying: 1, total: 6 };

// URLs are absolute public file URLs, like CloudBeat's /localfiles/ ones; "/files/missing.zip" answers 404
const fixContext = (base = 'http://files.example') => ({
    item: promoItem,
    failure: {
        resultId: 1842, iterationId: 55555, runId: 'a1b2c3', date: '2026-11-17T08:14:00',
        type: 'TimeoutError',
        message: 'locator.fill: Timeout 30000ms exceeded.\nwaiting for locator(\'#promo-input\')',
        stacktrace: '    at /home/runner/work/tests/checkout/promo.spec.ts:42:28\n    at /home/runner/work/node_modules/playwright-core/lib/client.js:10:5',
        location: 'tests/checkout/promo.spec.ts:42',
        failedStep: 'Fill promo code',
    },
    steps: [
        { name: 'Open cart', status: 'passed', duration: 1200, failure: null, screenshotUrl: null },
        { name: 'Fill promo code', status: 'failed', duration: 30010, failure: { message: 'locator.fill: Timeout 30000ms exceeded.' }, screenshotUrl: `${base}/files/error.png` },
    ],
    logs: [{ time: 1763367240000, level: 'info', message: 'navigating to /cart' }, 'plain line'],
    attachments: [
        { name: 'trace.zip', type: 'PlaywrightTrace', subtype: 'PlaywrightTrace', url: `${base}/files/trace.zip` },
        { name: 'network.har', type: 'Har', subtype: 'Har', url: `${base}/files/network.har` },
        { name: 'video.webm', type: 'Video', subtype: 'Video', url: `${base}/files/missing.zip` },
    ],
    screenshots: { error: `${base}/files/error.png`, baseline: `${base}/files/baseline.png` },
    baseline: { resultId: 1790, date: '2026-11-11T08:12:00' },
    history: Array.from({ length: 10 }, (_, i) => ({
        date: `2026-11-${String(8 + i).padStart(2, '0')}T08:14:00`, resultId: 1780 + i * 7,
        status: i < 4 ? 'passed' : 'failed', signature: i < 4 ? null : 'TimeoutError:#promo-input', message: i < 4 ? null : 'Timeout 30000ms exceeded | waiting',
    })),
    environment: { browser: 'Chrome 149', os: 'Linux', device: null, location: 'eu-west' },
    optimizations,
});

module.exports = { items, summary, fixContext, promoItem, optimizations, optimizeReport };
