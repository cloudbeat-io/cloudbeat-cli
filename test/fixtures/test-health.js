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
];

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
});

module.exports = { items, summary, fixContext, promoItem };
