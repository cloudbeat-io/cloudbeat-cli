const fs = require('fs');
const http = require('http');
const assert = require('node:assert');
const { describe, it, before, after } = require('node:test');
const os = require('os');
const path = require('path');
const { runCli } = require('./helpers/run-cli');

const API_KEY = 'xray-key-0000';

// what the CloudBeat server returns for GET xray/api/issues/SHOP-123 (features/xray-import/SPEC.md §6)
const issue = (base) => ({
    key: 'SHOP-123', kind: 'test', issueType: 'Test', summary: 'Apply a promo code',
    description: 'Checks coupons.', descriptionFormat: 'text', labels: ['checkout'], status: 'Ready',
    url: 'https://shop.atlassian.net/browse/SHOP-123',
    project: { key: 'SHOP', cloudbeatProjectId: 7 },
    test: {
        testType: 'manual', testTypeName: 'Manual', gherkin: null, scenarioType: null, unstructured: null,
        steps: [
            { index: 1, action: 'Log in as ${user}', data: null, expected: 'Home page', calledFrom: null, attachments: [] },
            { index: 2, action: 'Open the cart', data: 'item: mug\nsize: 340 g', expected: 'Cart shows 1 item', calledFrom: 'SHOP-77', attachments: [
                { id: '501', fileName: 'cart.png', mimeType: 'image/png', size: 7, url: `${base}xray/api/issues/SHOP-123/attachments/501?projectId=7` },
                { id: '502', fileName: '../../evil:name.png', mimeType: 'image/png', size: 4, url: 'xray/api/issues/SHOP-123/attachments/502?projectId=7' },
                { id: '503', fileName: 'gone.png', mimeType: 'image/png', size: 1, url: 'xray/api/issues/SHOP-123/attachments/503?projectId=7' },
                { id: '504', fileName: 'in-jira.png', mimeType: 'image/png', size: null, url: null },
            ] },
        ],
        preconditions: [{ key: 'SHOP-90', summary: 'Customer exists', type: 'manual', definition: 'A customer account exists' }],
        parameters: [{ name: 'user', values: ['alice', 'bob'] }],
    },
    warnings: ['Xray: something minor'],
});

function startMockCloudBeat() {
    const state = { requests: [], user: null };
    const server = http.createServer((req, res) => {
        const chunks = [];
        req.on('data', c => chunks.push(c));
        req.on('end', () => {
            const url = new URL(req.url, 'http://localhost');
            url.searchParams.delete('rnd'); // the API client's cache buster
            const body = Buffer.concat(chunks).toString('utf8');
            state.requests.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body: body ? JSON.parse(body) : undefined });
            // like the Admin API: JSON answers in an envelope, files and plain text as they are
            const send = (code, payload, type = 'application/json') => {
                res.writeHead(code, { 'Content-Type': type });
                if (typeof payload === 'string' || Buffer.isBuffer(payload)) {
                    return res.end(payload);
                }
                return res.end(JSON.stringify(code < 400 ? { statusCode: code, data: payload } : { statusCode: code, errorMessage: payload }));
            };
            if (req.headers['x-api-key'] !== API_KEY) {
                return send(401, 'Invalid apiKey', 'text/plain');
            }
            // like the server, keys are case-insensitive
            const p = url.pathname.replace(/\/issues\/([^/]+)/, (_, key) => `/issues/${key.toUpperCase()}`);
            const project = url.searchParams.get('projectName') || url.searchParams.get('projectId');
            if (p === '/xray/api/status') {
                if (project === 'Unmapped') {
                    return send(200, { ok: false, configured: true, flavour: 'server', project: { id: 8, name: 'Unmapped' }, projectKeys: [],
                        checks: [{ name: 'integration', ok: true, detail: 'Xray Server/Data Center' },
                            { name: 'project mapping', ok: false, code: 'xray_project_not_mapped', detail: 'CloudBeat project "Unmapped" has no Jira projects mapped.' }],
                        user: null });
                }
                return send(200, { ok: true, configured: true, flavour: 'server', jiraHost: 'jira.example.com', project: { id: 7, name: 'Web Store' }, projectKeys: ['SHOP'],
                    checks: [{ name: 'integration', ok: true }, { name: 'project mapping', ok: true }, { name: 'credentials', ok: true, detail: 'accepted' }, { name: 'project SHOP', ok: true }],
                    user: state.user });
            }
            if (p === '/xray/api/issues/SHOP-123') {
                const result = issue('');
                if (url.searchParams.get('raw') === 'true') {
                    result.raw = { calls: [{ method: 'GET', url: 'https://jira.example.com/rest/api/2/issue/SHOP-123', status: 200 }] };
                }
                return send(200, result);
            }
            if (p === '/xray/api/issues/SHOP-7') {
                return send(200, { key: 'SHOP-7', kind: 'other', issueType: 'Story', summary: 'A story', test: null, warnings: [] });
            }
            if (p === '/xray/api/issues/HR-1') {
                return send(403, { error: 'xray_project_not_allowed', message: 'CloudBeat project "Web Store" may read Jira project SHOP, not HR.' });
            }
            if (p === '/xray/api/issues/SHOP-123/attachments/501') {
                return send(200, Buffer.from('PNGDATA'), 'image/png');
            }
            if (p === '/xray/api/issues/SHOP-123/attachments/502') {
                return send(200, Buffer.from('EVIL'), 'image/png');
            }
            if (p === '/xray/api/issues/SHOP-123/attachments/503') {
                return send(404, { error: 'not_found', message: 'Xray no longer has attachment "gone.png".' });
            }
            if (p === '/xray/api/tests' && req.method === 'GET') {
                if (url.searchParams.get('requirement') === 'SHOP-1') {
                    return send(200, { requirement: 'SHOP-1', tests: [], warnings: [] });
                }
                return send(200, { requirement: 'SHOP-87', tests: [{ key: 'SHOP-131', summary: 'Cart at 50 ships free', status: 'Backlog', labels: ['checkout'], url: 'https://x/browse/SHOP-131' }],
                    warnings: ['1 linked test(s) in Jira projects that "Web Store" may not read were left out.'] });
            }
            if (p === '/xray/api/tests' && req.method === 'POST') {
                const test = JSON.parse(body);
                if (test.jiraProject === 'HR') {
                    return send(403, { error: 'xray_project_not_allowed', message: 'CloudBeat project "Web Store" may read Jira project SHOP, not HR.' });
                }
                return send(200, { key: 'SHOP-131', issueId: '10500', url: 'https://shop.atlassian.net/browse/SHOP-131', jiraProject: 'SHOP',
                    requirement: test.requirement || null, steps: (test.steps || []).length, warnings: test.requirement === 'SHOP-9' ? ['Xray kept 1 of 2 steps.'] : [] });
            }
            if (p === '/xray/api/user' && req.method === 'PUT') {
                state.user = { jiraUser: JSON.parse(body).jiraUser, displayName: 'Jane', status: 'pending', verifiedBy: null, note: 'Waiting for an account admin to approve it.' };
                return send(200, { user: state.user });
            }
            if (p === '/xray/api/user' && req.method === 'GET') {
                return send(200, { user: state.user });
            }
            if (p === '/xray/api/user' && req.method === 'DELETE') {
                state.user = null;
                res.writeHead(204);
                return res.end();
            }
            return send(404, 'not found', 'text/plain');
        });
    });
    return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({
        url: `http://127.0.0.1:${server.address().port}`,
        state,
        close: () => new Promise(done => server.close(done)),
    })));
}

describe('xray commands', () => {
    let api;
    let tmpDir;
    let env;

    const cli = (args, opts = {}) => runCli(args, { cwd: tmpDir, ...opts, env: { ...env, ...(opts.env || {}) } });
    const lastRequest = (pathStart) => [...api.state.requests].reverse().find(r => r.path.startsWith(pathStart));

    before(async () => {
        api = await startMockCloudBeat();
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-cli-xray-'));
        env = { CB_CONFIG_DIR: path.join(tmpDir, 'config'), CB_API_KEY: API_KEY, CB_API_URL: api.url, CB_PROJECT: '' };
    });

    after(async () => {
        await api.close();
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    it('needs a CloudBeat project', async () => {
        const r = await cli(['--json', 'xray', 'test', 'SHOP-123']);
        assert.strictEqual(r.code, 1);
        assert.strictEqual(r.json.code, 'invalid_args');
        assert.match(r.json.error, /--project/);
    });

    it('takes the project from .cloudbeat/setup.md', async () => {
        const dir = path.join(tmpDir, 'with-setup', 'sub');
        fs.mkdirSync(path.join(tmpDir, 'with-setup', '.cloudbeat'), { recursive: true });
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(tmpDir, 'with-setup', '.cloudbeat', 'setup.md'), '# Setup\n- project id / name / type: 7 / Web Store / Playwright\n');
        const r = await cli(['--json', 'xray', 'whoami'], { cwd: dir });
        assert.strictEqual(r.code, 0, r.stdout + r.stderr);
        assert.deepStrictEqual(lastRequest('/xray/api/status').query, { projectName: 'Web Store' });
    });

    it('whoami reports every check, and fails with the code of the first failed one', async () => {
        const ok = await cli(['--json', 'xray', 'whoami', '--project', '7']);
        assert.strictEqual(ok.code, 0, ok.stdout + ok.stderr);
        assert.strictEqual(ok.json.ok, true);
        assert.deepStrictEqual(ok.json.projectKeys, ['SHOP']);
        assert.deepStrictEqual(lastRequest('/xray/api/status').query, { projectId: '7' });

        const human = await cli(['xray', 'whoami', '--project', 'Web Store']);
        assert.match(human.stdout, /✔ credentials: accepted/);
        assert.match(human.stdout, /Your Jira user: not set/);

        const unmapped = await cli(['--json', 'xray', 'whoami', '--project', 'Unmapped']);
        assert.strictEqual(unmapped.code, 1);
        assert.strictEqual(unmapped.json.code, 'xray_project_not_mapped');
        assert.match(unmapped.json.hint, /account admin can map Jira projects/);
        assert.strictEqual(unmapped.json.status.checks.length, 2);
    });

    it('test downloads attachments through CloudBeat and replaces their url with a local path', async () => {
        const r = await cli(['--json', 'xray', 'test', 'SHOP-123', '--project', 'Web Store']);
        assert.strictEqual(r.code, 0, r.stdout + r.stderr);
        assert.strictEqual(r.json.ok, true);
        assert.strictEqual(r.json.key, 'SHOP-123');
        assert.strictEqual(r.json.test.steps[1].calledFrom, 'SHOP-77');
        assert.deepStrictEqual(r.json.test.parameters, [{ name: 'user', values: ['alice', 'bob'] }]);
        assert.ok(!('raw' in r.json));

        const [cart, evil, gone, inJira] = r.json.test.steps[1].attachments;
        assert.strictEqual(cart.path, path.join('test-results', 'xray', 'SHOP-123', '2-cart.png'));
        assert.strictEqual(fs.readFileSync(path.join(tmpDir, cart.path), 'utf8'), 'PNGDATA');
        assert.ok(!('url' in cart));
        // a hostile file name cannot leave the attachments folder
        assert.strictEqual(path.dirname(evil.path), path.join('test-results', 'xray', 'SHOP-123'));
        assert.strictEqual(fs.readFileSync(path.join(tmpDir, evil.path), 'utf8'), 'EVIL');
        assert.strictEqual(gone.path, null);
        assert.strictEqual(inJira.path, null);
        assert.ok(r.json.warnings.some(w => /gone\.png" was not downloaded: Xray no longer has attachment/.test(w)), r.json.warnings.join('\n'));
        assert.ok(r.json.warnings.includes('Xray: something minor'));
    });

    it('test --attachments-dir, --raw and the human output', async () => {
        const r = await cli(['xray', 'test', 'shop-123', '--project', 'Web Store', '--attachments-dir', 'shots', '--raw']);
        assert.strictEqual(r.code, 0, r.stdout + r.stderr);
        const issueRequest = [...api.state.requests].reverse().find(q => /^\/xray\/api\/issues\/[^/]+$/i.test(q.path));
        assert.strictEqual(issueRequest.query.raw, 'true');
        assert.ok(fs.existsSync(path.join(tmpDir, 'shots', '2-cart.png')));
        assert.match(r.stdout, /^SHOP-123: Apply a promo code/);
        assert.match(r.stdout, /2\. Open the cart {3}\[from SHOP-77\]\n {3}Data: item: mug\n {9}size: 340 g\n {3}Expected: Cart shows 1 item\n {3}Attachment: shots[/\\]2-cart\.png/);
        assert.match(r.stdout, /Precondition SHOP-90: Customer exists/);
        assert.match(r.stdout, /user: alice \| bob/);
    });

    it('test fails with not_a_test for other issue types', async () => {
        const r = await cli(['--json', 'xray', 'test', 'SHOP-7', '--project', 'Web Store']);
        assert.strictEqual(r.code, 1);
        assert.strictEqual(r.json.code, 'not_a_test');
        assert.strictEqual(r.json.issueType, 'Story');
    });

    it('test passes the server error code through, with a hint', async () => {
        const r = await cli(['--json', 'xray', 'test', 'HR-1', '--project', 'Web Store']);
        assert.strictEqual(r.code, 1);
        assert.strictEqual(r.json.code, 'xray_project_not_allowed');
        assert.match(r.json.error, /may read Jira project SHOP, not HR/);
        assert.match(r.json.hint, /--project/);
    });

    it('reports an older server without Xray import', async () => {
        const r = await cli(['--json', 'xray', 'test', 'OLD-1', '--project', 'Web Store']);
        assert.strictEqual(r.code, 1);
        assert.strictEqual(r.json.code, 'not_supported');
    });

    it('user set, show and clear', async () => {
        const set = await cli(['--json', 'xray', 'user', 'set', ' jane ']);
        assert.strictEqual(set.code, 0, set.stdout + set.stderr);
        assert.deepStrictEqual(lastRequest('/xray/api/user').body, { jiraUser: 'jane' });
        assert.strictEqual(set.json.user.status, 'pending');

        const show = await cli(['xray', 'user', 'show']);
        assert.match(show.stdout, /Your Jira user: jane \(Jane\) - pending\nWaiting for an account admin/);

        const clear = await cli(['--json', 'xray', 'user', 'clear']);
        assert.strictEqual(clear.json.user, null);
        const cleared = await cli(['--json', 'xray', 'user', 'show']);
        assert.strictEqual(cleared.json.user, null);
    });

    it('test still reads a test after "test create" was added', async () => {
        const r = await cli(['--json', 'xray', 'test', 'shop-123', '--project', 'Web Store']);
        assert.strictEqual(r.code, 0, r.stdout + r.stderr);
        assert.strictEqual(r.json.key, 'SHOP-123');
    });

    it('test create sends the file, with the flags winning, and prints the new key', async () => {
        const file = path.join(tmpDir, 'new-test.json');
        fs.writeFileSync(file, JSON.stringify({
            summary: 'Old summary', description: 'Cart totals around the threshold.', labels: ['checkout'], requirement: 'SHOP-1',
            steps: [{ action: 'Add products', data: 'total 50.00', expected: 'Cart shows 50.00' }, { action: 'Open the checkout', expected: 'Shipping is free' }],
        }));
        const r = await cli(['xray', 'test', 'create', '--file', file, '--summary', 'Free shipping from 50', '--requirement', 'SHOP-87',
            '--label', 'smoke, shipping', '--project', 'Web Store']);
        assert.strictEqual(r.code, 0, r.stdout + r.stderr);
        const sent = lastRequest('/xray/api/tests');
        assert.strictEqual(sent.query.projectName, 'Web Store');
        assert.strictEqual(sent.body.summary, 'Free shipping from 50');
        assert.strictEqual(sent.body.requirement, 'SHOP-87');
        assert.deepStrictEqual(sent.body.labels, ['checkout', 'smoke', 'shipping']);
        assert.strictEqual(sent.body.steps[1].expected, 'Shipping is free');
        assert.match(r.stdout, /Created SHOP-131 in SHOP: 2 steps, tests SHOP-87\nhttps:\/\/shop.atlassian.net\/browse\/SHOP-131/);
    });

    it('test create reads stdin, passes warnings through, and --dry-run creates nothing', async () => {
        const input = JSON.stringify({ summary: 'From stdin', requirement: 'SHOP-9', steps: [{ action: 'One' }, { action: 'Two' }] });
        const r = await cli(['--json', 'xray', 'test', 'create', '--file', '-', '--project', 'Web Store'], { stdin: input });
        assert.strictEqual(r.code, 0, r.stdout + r.stderr);
        assert.deepStrictEqual(r.json.warnings, ['Xray kept 1 of 2 steps.']);

        const sent = api.state.requests.length;
        const dry = await cli(['xray', 'test', 'create', '--file', '-', '--dry-run'], { stdin: input });
        assert.strictEqual(dry.code, 0, dry.stdout + dry.stderr);
        assert.match(dry.stdout, /nothing created[\s\S]*Summary: From stdin[\s\S]*Tests: SHOP-9[\s\S]*2\. Two/);
        assert.strictEqual(api.state.requests.length, sent);
    });

    it('test create checks the input before calling CloudBeat, and passes server errors through', async () => {
        const sent = api.state.requests.length;
        const noSummary = await cli(['--json', 'xray', 'test', 'create', '--file', '-', '--project', 'Web Store'], { stdin: '{ "steps": [] }' });
        assert.strictEqual(noSummary.json.code, 'invalid_args');
        assert.match(noSummary.json.error, /needs a summary/);
        const noAction = await cli(['--json', 'xray', 'test', 'create', '--summary', 'S', '--file', '-', '--project', 'Web Store'], { stdin: '{ "steps": [ { "data": "x" } ] }' });
        assert.match(noAction.json.error, /Step 1 has no "action"/);
        const notJson = await cli(['--json', 'xray', 'test', 'create', '--file', '-', '--project', 'Web Store'], { stdin: 'summary: x' });
        assert.match(notJson.json.error, /one JSON object/);
        assert.strictEqual(api.state.requests.length, sent);

        const refused = await cli(['--json', 'xray', 'test', 'create', '--summary', 'S', '--jira-project', 'HR', '--project', 'Web Store']);
        assert.strictEqual(refused.code, 1);
        assert.strictEqual(refused.json.code, 'xray_project_not_allowed');
    });

    it('test list --requirement lists the story\'s tests, and test get still reads one', async () => {
        const r = await cli(['xray', 'test', 'list', '--requirement', 'shop-87', '--project', 'Web Store']);
        assert.strictEqual(r.code, 0, r.stdout + r.stderr);
        assert.strictEqual(lastRequest('/xray/api/tests').query.requirement, 'shop-87');
        assert.match(r.stdout, /SHOP-87 is covered by 1 Xray test:\n {2}SHOP-131 {2}Cart at 50 ships free {2}\[Backlog\] {2}\(checkout\)\nWarning: 1 linked/);
        const none = await cli(['--json', 'xray', 'test', 'list', '--requirement', 'SHOP-1', '--project', 'Web Store']);
        assert.deepStrictEqual(none.json.tests, []);
        const missing = await cli(['--json', 'xray', 'test', 'list', '--project', 'Web Store']);
        assert.strictEqual(missing.code, 1);
        const get = await cli(['--json', 'xray', 'test', 'get', 'SHOP-123', '--project', 'Web Store']);
        assert.strictEqual(get.json.key, 'SHOP-123');
    });

    it('an invalid API key is reported as such', async () => {
        const r = await cli(['--json', 'xray', 'user', 'show'], { env: { CB_API_KEY: 'wrong' } });
        assert.strictEqual(r.code, 1);
        assert.strictEqual(r.json.code, 'invalid_api_key');
    });
});
