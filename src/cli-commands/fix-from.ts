import fs from 'fs';
import path from 'path';
import { compareCode, describeCodeCheck } from '../lib/codeCheck';
import {
    findFailure, IExportFailure, IExportFile, IExportRun, IExportSource, isExtractedExport, listExports, openExport, readCodeManifest, readRun,
    testFiles,
} from '../lib/failuresExport';
import { headCommit } from '../lib/git';
import { listProjectFiles, localLocations } from '../lib/localPaths';
import * as out from '../lib/output';
import {
    buildContextMarkdown, buildPromptMarkdown, createStyle, formatDayTime, formatStatus, IBundleFile, IFixContext, IOfflineInfo, IStyle,
    quoteArg, shouldUseColor, slugify, summarizeHistory,
} from '../lib/testHealth';
import { AGENTS, DEFAULT_FIX_DIR, launchAgent, prepareBundleDir, toDisplayPath } from './tests';

/*
 * "tests fix --from <path>": the fix bundle of a test from a failure export CloudBeat wrote to a folder
 * ("*.cb-failures.zip"), for a machine that cannot reach CloudBeat (e.g. CloudBeat in a closed network, the
 * project developed in another one, a shared folder between them). No API key and no connection needed.
 *   - the export folder: lists the exports, newest first; with <test>, uses the newest export that has it failed;
 *   - an export (zip, or a folder it was extracted into): lists its failed tests; with <test>, or when only one
 *     test failed, writes the bundle (failure.json, screenshots, trace, logs, context.md, PROMPT.md).
 */

export interface IFixFromOptions {
    from: string;
    project?: string;
    out?: string;
    agent?: string;
}

const MAX_LISTED = 20;
// exports searched for <test> in an export folder, newest first
const MAX_SEARCHED = 100;

const style = (): IStyle => createStyle(shouldUseColor(out.isJsonMode()));

const folderOf = (f: IExportFailure) => f.folder.split('/').pop() || f.folder;

const firstLine = (s?: string | null) => (s || '').split('\n')[0].trim();

export const fixFrom = async (test: string | undefined, opts: IFixFromOptions) => {
    const agent = opts.agent?.toLowerCase();
    if (agent && !AGENTS.includes(agent)) {
        return out.fail(`Unsupported agent: ${opts.agent || ''}. Supported: ${AGENTS.join(', ')}`, 'invalid_args');
    }
    if (agent && out.isJsonMode()) {
        return out.fail('--agent starts an interactive AI agent and cannot be combined with --json.', 'invalid_args');
    }
    const from = path.resolve(opts.from);
    let isDir: boolean;
    try {
        isDir = fs.statSync(from).isDirectory();
    }
    catch (e: any) {
        return out.fail(`${opts.from} does not exist or cannot be read: ${e.code || e.message}`, 'not_found');
    }

    let source: IExportSource | undefined;
    try {
        if (isDir && !isExtractedExport(from)) {
            source = test ? findInFolder(from, test, opts.project) : undefined;
            if (!source) {
                return listFolder(from, opts.project);
            }
        }
        else {
            source = openExport(from);
        }
        return await fromExport(source, test, opts, agent);
    }
    catch (e: any) {
        return out.fail(e.message || String(e), e.code === 'ENOENT' ? 'not_found' : 'error');
    }
    finally {
        source?.close();
    }
};

// --- the export folder ------------------------------------------------------------------------------

// the names in a file name are made safe for file systems ("Brewline-Shop-(Playwright)"): take the real ones from run.json
const withRunNames = (e: IExportFile): IExportFile => {
    let source: IExportSource | undefined;
    try {
        source = openExport(e.file);
        const run = readRun(source);
        return { ...e, project: run.project?.name || e.project, run: run.suite?.name || run.case?.name || e.run, failedTests: run.failures.length };
    }
    catch (err) {
        return e;
    }
    finally {
        source?.close();
    }
};

const listFolder = (dir: string, project?: string) => {
    let exports: IExportFile[];
    try {
        exports = listExports(dir, project);
    }
    catch (e: any) {
        return out.fail(`Cannot read ${dir}: ${e.code || e.message}`, 'error');
    }
    const st = style();
    const display = toDisplayPath(dir);
    if (!exports.length) {
        return out.success({ folder: dir, exports }, `No CloudBeat failure exports (*.cb-failures.zip) in ${display}${project ? ` for project "${project}"` : ''}.`);
    }
    exports = [...exports.slice(0, MAX_LISTED).map(withRunNames), ...exports.slice(MAX_LISTED)];
    const shown = exports.slice(0, MAX_LISTED);
    const lines = [st.bold(`Failure exports in ${display}, newest first${exports.length > shown.length ? ` (${shown.length} of ${exports.length})` : ''}:`)];
    const projectWidth = Math.min(30, Math.max(...shown.map(e => (e.project || '').length)));
    const testWidth = Math.min(40, Math.max(...shown.map(e => (e.run || '').length)));
    shown.forEach(e => lines.push(e.time
        ? `  ${formatDayTime(e.time).padEnd(17)} ${(e.project || '').padEnd(projectWidth)}  ${(e.run || '').padEnd(testWidth)}  ${st.dim(`#${e.resultId ?? ''}${e.failedTests !== undefined ? ` · ${e.failedTests} failed` : ''}`)}`
        : `  ${e.name}`));
    lines.push('', st.dim(`Next: cloudbeat-cli tests fix --from ${quoteArg(exports[0].file)} lists the failed tests of the newest export.`));
    return out.success({ folder: dir, exports }, lines.join('\n'));
};

// the newest export of the folder in which <test> failed
const findInFolder = (dir: string, test: string, project?: string): IExportSource => {
    const exports = listExports(dir, project).slice(0, MAX_SEARCHED);
    for (const e of exports) {
        let source: IExportSource | undefined;
        try {
            source = openExport(e.file);
            if (findFailure(readRun(source), test)) {
                return source;
            }
        }
        catch (err: any) {
            // several tests match: the user has to be more precise. A damaged or unknown file: try the next one
            if (/matches \d+ failed tests/.test(err.message || '')) {
                source?.close();
                throw err;
            }
        }
        source?.close();
    }
    throw Object.assign(new Error(`None of the ${exports.length} newest failure exports in ${toDisplayPath(dir)}${project ? ` of project "${project}"` : ''} has a failed test "${test}".`), { code: 'ENOENT' });
};

// --- one export -------------------------------------------------------------------------------------

const runLabel = (run: IExportRun) => [
    run.resultId ? `Run #${run.resultId}` : 'Run',
    run.project?.name,
    run.suite?.name ? `suite "${run.suite.name}"` : run.case?.name ? `test case "${run.case.name}"` : '',
    formatDayTime(run.startTime),
].filter(Boolean).join(' · ');

const fromExport = async (source: IExportSource, test: string | undefined, opts: IFixFromOptions, agent?: string) => {
    const run = readRun(source);
    let failure: IExportFailure | undefined;
    if (test) {
        failure = findFailure(run, test);
        if (!failure) {
            const names = run.failures.map(f => `"${f.caseName ?? ''}"`).join(', ');
            return out.fail(`${path.basename(source.path)} has no failed test "${test}".${names ? ` Its failed tests: ${names}.` : ''}`, 'not_found');
        }
    }
    else if (run.failures.length === 1) {
        failure = run.failures[0];
    }
    else {
        return listRun(source, run);
    }

    const bundle = await writeOfflineBundle(source, run, failure, opts.out || DEFAULT_FIX_DIR);
    const displayDir = toDisplayPath(bundle.dir);
    const data = {
        item: bundle.ctx.item,
        export: source.path,
        resultId: run.resultId,
        dir: bundle.dir,
        files: bundle.files.map(f => f.path),
        warnings: bundle.warnings,
        prompt: path.join(bundle.dir, 'PROMPT.md'),
        context: path.join(bundle.dir, 'context.md'),
    };
    const st = style();
    const summary = formatOfflineSummary(bundle, st);
    if (!agent) {
        return out.success(data, `${summary}\n\n${st.dim(`Next: give ${displayDir}/PROMPT.md to your AI agent, or rerun with --agent ${AGENTS.join('|')}`)}`);
    }
    console.log(summary);
    return launchAgent(agent,
        `Read ${displayDir}/PROMPT.md and follow its instructions to fix the failing CloudBeat test "${bundle.ctx.item.caseName}". The failure details are in ${displayDir}/context.md.`,
        displayDir);
};

// the failure's location as a file of the local project (Playwright reports page objects as "../pages/x.ts")
const withLocalLocation = (f: IExportFailure, files: string[]) => {
    const local = f.location ? localLocations([f.location], files)[0] : undefined;
    return local && local !== f.location ? { ...f, location: local, reportedLocation: f.location } : f;
};

const listRun = (source: IExportSource, run: IExportRun) => {
    const st = style();
    const files = run.failures.some(f => f.location) ? listProjectFiles(process.cwd()) : [];
    const data = {
        export: source.path,
        run: {
            resultId: run.resultId, runId: run.runId, project: run.project, type: run.type, suite: run.suite, case: run.case,
            startTime: run.startTime, environment: run.environment, code: run.code,
        },
        failures: run.failures.map(f => withLocalLocation(f, files)),
    };
    const lines = [st.bold(`${runLabel(run)} · ${run.failures.length} failed test${run.failures.length === 1 ? '' : 's'}`)];
    if (!run.failures.length) {
        lines.push('  (no failed tests in this export)');
    }
    const width = Math.min(40, Math.max(0, ...run.failures.map(f => folderOf(f).length)));
    run.failures.forEach(f => {
        const status = f.healthStatus && f.healthStatus !== 'none' ? ` ${st.status(f.healthStatus, `[${formatStatus(f.healthStatus)}]`)}` : '';
        const error = [f.errorType, firstLine(f.message)].filter(Boolean).join(': ');
        lines.push(`  ${folderOf(f).padEnd(width)}  ${f.caseName || ''}${status}${error ? st.dim(`  ${error}`) : ''}`);
    });
    if (run.failures.length) {
        lines.push('', st.dim(`Next: cloudbeat-cli tests fix --from ${quoteArg(source.path)} "<test name, or its folder>"`));
    }
    return out.success(data, lines.join('\n'));
};

// --- the bundle -------------------------------------------------------------------------------------

export interface IOfflineBundle {
    dir: string;
    files: IBundleFile[];
    warnings: string[];
    ctx: IFixContext;
    offline: IOfflineInfo;
}

const describe = (rel: string, attachments: any[]): string => {
    if (rel === 'failure.json') {
        return 'failure context exported by CloudBeat: error, location, steps, attachments (file paths relative to this folder)';
    }
    if (rel === 'history.json') {
        return 'recent runs with error signatures';
    }
    if (rel === 'logs/console.txt') {
        return 'console output of the failing run';
    }
    if (/^logs\/network(-\d+)?\.har$/.test(rel)) {
        return 'network traffic of the failing run';
    }
    if (/^screenshots\/error\./.test(rel)) {
        return 'the page when the test failed';
    }
    if (/^screenshots\/baseline\./.test(rel)) {
        return 'the same point in the last passing run';
    }
    if (/^trace(-\d+)?\.zip$/.test(rel)) {
        return 'Playwright trace of the failing run';
    }
    const attachment = attachments.find(a => a?.file === rel);
    return attachment ? `attachment${attachment.type ? ` (${attachment.type})` : ''}` : 'exported file';
};

const RANK = [/^context\.md$/, /^failure\.json$/, /^history\.json$/, /^logs\/console/, /^screenshots\/error/, /^screenshots\/baseline/,
    /^screenshots\/steps\//, /^trace/, /^logs\//, /^attachments\//];
const rank = (rel: string) => {
    const i = RANK.findIndex(r => r.test(rel));
    return i < 0 ? RANK.length : i;
};

const isHar = (a: any) => /^har$/i.test(a?.subtype || '') || /^har$/i.test(a?.type || '') || /\.har$/i.test(a?.name || a?.file || '');

/** Extracts one failed test of an export into <outDir>/<test slug>/ and writes context.md and PROMPT.md. */
export const writeOfflineBundle = async (source: IExportSource, run: IExportRun, failure: IExportFailure, outDir: string,
    now = new Date(), cwd = process.cwd()): Promise<IOfflineBundle> => {
    const rels = testFiles(source, failure);
    if (!rels.includes('failure.json')) {
        throw new Error(`${path.basename(source.path)} has no ${failure.folder}/failure.json`);
    }
    const raw = JSON.parse(source.readText(`${failure.folder}/failure.json`));
    const caseName = raw?.item?.caseName || failure.caseName || folderOf(failure);
    const dir = path.resolve(outDir, slugify(caseName, slugify(folderOf(failure), 'test')));
    prepareBundleDir(path.resolve(outDir), dir);

    // HAR files go to logs/network.har, as in bundles downloaded from CloudBeat
    const attachments: any[] = Array.isArray(raw.attachments) ? raw.attachments : [];
    const used = new Set(rels);
    const renamed = new Map<string, string>();
    for (const a of attachments) {
        if (a?.file && isHar(a) && rels.includes(a.file)) {
            let target = 'logs/network.har';
            for (let i = 2; used.has(target); i++) {
                target = `logs/network-${i}.har`;
            }
            used.add(target);
            renamed.set(a.file, target);
            a.file = target;
        }
    }

    const files: IBundleFile[] = [];
    let stepShots = 0;
    for (const rel of rels) {
        if (rel === 'failure.json') {
            continue;
        }
        const target = renamed.get(rel) || rel;
        await source.extract(`${failure.folder}/${rel}`, path.join(dir, ...target.split('/')));
        if (target.startsWith('screenshots/steps/')) {
            stepShots++;
            continue;
        }
        files.push({ path: target, description: describe(target, attachments) });
    }
    fs.writeFileSync(path.join(dir, 'failure.json'), `${JSON.stringify(raw, undefined, 2)}\n`);
    files.push({ path: 'failure.json', description: describe('failure.json', attachments) });
    if (stepShots) {
        files.push({ path: 'screenshots/steps/', description: `screenshots of ${stepShots} step${stepShots === 1 ? '' : 's'} (file name = step number)` });
    }

    // the context for the documents: Test Health data when there is some, otherwise the name only; no file links
    const hasHealth = !!raw.item && typeof raw.item === 'object';
    const item = hasHealth
        ? { ...raw.item, caseName, projectName: raw.item.projectName || run.project?.name, projectId: raw.item.projectId || run.project?.id }
        : { caseId: failure.caseId || 0, caseName, projectId: run.project?.id, projectName: run.project?.name, status: 'none', handling: 'running' };
    const ctx: IFixContext = {
        ...raw,
        item,
        screenshots: null,
        attachments: attachments.map(a => ({ name: a?.name, type: a?.type, subtype: a?.subtype })),
        steps: Array.isArray(raw.steps) ? raw.steps.map((s: any) => ({ ...s, screenshotUrl: undefined })) : raw.steps,
    };

    const warnings: string[] = [];
    let codeWarning: string | undefined;
    let codeMatch: string | undefined;
    const revision = run.code?.revision;
    const manifest = readCodeManifest(source, run);
    if (manifest) {
        // the files themselves: covers uploaded projects, and Git working copies with local changes
        ({ match: codeMatch, warning: codeWarning } = describeCodeCheck(compareCode(manifest.files, cwd, manifest.leftOut)));
        if (codeWarning) {
            warnings.push(codeWarning);
        }
    }
    else if (run.code?.syncType === 'git' && revision) {
        const head = headCommit(cwd);
        if (head && !head.startsWith(revision) && !revision.startsWith(head)) {
            codeWarning = `CloudBeat ran commit ${revision.substring(0, 12)}; this working copy is at ${head.substring(0, 12)}.`;
            warnings.push(codeWarning);
        }
    }
    const skipped = (run.skipped || []).filter(s => s && (!s.test || s.test === failure.caseName));
    const leftOut = skipped.map(s => `\`${s.file ?? ''}\` (${s.reason || 'left out'})`);
    if (skipped.length) {
        warnings.push(`CloudBeat left ${skipped.length} file${skipped.length === 1 ? '' : 's'} of this test out of the export: ${skipped.map(s => `${s.file ?? ''} (${s.reason || 'left out'})`).join(', ')}`);
    }
    const offline: IOfflineInfo = {
        export: path.basename(source.path),
        resultId: run.resultId,
        runDate: ctx.failure?.date || run.startTime,
        environment: run.environment,
        hasHealth,
        failureReason: failure.failureReason,
        sameErrorAsPreviousRun: failure.sameErrorAsPreviousRun,
        code: run.code,
        codeWarning,
        codeMatch,
        leftOut,
    };

    files.sort((a, b) => rank(a.path) - rank(b.path));
    const all = [
        { path: 'context.md', description: 'summary, steps, stack trace, history, the code that ran' },
        ...files,
        { path: 'PROMPT.md', description: 'ready-made instructions for your AI agent' },
    ];
    const projectFiles = listProjectFiles(process.cwd());
    fs.writeFileSync(path.join(dir, 'context.md'), buildContextMarkdown(ctx, all, now, offline, projectFiles));
    fs.writeFileSync(path.join(dir, 'PROMPT.md'), buildPromptMarkdown(ctx, { dir: toDisplayPath(dir), files: all, now, offline, projectFiles }));
    return { dir, files: all, warnings, ctx, offline };
};

export const formatOfflineSummary = (bundle: IOfflineBundle, st: IStyle, now = new Date()) => {
    const { ctx, offline } = bundle;
    const label = (s: string) => s.padEnd(15);
    const check = st.ok('✔');
    const failure = ctx.failure || {};
    const lines: string[] = [];
    lines.push(`${check} ${label('Export')}${[offline.export, offline.resultId ? `result #${offline.resultId}` : '', formatDayTime(offline.runDate, now)].filter(Boolean).join(' · ')}`);
    const error = [failure.type, firstLine(failure.message)].filter(Boolean).join(': ');
    lines.push(`${check} ${label('Failure')}${error || 'no message'}${failure.failedStep ? st.dim(` · step "${failure.failedStep}"`) : ''}`);
    if (offline.hasHealth) {
        lines.push(`${check} ${label('Classification')}${[st.status(ctx.item.status, formatStatus(ctx.item.status)), ctx.item.reason ? `“${ctx.item.reason}”` : ''].filter(Boolean).join(' · ')}`);
    }
    if (ctx.history?.length) {
        lines.push(`${check} ${label('History')}${summarizeHistory(ctx, now).text}`);
    }
    bundle.warnings.forEach(w => lines.push(`${st.warn('⚠')} ${w}`));
    lines.push('', st.bold(`Wrote ${toDisplayPath(bundle.dir)}/`));
    const width = Math.max(...bundle.files.map(f => f.path.length)) + 2;
    bundle.files.forEach(f => lines.push(`  ${f.path.padEnd(width)}${st.dim(f.description)}`));
    return lines.join('\n');
};
