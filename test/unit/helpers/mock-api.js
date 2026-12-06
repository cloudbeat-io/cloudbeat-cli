/*
 * Minimal stand-in for the CloudBeat Admin API endpoints used by the CLI.
 * Records every request, so tests can assert on what was sent.
 */
const http = require('http');
const testHealth = require('../../fixtures/test-health');

const API_KEY = 'test-key-0000-1111-2222';

function startMockApi() {
    const state = { projects: [{ id: 7, name: 'Demo', type: 'Playwright' }], sync: {}, requests: [], nextId: 100, backfill: {} };

    let apiUrl;
    const server = http.createServer((req, res) => {
        const chunks = [];
        req.on('data', c => chunks.push(c));
        req.on('end', () => {
            const url = new URL(req.url, 'http://localhost');
            const body = Buffer.concat(chunks).toString('latin1');
            const jsonPart = (/name="data"[\s\S]*?\r\n\r\n([\s\S]*?)\r\n--/.exec(body) || [])[1];
            const fileName = (/name="file"; filename="([^"]+)"/.exec(body) || [])[1];
            const isJson = (req.headers['content-type'] || '').includes('application/json') && body;
            const data = jsonPart ? JSON.parse(jsonPart) : isJson ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : undefined;
            const query = Object.fromEntries([...url.searchParams].filter(([k]) => k !== 'rnd'));
            state.requests.push({ method: req.method, path: url.pathname, data, fileName, query });

            const send = (code, payload) => {
                res.writeHead(code, { 'Content-Type': typeof payload === 'string' ? 'text/plain' : 'application/json' });
                res.end(typeof payload === 'string' ? payload : JSON.stringify(payload));
            };

            // public file URLs (like CloudBeat's /localfiles/): no credentials needed, and none may be sent
            if (url.pathname.startsWith('/files/')) {
                if (req.headers['x-api-key'] || url.searchParams.has('apiKey')) {
                    return send(400, 'credentials must not be sent to file URLs');
                }
                if (url.pathname === '/files/missing.zip') {
                    return send(404, 'not found');
                }
                res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
                return res.end(`content of ${url.pathname}`);
            }
            // the key must arrive as a header - never in the URL
            if (url.searchParams.has('apiKey')) {
                return send(400, 'apiKey must not be sent as a query parameter');
            }
            if (req.headers['x-api-key'] !== API_KEY) {
                return send(401, 'Invalid apiKey');
            }
            const path = url.pathname;
            if (path === '/projects/api/project/list/details') {
                return send(200, state.projects);
            }
            if (path === '/projects/api/project' && req.method === 'POST') {
                if (!data.gitSettings && data.settings.syncType === 'Git') {
                    return send(400, 'Git repository URL is missing');
                }
                const id = state.nextId++;
                state.projects.push({ id, name: data.name, type: data.type });
                const hasCredentials = !!(data.gitSettings && (data.gitSettings.token || data.gitSettings.password));
                const fails = data.settings.syncType === 'Git' && !hasCredentials;
                state.sync[id] = { polls: 0, created: true, final: fails ? { syncStatus: 'failure', message: 'Authentication failed' } : { syncStatus: 'success' } };
                return send(200, { id });
            }
            const statusMatch = /^\/projects\/api\/project\/(\d+)\/sync\/status$/.exec(path);
            if (statusMatch) {
                const sync = state.sync[statusMatch[1]] || (state.sync[statusMatch[1]] = { polls: 0, final: { syncStatus: 'success' } });
                sync.polls++;
                // first poll: a new project is still synchronizing, an existing one reports its previous synchronization
                if (sync.polls < 2) {
                    return send(200, sync.created
                        ? { commitHash: 'bbb', syncDate: '2026-01-02T00:00:00', syncStatus: 'in progress' }
                        : { commitHash: 'aaa', syncDate: '2026-01-01T00:00:00', syncStatus: 'success' });
                }
                return send(200, { commitHash: 'bbb', syncDate: '2026-01-02T00:00:00', ...sync.final });
            }
            if (/^\/projects\/api\/project\/\d+\/sync$/.test(path) || /sync\/artifacts\/\d+\/?$/.test(path)) {
                return send(200, {});
            }
            // Test Health
            if (path === '/test-health/api/tests' && req.method === 'GET') {
                const statuses = (query.status || '').split(',');
                return send(200, { statusCode: 200, data: { items: testHealth.items.filter(i => statuses.includes(i.status)), summary: testHealth.summary } });
            }
            if (path === '/test-health/api/tests/fix-context') {
                const known = query.caseId === '123' || query.caseName === testHealth.promoItem.caseName;
                return known ? send(200, { statusCode: 200, data: testHealth.fixContext(apiUrl) }) : send(404, { message: 'Test not found' });
            }
            if (path === '/test-health/api/tests/action' && req.method === 'POST') {
                const handling = { 'quarantine': 'quarantined', 'unquarantine': 'verifying', 'ignore': 'ignored', 'stop-ignoring': 'running' }[data.action];
                return send(200, { statusCode: 200, data: { ...testHealth.promoItem, handling, verifyPasses: 0 } });
            }
            if (path === '/folder-export/api/projects') {
                if (query.projectName === 'No Export') {
                    return send(404, { statusCode: 404, errorMessage: { message: 'Folder export is not turned on for this CloudBeat installation' } });
                }
                if (req.method === 'PUT') {
                    state.folderExport = data;
                }
                const settings = state.folderExport || { failures: { enabled: false, suiteIds: null, caseRuns: true, newOnly: false, include: null }, monitors: { enabled: false, monitorIds: null } };
                return send(200, { statusCode: 200, data: settings });
            }
            if (path === '/test-health/api/optimize') {
                return send(200, { statusCode: 200, data: { ...testHealth.optimizeReport, days: parseInt(query.days || '30', 10) } });
            }
            /*
             * History analysis (backfill). Projects: "No Policy" -> 400; "Busy" -> 409 (one is running);
             * anything else starts one that finishes after two status polls ("Broken Job" fails).
             */
            if (path === '/test-health/api/projects/backfill') {
                const key = data ? data.projectName || data.projectId : query.projectName || query.projectId;
                const job = state.backfill[key];
                const status = polls => ({
                    state: polls >= 2 ? (key === 'Broken Job' ? 'failed' : 'done') : 'running', projectId: 7, days: job ? job.days : 60, reset: job ? job.reset : true,
                    resultsProcessed: Math.min(1200, 340 + polls * 430), resultsTotal: 1200, resultsSkipped: 0, iterationsProcessed: 24000,
                    eventsWritten: 57, casesWritten: 311, startedAt: '2026-11-17T10:00:00', finishedAt: polls >= 2 ? '2026-11-17T10:01:30' : null,
                    error: polls >= 2 && key === 'Broken Job' ? 'database timeout' : null,
                });
                if (req.method === 'POST') {
                    if (key === 'No Policy') {
                        return send(400, { message: 'The project has no failure policy' });
                    }
                    if (key === 'Busy' || (job && job.polls < 2)) {
                        state.backfill[key] = job || { polls: 0, days: 60, reset: true };
                        return send(409, { statusCode: 409, data: status(state.backfill[key].polls) });
                    }
                    state.backfill[key] = { polls: 0, days: data.days, reset: data.reset };
                    return send(202, { statusCode: 202, data: status(0) });
                }
                if (!job) {
                    return send(200, { statusCode: 200, data: { state: 'none' } });
                }
                job.polls++;
                return send(200, { statusCode: 200, data: status(job.polls) });
            }
            return send(404, 'not found');
        });
    });

    return new Promise(resolve => {
        server.listen(0, '127.0.0.1', () => {
            apiUrl = `http://127.0.0.1:${server.address().port}`;
            resolve({
                url: apiUrl,
                state,
                close: () => new Promise(done => server.close(done)),
            });
        });
    });
}

module.exports = { startMockApi, API_KEY };
