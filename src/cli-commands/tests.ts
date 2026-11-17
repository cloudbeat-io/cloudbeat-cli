import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { ResultApi } from '@cloudbeat/client/v1';
import axios from 'axios';
import { IAuth } from '../lib/config';
import * as out from '../lib/output';
import {
    buildContextMarkdown, buildPromptMarkdown, createStyle, formatActionResult, formatConfidence, formatDayTime, formatStatus,
    formatTestsFooter, formatTestsTable, IBundleFile, IFixContext, IStyle, ITestHealthItem, logLine, shouldUseColor, slugify,
    STATUS_LABELS, summarizeHistory, TestAction, TestHealthStatus,
} from '../lib/testHealth';

/*
 * Test Health commands: list broken/flaky/environment tests, download everything a local AI coding agent needs to fix one
 * ("tests fix"), and change how CloudBeat handles a test (quarantine, unquarantine, ignore, stop-ignoring).
 * CloudBeat does not call any AI here - the bundle is made for the developer's own agent.
 */

const TESTS_PATH = '/test-health/api/tests';
export const DEFAULT_FIX_DIR = path.join('.cloudbeat', 'fix');
const DOWNLOAD_TIMEOUT = 120 * 1000;
const MAX_REDIRECTS = 5;

// gives access to the API client's HTTP instance, which carries the API key (as a header) and the base URL
class TestHealthClient extends ResultApi {
    async getJson(urlPath: string, params: Record<string, string | number | undefined>): Promise<any> {
        const query = Object.entries(params)
            .filter(([, value]) => value !== undefined && value !== '')
            .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
            .join('&');
        return unwrap(await this.instance.get(query ? `${urlPath}?${query}` : urlPath));
    }

    async postJson(urlPath: string, body: object): Promise<any> {
        return unwrap(await this.instance.post(urlPath, body));
    }
}

// some API versions wrap the payload in { data: ... }
const unwrap = (body: any) =>
    body && typeof body === 'object' && !Array.isArray(body) && 'data' in body && Object.keys(body).length <= 3 ? body.data : body;

const client = (auth: IAuth) => new TestHealthClient(auth.apiKey, auth.apiBaseUrl);

const failWithApiError = (what: string, e: any): never => {
    const body = e?.response?.data;
    // the API returns { message } for 400/404, or plain text from proxies
    const raw = typeof body === 'string' ? body : typeof body?.message === 'string' ? body.message : '';
    const detail = raw.length < 500 ? raw : '';
    if (out.httpStatus(e) === 404) {
        return out.fail(`${what}: not found${detail ? ` - ${detail}` : ''}`, 'not_found');
    }
    return out.fail(`${what}: ${out.errorMessage(e)}${detail ? ` - ${detail}` : ''}`, out.apiErrorCode(e));
};

const style = (): IStyle => createStyle(shouldUseColor(out.isJsonMode()));

// --- project ----------------------------------------------------------------------------------------

export interface IProjectRef {
    projectName?: string;
    projectId?: number;
    source?: 'flag' | 'env' | 'setup';
}

// the project recorded by the setup wizard: "- project id / name / type: 12 / Web Store / Playwright"
export const readSetupProject = (startDir: string): IProjectRef | undefined => {
    let dir = path.resolve(startDir);
    for (;;) {
        const file = path.join(dir, '.cloudbeat', 'setup.md');
        if (fs.existsSync(file)) {
            const line = /^-\s*project id \/ name \/ type:\s*(.+)$/im.exec(fs.readFileSync(file, 'utf8'));
            if (line) {
                const parts = line[1].split(' / ').map(p => p.trim());
                const id = /^\d+$/.test(parts[0]) ? parseInt(parts[0], 10) : undefined;
                const name = parts.length >= 3 ? parts.slice(1, -1).join(' / ') : parts[1];
                const projectName = name && !/^\.+$|^<.*>$/.test(name) ? name : undefined;
                if (projectName || id) {
                    return { projectName, projectId: projectName ? undefined : id, source: 'setup' };
                }
            }
            return undefined;
        }
        const parent = path.dirname(dir);
        if (parent === dir) {
            return undefined;
        }
        dir = parent;
    }
};

// --project, then CB_PROJECT, then the project recorded by the setup wizard in .cloudbeat/setup.md
export const resolveProject = (flag?: string, cwd = process.cwd()): IProjectRef | undefined => {
    const fromFlag = flag || process.env.CB_PROJECT;
    if (fromFlag) {
        const source = flag ? 'flag' : 'env';
        return /^\d+$/.test(fromFlag) ? { projectId: parseInt(fromFlag, 10), source } : { projectName: fromFlag, source };
    }
    return readSetupProject(cwd);
};

const PROJECT_REQUIRED = 'Specify the CloudBeat project with --project "<name>" (or set CB_PROJECT; the setup wizard records it in .cloudbeat/setup.md).';

const projectParams = (project: IProjectRef) => ({ projectName: project.projectName, projectId: project.projectId });

// a test is referenced by its numeric case id, or by its name within a project
const testParams = (test: string, projectFlag: string | undefined): { caseId?: number; caseName?: string; projectName?: string; projectId?: number } => {
    if (!test || !test.trim()) {
        return out.fail('Test name or case id must be specified.', 'invalid_args');
    }
    if (/^\d+$/.test(test.trim())) {
        return { caseId: parseInt(test.trim(), 10) };
    }
    const project = resolveProject(projectFlag);
    if (!project) {
        return out.fail(`"${test}" is a test name, so the project is needed. ${PROJECT_REQUIRED}`, 'invalid_args');
    }
    return { caseName: test, ...projectParams(project) };
};

// --- tests broken -----------------------------------------------------------------------------------

export interface ITestsBrokenOptions {
    project?: string;
    flaky?: boolean;
    environment?: boolean;
    all?: boolean;
}

const STATUS_ORDER: TestHealthStatus[] = ['broken', 'flaky', 'environment'];

export const broken = async (auth: IAuth, opts: ITestsBrokenOptions) => {
    const project = resolveProject(opts.project);
    if (!project) {
        return out.fail(PROJECT_REQUIRED, 'invalid_args');
    }
    const statuses = STATUS_ORDER.filter(s => s === 'broken' || opts.all || (s === 'flaky' && opts.flaky) || (s === 'environment' && opts.environment));
    try {
        const data = await client(auth).getJson(TESTS_PATH, { ...projectParams(project), status: statuses.join(',') });
        const all: ITestHealthItem[] = (Array.isArray(data) ? data : data?.items) || [];
        // grouped by status in the order above; the server order is kept within a group
        const items = all
            .filter(i => statuses.includes(i.status))
            .sort((a, b) => statuses.indexOf(a.status) - statuses.indexOf(b.status));
        const projectLabel = project.projectName || `#${project.projectId || ''}`;
        const st = style();
        const human = items.length === 0
            ? `No ${statuses.map(s => STATUS_LABELS[s].toLowerCase()).join(' or ')} tests in project "${projectLabel}".`
            : `${formatTestsTable(items, st)}\n${st.dim(formatTestsFooter(items, statuses))}`;
        return out.success({ project: projectParams(project), statuses, items, summary: data?.summary }, human);
    }
    catch (e: any) {
        return failWithApiError('Failed to get tests', e);
    }
};

// --- downloads --------------------------------------------------------------------------------------

const origin = (u: string) => {
    try {
        return new URL(u).origin;
    }
    catch {
        return '';
    }
};

/*
 * Downloads a file of the fix context. The API key is sent (as a header) only to the CloudBeat API itself:
 * redirects are followed manually, so the key never reaches another host such as a storage service.
 */
export const download = async (auth: IAuth, url: string, dest: string) => {
    const apiOrigin = origin(auth.apiBaseUrl);
    let current = new URL(url, auth.apiBaseUrl.endsWith('/') ? auth.apiBaseUrl : `${auth.apiBaseUrl}/`).toString();
    for (let i = 0; i <= MAX_REDIRECTS; i++) {
        const response = await axios.get(current, {
            responseType: 'arraybuffer',
            headers: origin(current) === apiOrigin ? { 'X-Api-Key': auth.apiKey } : {},
            maxRedirects: 0,
            timeout: DOWNLOAD_TIMEOUT,
            validateStatus: () => true,
        });
        if (response.status >= 300 && response.status < 400 && response.headers.location) {
            current = new URL(String(response.headers.location), current).toString();
            continue;
        }
        if (response.status !== 200) {
            throw new Error(`HTTP ${response.status}`);
        }
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, Buffer.from(response.data));
        return;
    }
    throw new Error('too many redirects');
};

// --- tests fix --------------------------------------------------------------------------------------

export const AGENTS = ['claude', 'codex', 'gemini', 'copilot'];

export interface ITestsFixOptions {
    project?: string;
    out?: string;
    agent?: string;
}

const IMAGE_EXT = /\.(png|jpe?g|webp|gif)$/i;

const imageName = (base: string, url: string) => {
    const ext = IMAGE_EXT.exec(url.split(/[?#]/)[0]);
    return `${base}${ext ? ext[0].toLowerCase() : '.png'}`;
};

const safeFileName = (name: string, fallback: string) => {
    // path separators, characters Windows does not allow, and control characters
    const cleaned = Array.from(name || '').map(c => (/[\\/:*?"<>|]/.test(c) || c.charCodeAt(0) < 32 ? '_' : c)).join('')
        .replace(/_+/g, '_').replace(/^\.+/, '').trim();
    return cleaned.substring(0, 120) || fallback;
};

const toDisplayPath = (p: string) => {
    const rel = path.relative(process.cwd(), p) || '.';
    return (rel.startsWith('..') ? p : rel).split(path.sep).join('/');
};

// a bundle written earlier is replaced; any other existing folder is left alone
const prepareBundleDir = (outDir: string, bundleDir: string) => {
    if (!fs.existsSync(outDir)) {
        fs.mkdirSync(outDir, { recursive: true });
        // fix bundles contain logs and screenshots of test runs: keep them out of Git
        fs.writeFileSync(path.join(outDir, '.gitignore'), '# CloudBeat fix bundles (cloudbeat-cli tests fix)\n*\n');
    }
    if (fs.existsSync(bundleDir)) {
        const isBundle = fs.existsSync(path.join(bundleDir, 'PROMPT.md')) && fs.existsSync(path.join(bundleDir, 'failure.json'));
        if (!isBundle) {
            throw new Error(`${bundleDir} already exists and is not a CloudBeat fix bundle - use --out to choose another folder.`);
        }
        fs.rmSync(bundleDir, { recursive: true, force: true });
    }
    fs.mkdirSync(bundleDir, { recursive: true });
};

export interface IBundleResult {
    dir: string;
    files: IBundleFile[];
    warnings: string[];
}

// writes <outDir>/<test slug>/: raw data, downloads, context.md and PROMPT.md. Failed downloads become warnings.
export const writeFixBundle = async (auth: IAuth, ctx: IFixContext, outDir: string): Promise<IBundleResult> => {
    const dir = path.resolve(outDir, slugify(ctx.item.caseName, `case-${ctx.item.caseId}`));
    prepareBundleDir(path.resolve(outDir), dir);
    const files: IBundleFile[] = [];
    const warnings: string[] = [];
    const write = (rel: string, content: string, description: string) => {
        fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
        fs.writeFileSync(path.join(dir, rel), content);
        files.push({ path: rel, description });
    };
    const fetch = async (url: string, rel: string, description: string) => {
        try {
            await download(auth, url, path.join(dir, rel));
            files.push({ path: rel, description });
        }
        catch (e: any) {
            warnings.push(`Could not download ${rel}: ${out.errorMessage(e)}`);
        }
    };

    write('failure.json', `${JSON.stringify(ctx, undefined, 2)}\n`, 'raw failure context from CloudBeat: error, location, steps, attachments');
    write('history.json', `${JSON.stringify(ctx.history || [], undefined, 2)}\n`, 'recent runs with error signatures');
    if (ctx.logs?.length) {
        write(path.join('logs', 'console.txt'), `${ctx.logs.map(logLine).join('\n')}\n`, 'console output of the failing run');
    }

    if (ctx.screenshots?.error) {
        await fetch(ctx.screenshots.error, `screenshots/${imageName('error', ctx.screenshots.error)}`, 'the page when the test failed');
    }
    if (ctx.screenshots?.baseline) {
        await fetch(ctx.screenshots.baseline, `screenshots/${imageName('baseline', ctx.screenshots.baseline)}`, 'the same point in the last passing run');
    }

    const used = new Set<string>();
    const unique = (rel: string) => {
        let candidate = rel;
        for (let i = 2; used.has(candidate); i++) {
            const ext = path.extname(rel);
            candidate = `${rel.substring(0, rel.length - ext.length)}-${i}${ext}`;
        }
        used.add(candidate);
        return candidate;
    };
    const screenshotUrls = [ctx.screenshots?.error, ctx.screenshots?.baseline].filter(Boolean);
    for (const a of ctx.attachments || []) {
        if (!a.url || screenshotUrls.includes(a.url)) {
            continue;
        }
        const subtype = (a.subtype || '').toLowerCase();
        const name = a.name || '';
        if (subtype === 'playwrighttrace') {
            await fetch(a.url, unique('trace.zip'), 'Playwright trace of the failing run');
        }
        else if (subtype === 'har' || /\.har$/i.test(name)) {
            await fetch(a.url, unique('logs/network.har'), 'network traffic of the failing run');
        }
        else {
            await fetch(a.url, unique(`attachments/${safeFileName(name, 'attachment')}`), `attachment${a.type ? ` (${a.type})` : ''}`);
        }
    }

    // forward slashes in the documents, whatever the platform
    files.forEach(f => f.path = f.path.split(path.sep).join('/'));
    const display = toDisplayPath(dir);
    const all = [
        { path: 'context.md', description: 'summary, steps, stack trace, classification reason, history' },
        ...files,
        { path: 'PROMPT.md', description: 'ready-made instructions for your AI agent' },
    ];
    fs.writeFileSync(path.join(dir, 'context.md'), buildContextMarkdown(ctx, all));
    fs.writeFileSync(path.join(dir, 'PROMPT.md'), buildPromptMarkdown(ctx, { dir: display, files: all }));
    return { dir, files: all, warnings };
};

export const formatFixSummary = (ctx: IFixContext, bundle: IBundleResult, st: IStyle, now = new Date()) => {
    const { item, failure, baseline, environment } = ctx;
    const label = (s: string) => s.padEnd(15);
    const check = st.ok('✔');
    const lines: string[] = [];
    const where = [environment?.browser, environment?.os].filter(Boolean).join(' · ');
    lines.push(`${check} ${label('Last failure')}${[failure?.resultId ? `result #${failure.resultId}` : '', where, formatDayTime(failure?.date, now)].filter(Boolean).join(' · ')}`);
    lines.push(baseline
        ? `${check} ${label('Baseline')}${[baseline.resultId ? `result #${baseline.resultId}` : '', '(last pass)'].filter(Boolean).join(' ')} · ${formatDayTime(baseline.date, now)}`
        : `${st.dim('–')} ${label('Baseline')}${st.dim('no passing run on record')}`);
    const conf = formatConfidence(item);
    lines.push(`${check} ${label('Classification')}${[st.status(item.status, formatStatus(item.status)), conf !== '—' ? conf : '', item.reason ? `“${item.reason}”` : ''].filter(Boolean).join(' · ')}`);
    lines.push(`${check} ${label('History')}${summarizeHistory(ctx, now).text}`);
    bundle.warnings.forEach(w => lines.push(`${st.warn('⚠')} ${w}`));
    lines.push('', st.bold(`Wrote ${toDisplayPath(bundle.dir)}/`));
    const width = Math.max(...bundle.files.map(f => f.path.length)) + 2;
    bundle.files.forEach(f => lines.push(`  ${f.path.padEnd(width)}${st.dim(f.description)}`));
    return lines.join('\n');
};

const agentPrompt = (ctx: IFixContext, displayDir: string) =>
    `Read ${displayDir}/PROMPT.md and follow its instructions to fix the failing CloudBeat test "${ctx.item.caseName}". The failure details are in ${displayDir}/context.md.`;

export const findExecutable = (name: string, env = process.env): string | undefined => {
    const exts = process.platform === 'win32' ? (env.PATHEXT || '.EXE;.CMD;.BAT').split(';') : [''];
    for (const dir of (env.PATH || '').split(path.delimiter).filter(Boolean)) {
        for (const ext of exts) {
            const candidate = path.join(dir, name + ext);
            try {
                if (fs.statSync(candidate).isFile()) {
                    fs.accessSync(candidate, fs.constants.X_OK);
                    return candidate;
                }
            }
            catch {
                // not here
            }
        }
    }
    return undefined;
};

const AGENT_COMMANDS: { [agent: string]: { bin: string; name: string; install: string; args: (prompt: string) => string[] } } = {
    claude: { bin: 'claude', name: 'Claude Code', install: 'npm install -g @anthropic-ai/claude-code', args: p => [p] },
    codex: { bin: 'codex', name: 'Codex CLI', install: 'npm install -g @openai/codex', args: p => [p] },
    gemini: { bin: 'gemini', name: 'Gemini CLI', install: 'npm install -g @google/gemini-cli', args: p => ['-i', p] },
};

// starts the local agent CLI interactively in this terminal; the CLI exits with the agent's exit code
const launchAgent = (agent: string, prompt: string, displayDir: string) => {
    if (agent === 'copilot') {
        console.log([
            '',
            'GitHub Copilot runs in your IDE: open Copilot Chat in Agent mode and send:',
            `  Follow the instructions in #file:${displayDir}/PROMPT.md`,
        ].join('\n'));
        process.exit(0);
    }
    const cmd = AGENT_COMMANDS[agent];
    const bin = findExecutable(cmd.bin);
    if (!bin) {
        return out.fail(`${cmd.name} ("${cmd.bin}") was not found on PATH. Install it (${cmd.install}), or give ${displayDir}/PROMPT.md to your AI agent.`, 'agent_not_found');
    }
    console.log(`\nStarting ${cmd.name}…\n`);
    const isWin = process.platform === 'win32';
    const args = cmd.args(prompt).map(a => (isWin ? `"${a.replace(/"/g, '\\"')}"` : a));
    const child = spawn(bin, args, { stdio: 'inherit', shell: isWin });
    child.on('error', e => out.fail(`Failed to start ${cmd.name}: ${e.message}`, 'agent_failed'));
    child.on('exit', code => process.exit(code ?? 0));
};

export const fix = async (auth: IAuth, test: string, opts: ITestsFixOptions) => {
    const agent = opts.agent?.toLowerCase();
    if (agent && !AGENTS.includes(agent)) {
        return out.fail(`Unsupported agent: ${opts.agent || ''}. Supported: ${AGENTS.join(', ')}`, 'invalid_args');
    }
    if (agent && out.isJsonMode()) {
        return out.fail('--agent starts an interactive AI agent and cannot be combined with --json.', 'invalid_args');
    }
    const params = testParams(test, opts.project);

    let ctx: IFixContext;
    try {
        ctx = await client(auth).getJson(`${TESTS_PATH}/fix-context`, params);
    }
    catch (e: any) {
        return failWithApiError(`Failed to get the failure context of "${test}"`, e);
    }
    if (!ctx || !ctx.item) {
        return out.fail(`CloudBeat returned no failure context for "${test}".`, 'error');
    }

    let bundle: IBundleResult;
    try {
        bundle = await writeFixBundle(auth, ctx, opts.out || DEFAULT_FIX_DIR);
    }
    catch (e: any) {
        return out.fail(`Failed to write the fix bundle: ${e.message || String(e)}`, 'error');
    }
    const displayDir = toDisplayPath(bundle.dir);
    const data = {
        item: ctx.item,
        dir: bundle.dir,
        files: bundle.files.map(f => f.path),
        warnings: bundle.warnings,
        prompt: path.join(bundle.dir, 'PROMPT.md'),
        context: path.join(bundle.dir, 'context.md'),
    };
    const st = style();
    const summary = formatFixSummary(ctx, bundle, st);
    if (!agent) {
        return out.success(data, `${summary}\n\n${st.dim(`Next: give ${displayDir}/PROMPT.md to your AI agent, or rerun with --agent ${AGENTS.join('|')}`)}`);
    }
    console.log(summary);
    return launchAgent(agent, agentPrompt(ctx, displayDir), displayDir);
};

// --- quarantine, unquarantine, ignore, stop-ignoring ------------------------------------------------

export const ACTIONS: TestAction[] = ['quarantine', 'unquarantine', 'ignore', 'stop-ignoring'];

export const buildActionRequest = (action: TestAction, test: string, opts: { project?: string; note?: string }) => {
    const params = testParams(test, opts.project);
    return { ...params, action, note: opts.note || undefined };
};

export const runAction = async (auth: IAuth, testAction: TestAction, test: string, opts: { project?: string; note?: string }) => {
    const body = buildActionRequest(testAction, test, opts);
    try {
        const item: ITestHealthItem = await client(auth).postJson(`${TESTS_PATH}/action`, body);
        const st = style();
        return out.success({ action: testAction, item }, item ? `${st.ok('✔')} ${formatActionResult(testAction, item)}` : `${st.ok('✔')} Done.`);
    }
    catch (e: any) {
        return failWithApiError(`Failed to ${testAction} "${test}"`, e);
    }
};
