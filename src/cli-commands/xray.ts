import fs from 'fs';
import path from 'path';
import { ResultApi } from '@cloudbeat/client/v1';
import { IAuth } from '../lib/config';
import * as out from '../lib/output';
import { IProjectRef, PROJECT_REQUIRED, projectParams, resolveProject } from '../lib/projectRef';

/*
 * Xray test cases through CloudBeat: the CloudBeat server reads Xray with the account's Xray integration, so only
 * CloudBeat has to be reachable and no Xray credentials are needed on this machine.
 * Every call names a CloudBeat project; the user needs access to it, and the Jira project of the key must be mapped
 * to it by an account admin (Xray integration screen).
 */

const STATUS_PATH = 'xray/api/status';
const ISSUES_PATH = 'xray/api/issues';
const USER_PATH = 'xray/api/user';
const TESTS_PATH = 'xray/api/tests';
const NEEDS_NEWER_SERVER = 'this command needs a CloudBeat version with Xray test import';

// what to tell the user for each error code of the server (features/xray-import/SPEC.md §3)
const HINTS: { [code: string]: string } = {
    xray_not_configured: 'An account admin can set up the Xray integration in CloudBeat under Settings › Integrations › Xray.',
    xray_project_not_mapped: 'An account admin can map Jira projects to this CloudBeat project on the Xray integration screen.',
    xray_project_not_allowed: 'Use a CloudBeat project mapped to that Jira project (--project), or ask an account admin to add it.',
    xray_project_not_readable: 'CloudBeat\'s Xray integration user cannot see that Jira project; ask your Jira admin to grant it access.',
    xray_auth_failed: 'An account admin should check the Xray credentials in CloudBeat (Settings › Integrations › Xray).',
    xray_unreachable: 'The CloudBeat server could not reach Xray; an admin can check the Xray base URL and the network between them.',
};

// gives access to the API client's HTTP instance, which carries the API key (as a header) and the base URL
class XrayClient extends ResultApi {
    async get(urlPath: string, params: Record<string, string | number | boolean | undefined> = {}): Promise<any> {
        return unwrap(await this.instance.get(withQuery(urlPath, params)));
    }

    async post(urlPath: string, body: object, params: Record<string, string | number | boolean | undefined> = {}): Promise<any> {
        // creating is never retried by the client: a timeout may still have created the test
        return unwrap(await this.instance.post(withQuery(urlPath, params), body, { timeout: 120 * 1000 }));
    }

    async put(urlPath: string, body: object): Promise<any> {
        return unwrap(await this.instance.put(urlPath, body));
    }

    async delete(urlPath: string): Promise<any> {
        return unwrap(await this.instance.delete(urlPath));
    }

    async download(urlPath: string): Promise<Buffer> {
        // the client's response interceptor returns the body itself
        const data: unknown = await this.instance.get(urlPath, { responseType: 'arraybuffer', timeout: 120 * 1000 });
        return Buffer.from(data as ArrayBuffer);
    }
}

// the Admin API wraps JSON answers: { statusCode, data } on success, { statusCode, errorMessage } on failure
export const unwrap = (body: any) =>
    body && typeof body === 'object' && !Array.isArray(body) && 'statusCode' in body && 'data' in body ? body.data : body;

const withQuery = (urlPath: string, params: Record<string, string | number | boolean | undefined>) => {
    const query = Object.entries(params)
        .filter(([, value]) => value !== undefined && value !== '' && value !== false)
        .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
        .join('&');
    return query ? `${urlPath}?${query}` : urlPath;
};

const client = (auth: IAuth) => new XrayClient(auth.apiKey, auth.apiBaseUrl);

// the server answers { error: <code>, message }; proxies and older servers answer plain text
/** The text of a binary response body (axios returns a Buffer in Node, an ArrayBuffer for responseType arraybuffer). */
const bodyText = (body: ArrayBuffer | Buffer): string => (Buffer.isBuffer(body) ? body : Buffer.from(new Uint8Array(body))).toString('utf8');

export const failWithApiError = (what: string, e: any): never => {
    const body = e?.response?.data;
    const raw = typeof body === 'string' ? tryParse(body) : body instanceof ArrayBuffer || Buffer.isBuffer(body) ? tryParse(bodyText(body)) : body;
    const parsed = raw && typeof raw.errorMessage === 'object' && raw.errorMessage ? raw.errorMessage : raw;
    const code: string | undefined = typeof parsed?.error === 'string' ? parsed.error : undefined;
    const message: string = typeof parsed?.message === 'string' ? parsed.message
        : typeof raw?.errorMessage === 'string' ? raw.errorMessage
            : typeof body === 'string' && body.length < 500 ? body : '';
    if (code) {
        const hint = HINTS[code];
        return out.fail(`${what}: ${message}${hint ? `\n${hint}` : ''}`, code, hint ? { hint } : {});
    }
    if (out.httpStatus(e) === 404) {
        return out.fail(`${what}: not found (${NEEDS_NEWER_SERVER})`, 'not_supported');
    }
    return out.fail(`${what}: ${out.errorMessage(e)}${message ? ` - ${message}` : ''}`, out.apiErrorCode(e));
};

const tryParse = (text: string) => {
    try {
        return JSON.parse(text);
    }
    catch {
        return undefined;
    }
};

const requireProject = (flag?: string): IProjectRef => resolveProject(flag) || out.fail(PROJECT_REQUIRED, 'invalid_args');

// --- xray whoami ------------------------------------------------------------------------------------

export interface IXrayCheck { name: string; ok: boolean; code?: string; detail?: string }

export const formatStatus = (status: any) => {
    const lines: string[] = [];
    lines.push(`CloudBeat project: ${status.project?.name} (#${status.project?.id})`);
    if (status.flavour) {
        lines.push(`Xray: ${status.flavour === 'cloud' ? 'Cloud' : 'Server/Data Center'}${status.jiraHost ? `, Jira ${status.jiraHost}` : ''}`);
    }
    if (status.projectKeys?.length) {
        lines.push(`Readable Jira projects: ${status.projectKeys.join(', ')}`);
    }
    lines.push('');
    for (const check of (status.checks || []) as IXrayCheck[]) {
        lines.push(`${check.ok ? '✔' : '✖'} ${check.name}${check.detail ? `: ${check.detail}` : ''}`);
    }
    const user = status.user;
    lines.push('', user
        ? `Your Jira user: ${user.jiraUser}${user.displayName ? ` (${user.displayName})` : ''} - ${user.status}`
        : 'Your Jira user: not set (cloudbeat-cli xray user set <jira user>)');
    return lines.join('\n');
};

export const whoami = async (auth: IAuth, opts: { project?: string }) => {
    const project = requireProject(opts.project);
    let status: any;
    try {
        status = await client(auth).get(STATUS_PATH, projectParams(project));
    }
    catch (e) {
        return failWithApiError('Failed to check the Xray connection', e);
    }
    const failed = ((status?.checks || []) as IXrayCheck[]).find(c => !c.ok);
    if (failed) {
        const hint = failed.code ? HINTS[failed.code] : undefined;
        return out.fail(`${formatStatus(status)}${hint ? `\n\n${hint}` : ''}`, failed.code || 'error', { status, ...(hint ? { hint } : {}) });
    }
    const { ok: _ok, ...data } = status;
    return out.success(data, formatStatus(status));
};

// --- xray test --------------------------------------------------------------------------------------

export interface IXrayTestOptions {
    project?: string;
    attachmentsDir?: string;
    raw?: boolean;
}

export const DEFAULT_ATTACHMENTS_DIR = 'test-results/xray';

// a file name that is safe on every OS and unique within the test: "<step>-<name>"
export const attachmentFileName = (stepIndex: number, fileName: string | undefined, id: string) => {
    const base = Array.from(fileName || id || 'attachment')
        .map(c => (c.charCodeAt(0) < 32 ? '_' : c))
        .join('')
        .replace(/[/\\?%*:|"<>]/g, '_')
        .replace(/^\.+/, '_')
        .substring(0, 120);
    return `${stepIndex}-${base}`;
};

// continuation lines line up under the first line's text: "   Data: a\n         b"
const hang = (prefix: string, text: string) => prefix + String(text).split('\n').join(`\n${' '.repeat(prefix.length)}`);

export const formatTest = (issue: any) => {
    const lines: string[] = [];
    const xrayTest = issue.test || {};
    lines.push(`${issue.key}: ${issue.summary || ''}`);
    lines.push(`Type: ${xrayTest.testTypeName || xrayTest.testType || '?'}${issue.status ? ` · Status: ${issue.status}` : ''}${issue.labels?.length ? ` · Labels: ${issue.labels.join(', ')}` : ''}`);
    if (issue.url) {
        lines.push(issue.url);
    }
    if (issue.description) {
        lines.push('', issue.description);
    }
    for (const pre of xrayTest.preconditions || []) {
        lines.push('', `Precondition ${pre.key}${pre.summary ? `: ${pre.summary}` : ''}`);
        if (pre.definition) {
            lines.push(pre.definition.split('\n').map((l: string) => `  ${l}`).join('\n'));
        }
    }
    if (xrayTest.steps?.length) {
        lines.push('');
        for (const step of xrayTest.steps) {
            lines.push(hang(`${step.index}. `, `${step.action || ''}${step.calledFrom ? `   [from ${step.calledFrom}]` : ''}`));
            if (step.data) {
                lines.push(hang('   Data: ', step.data));
            }
            if (step.expected) {
                lines.push(hang('   Expected: ', step.expected));
            }
            for (const a of step.attachments || []) {
                lines.push(`   Attachment: ${a.path || `${a.fileName} (not downloaded)`}`);
            }
        }
    }
    if (xrayTest.gherkin) {
        lines.push('', xrayTest.gherkin);
    }
    if (xrayTest.unstructured) {
        lines.push('', `Definition: ${xrayTest.unstructured}`);
    }
    if (xrayTest.parameters?.length) {
        lines.push('', 'Parameters:');
        for (const p of xrayTest.parameters) {
            lines.push(`  ${p.name}: ${p.values?.length ? p.values.join(' | ') : '(no values)'}`);
        }
    }
    for (const w of issue.warnings || []) {
        lines.push(`Warning: ${w}`);
    }
    return lines.join('\n');
};

export const test = async (auth: IAuth, key: string, opts: IXrayTestOptions) => {
    if (!key || !key.trim()) {
        return out.fail('Give the Xray test key, e.g. cloudbeat-cli xray test SHOP-123', 'invalid_args');
    }
    const project = requireProject(opts.project);
    const api = client(auth);
    let issue: any;
    try {
        issue = await api.get(`${ISSUES_PATH}/${encodeURIComponent(key.trim())}`, { ...projectParams(project), raw: opts.raw });
    }
    catch (e) {
        return failWithApiError(`Failed to get ${key} from Xray`, e);
    }
    if (issue?.kind !== 'test') {
        return out.fail(`${issue?.key || key} is not an Xray test (it is a ${issue?.issueType || issue?.kind || 'different issue type'}).`, 'not_a_test',
            { key: issue?.key, kind: issue?.kind, issueType: issue?.issueType });
    }

    // attachments are downloaded through CloudBeat; each one's url is replaced with its local path
    const dir = opts.attachmentsDir || path.join(DEFAULT_ATTACHMENTS_DIR, issue.key);
    const warnings: string[] = issue.warnings || (issue.warnings = []);
    for (const step of issue.test?.steps || []) {
        for (const attachment of step.attachments || []) {
            const url = attachment.url;
            delete attachment.url;
            attachment.path = null;
            if (!url) {
                continue;
            }
            try {
                const content = await api.download(url);
                fs.mkdirSync(dir, { recursive: true });
                const file = path.join(dir, attachmentFileName(step.index, attachment.fileName, attachment.id));
                fs.writeFileSync(file, content);
                attachment.path = path.relative(process.cwd(), path.resolve(file)) || file;
            }
            catch (e: any) {
                const body = e?.response?.data;
                const parsed = body && (Buffer.isBuffer(body) || body instanceof ArrayBuffer) ? tryParse(bodyText(body)) : undefined;
                const reason = parsed?.errorMessage?.message || parsed?.message || out.errorMessage(e);
                warnings.push(`Step ${step.index}: attachment "${attachment.fileName}" was not downloaded: ${reason}`);
            }
        }
    }
    return out.success(issue, formatTest(issue));
};

// --- xray test list ---------------------------------------------------------------------------------

export const formatTestList = (data: any) => {
    const tests: any[] = data?.tests || [];
    const lines = [tests.length
        ? `${data.requirement} is covered by ${tests.length} Xray test${tests.length === 1 ? '' : 's'}:`
        : `${data?.requirement} has no Xray tests linked to it.`];
    for (const t of tests) {
        lines.push(`  ${t.key}  ${t.summary || ''}${t.status ? `  [${t.status}]` : ''}${t.labels?.length ? `  (${t.labels.join(', ')})` : ''}`);
    }
    for (const w of data?.warnings || []) {
        lines.push(`Warning: ${w}`);
    }
    return lines.join('\n');
};

export const listTests = async (auth: IAuth, opts: { requirement?: string; project?: string }) => {
    if (!opts.requirement || !opts.requirement.trim()) {
        return out.fail('Give the story or requirement: cloudbeat-cli xray test list --requirement SHOP-87', 'invalid_args');
    }
    const project = requireProject(opts.project);
    try {
        const data = await client(auth).get(TESTS_PATH, { ...projectParams(project), requirement: opts.requirement.trim() });
        return out.success(data, formatTestList(data));
    }
    catch (e) {
        return failWithApiError(`Failed to list the Xray tests of ${opts.requirement}`, e);
    }
};

// --- xray test create -------------------------------------------------------------------------------

export interface IXrayCreateOptions {
    file?: string;
    summary?: string;
    requirement?: string;
    jiraProject?: string;
    label?: string;
    project?: string;
    dryRun?: boolean;
}

export interface IXrayNewStep { action: string; data?: string; expected?: string }
export interface IXrayNewTest {
    summary?: string;
    description?: string;
    labels?: string[];
    requirement?: string;
    jiraProject?: string;
    steps?: IXrayNewStep[];
}

const readInput = (file: string): string => (file === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(file, 'utf8'));

/** The test to create from the file and the flags; the flags win. Throws with what to fix. */
export const newTestFrom = (fileContent: string | undefined, opts: IXrayCreateOptions): IXrayNewTest => {
    let newTest: IXrayNewTest = {};
    if (fileContent !== undefined) {
        const parsed = tryParse(fileContent);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error('The file must hold one JSON object: { summary, description, steps: [ { action, data, expected } ], labels, requirement, jiraProject }');
        }
        newTest = parsed;
    }
    if (opts.summary) {
        newTest.summary = opts.summary;
    }
    if (opts.requirement) {
        newTest.requirement = opts.requirement;
    }
    if (opts.jiraProject) {
        newTest.jiraProject = opts.jiraProject;
    }
    if (opts.label) {
        newTest.labels = [...(newTest.labels || []), ...opts.label.split(',').map(l => l.trim()).filter(Boolean)];
    }
    if (!newTest.summary || !String(newTest.summary).trim()) {
        throw new Error('The test needs a summary (--summary or "summary" in the file).');
    }
    if (newTest.steps !== undefined && !Array.isArray(newTest.steps)) {
        throw new Error('"steps" must be a list: [ { "action": "...", "data": "...", "expected": "..." } ]');
    }
    (newTest.steps || []).forEach((step, i) => {
        if (!step || typeof step.action !== 'string' || !step.action.trim()) {
            throw new Error(`Step ${i + 1} has no "action".`);
        }
    });
    return newTest;
};

export const formatNewTest = (newTest: IXrayNewTest) => {
    const lines = [`Summary: ${newTest.summary ?? ''}`];
    if (newTest.jiraProject) {
        lines.push(`Jira project: ${newTest.jiraProject}`);
    }
    if (newTest.requirement) {
        lines.push(`Tests: ${newTest.requirement}`);
    }
    if (newTest.labels?.length) {
        lines.push(`Labels: ${newTest.labels.join(', ')}`);
    }
    if (newTest.description) {
        lines.push('', newTest.description);
    }
    if (newTest.steps?.length) {
        lines.push('');
        newTest.steps.forEach((step, i) => {
            lines.push(hang(`${i + 1}. `, step.action));
            if (step.data) {
                lines.push(hang('   Data: ', step.data));
            }
            if (step.expected) {
                lines.push(hang('   Expected: ', step.expected));
            }
        });
    }
    return lines.join('\n');
};

export const formatCreated = (created: any) => {
    const lines = [`Created ${created.key} in ${created.jiraProject}: ${created.steps} step${created.steps === 1 ? '' : 's'}${created.requirement ? `, tests ${created.requirement}` : ''}`];
    if (created.url) {
        lines.push(created.url);
    }
    for (const w of created.warnings || []) {
        lines.push(`Warning: ${w}`);
    }
    return lines.join('\n');
};

export const createTest = async (auth: IAuth, opts: IXrayCreateOptions) => {
    let newTest: IXrayNewTest;
    try {
        newTest = newTestFrom(opts.file ? readInput(opts.file) : undefined, opts);
    }
    catch (e: any) {
        return out.fail(e?.code === 'ENOENT' ? `File not found: ${opts.file ?? ''}` : e.message, 'invalid_args');
    }
    if (opts.dryRun) {
        return out.success({ dryRun: true, test: newTest }, `Would create this manual Xray test (dry run, nothing created):\n\n${formatNewTest(newTest)}`);
    }
    const project = requireProject(opts.project);
    let created: any;
    try {
        created = await client(auth).post(TESTS_PATH, newTest, projectParams(project));
    }
    catch (e: any) {
        // no answer: the server may still have created it, so it must not be sent again blindly
        if (!e?.response) {
            return out.fail(`Failed to create the Xray test: ${out.errorMessage(e)}. CloudBeat may still have created it: check Jira for "${newTest.summary ?? ''}" before trying again.`,
                out.apiErrorCode(e));
        }
        return failWithApiError('Failed to create the Xray test', e);
    }
    return out.success(created, formatCreated(created));
};

// --- xray user --------------------------------------------------------------------------------------

const formatUser = (user: any) => user
    ? `Your Jira user: ${user.jiraUser}${user.displayName ? ` (${user.displayName})` : ''} - ${user.status}${user.note ? `\n${user.note}` : ''}`
    : 'Your Jira user is not set. Set it with: cloudbeat-cli xray user set <jira user>';

export const userSet = async (auth: IAuth, jiraUser: string) => {
    if (!jiraUser || !jiraUser.trim()) {
        return out.fail('Give your Jira user name (or email on Jira Cloud): cloudbeat-cli xray user set <jira user>', 'invalid_args');
    }
    try {
        const data = await client(auth).put(USER_PATH, { jiraUser: jiraUser.trim() });
        return out.success({ user: data?.user ?? null }, formatUser(data?.user));
    }
    catch (e) {
        return failWithApiError('Failed to set your Jira user', e);
    }
};

export const userShow = async (auth: IAuth) => {
    try {
        const data = await client(auth).get(USER_PATH);
        return out.success({ user: data?.user ?? null }, formatUser(data?.user));
    }
    catch (e) {
        return failWithApiError('Failed to get your Jira user', e);
    }
};

export const userClear = async (auth: IAuth) => {
    try {
        await client(auth).delete(USER_PATH);
        return out.success({ user: null }, 'Your Jira user was cleared.');
    }
    catch (e) {
        return failWithApiError('Failed to clear your Jira user', e);
    }
};
