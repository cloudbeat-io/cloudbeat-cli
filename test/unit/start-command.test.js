const fs = require('fs');
const http = require('http');
const assert = require('node:assert');
const { describe, it, before, after } = require('node:test');
const os = require('os');
const path = require('path');
const { runCli } = require('./helpers/run-cli');

const API_KEY = 'start-key-0000';

// Records the run requests and answers 404 (no such suite or case), so the CLI stops right after the request.
function startMockCloudBeat() {
    const state = { requests: [] };
    const server = http.createServer((req, res) => {
        const chunks = [];
        req.on('data', c => chunks.push(c));
        req.on('end', () => {
            const url = new URL(req.url, 'http://localhost');
            const body = Buffer.concat(chunks).toString('utf8');
            state.requests.push({ method: req.method, path: url.pathname, body: body ? JSON.parse(body) : undefined });
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ statusCode: 404, errorMessage: 'Not found' }));
        });
    });
    return new Promise(resolve => server.listen(0, '127.0.0.1', () => {
        resolve({ state, server, url: `http://127.0.0.1:${server.address().port}/` });
    }));
}

describe('start', () => {
    let api;
    let tmpDir;
    let env;
    const runRequest = () => api.state.requests.find(r => r.method === 'POST' && r.path.endsWith('/run'));

    before(async () => {
        api = await startMockCloudBeat();
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-start-'));
        env = { CB_CONFIG_DIR: path.join(tmpDir, 'config'), CB_API_KEY: API_KEY, CB_API_URL: api.url, CB_PROJECT: '' };
    });

    after(() => {
        api.server.close();
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    it('runs a suite by name when --project is given', async () => {
        api.state.requests.length = 0;
        await runCli(['start', 'suite', 'Promo codes at checkout', '--project', 'Brewline Shop'], { cwd: tmpDir, env });
        const r = runRequest();
        assert.strictEqual(r.path, '/suites/api/suite/0/run');
        assert.strictEqual(r.body.testName, 'Promo codes at checkout');
        assert.strictEqual(r.body.projectName, 'Brewline Shop');
    });

    it('keeps a suite id an id when --project is given too', async () => {
        api.state.requests.length = 0;
        await runCli(['start', 'suite', '1001490', '--project', 'Brewline Shop'], { cwd: tmpDir, env });
        const r = runRequest();
        // the API answers 400 to an id together with a name or a project
        assert.strictEqual(r.path, '/suites/api/suite/1001490/run');
        assert.strictEqual(r.body.testName, undefined);
        assert.strictEqual(r.body.projectName, undefined);
    });

    it('keeps a case id an id when --project is given too', async () => {
        api.state.requests.length = 0;
        await runCli(['start', 'case', '70224', '--project', 'Brewline Shop'], { cwd: tmpDir, env });
        const r = runRequest();
        assert.strictEqual(r.path, '/cases/api/case/70224/run');
        assert.strictEqual(r.body.projectName, undefined);
    });

    it('runs a suite by id without --project', async () => {
        api.state.requests.length = 0;
        await runCli(['start', 'suite', '34984'], { cwd: tmpDir, env });
        assert.strictEqual(runRequest().path, '/suites/api/suite/34984/run');
    });
});
