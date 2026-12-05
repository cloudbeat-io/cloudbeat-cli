import fs from 'fs';
import path from 'path';
import { ICodeFile } from './codeCheck';
import { ZipReader } from './zipReader';

/*
 * The failure exports CloudBeat writes to a folder ("*.cb-failures.zip", format cloudbeat.failures/1): one zip per
 * failed run, with run.json (the run, the code that ran, the failed tests) and tests/NN_name/ per failed test
 * (failure.json - the fix context with file paths instead of URLs -, history.json, logs, screenshots, trace.zip,
 * attachments). Read by "tests fix --from", without any connection to CloudBeat.
 */

export const FAILURES_SCHEMA = 'cloudbeat.failures/1';
export const FAILURES_SUFFIX = '.cb-failures.zip';

export interface IExportCode {
    syncType?: string | null;
    uploadedFileName?: string | null;
    syncedAt?: string | null;
    gitBranch?: string | null;
    revision?: string | null;
    // the file listing the project's files as they ran (code.json), and how many there are
    manifest?: string | null;
    fileCount?: number | null;
}

export interface IExportFailure {
    folder: string;
    caseId?: number | null;
    caseName?: string | null;
    iterationId?: number | null;
    location?: string | null;
    errorType?: string | null;
    message?: string | null;
    failedStep?: string | null;
    healthStatus?: string | null;
    healthReason?: string | null;
    // when Test Health set the status (and wrote its reason)
    healthSince?: string | null;
    failureReason?: string | null;
    sameErrorAsPreviousRun?: boolean | null;
    files?: string[];
}

export interface IExportRun {
    schema: string;
    exportedAt?: string;
    resultId?: number;
    runId?: string;
    project?: { id?: number; name?: string } | null;
    type?: 'suite' | 'case';
    suite?: { id?: number; name?: string } | null;
    case?: { id?: number; name?: string } | null;
    startTime?: string | null;
    endTime?: string | null;
    environment?: string | null;
    location?: string | null;
    browser?: string | null;
    os?: string | null;
    counts?: { passed?: number; failed?: number; warning?: number; skipped?: number; ignored?: number } | null;
    code?: IExportCode | null;
    cloudbeatUrl?: string | null;
    failures: IExportFailure[];
    skipped?: { test?: string; file?: string; reason?: string }[];
}

/** A failure export: the zip itself, or a folder it was extracted into. Paths are relative, with forward slashes. */
export interface IExportSource {
    path: string;
    names(): string[];
    readText(name: string): string;
    extract(name: string, dest: string): Promise<void>;
    close(): void;
}

class ZipSource implements IExportSource {
    readonly path: string;
    constructor(file: string, private readonly zip: ZipReader) {
        this.path = file;
    }
    names() {
        return this.zip.names().filter(n => !n.endsWith('/'));
    }
    readText(name: string) {
        return this.zip.readText(name);
    }
    extract(name: string, dest: string) {
        return this.zip.extract(name, dest);
    }
    close() {
        this.zip.close();
    }
}

class FolderSource implements IExportSource {
    readonly path: string;
    constructor(dir: string) {
        this.path = dir;
    }
    names() {
        const list: string[] = [];
        const walk = (dir: string, rel: string) => {
            for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
                const r = rel ? `${rel}/${e.name}` : e.name;
                if (e.isDirectory()) {
                    walk(path.join(dir, e.name), r);
                }
                else if (e.isFile()) {
                    list.push(r);
                }
            }
        };
        walk(this.path, '');
        return list;
    }
    readText(name: string) {
        return fs.readFileSync(path.join(this.path, name), 'utf8').replace(/^\ufeff/, '');
    }
    extract(name: string, dest: string) {
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(path.join(this.path, name), dest);
        return Promise.resolve();
    }
    close() {
        // nothing open
    }
}

export const isFailuresZip = (file: string) => file.toLowerCase().endsWith(FAILURES_SUFFIX);

export const isExtractedExport = (dir: string) => fs.existsSync(path.join(dir, 'run.json')) && fs.existsSync(path.join(dir, 'tests'));

export const openExport = (p: string): IExportSource => (fs.statSync(p).isDirectory() ? new FolderSource(p) : new ZipSource(p, ZipReader.open(p)));

export const readRun = (source: IExportSource): IExportRun => {
    let run: IExportRun | undefined;
    let problem = '';
    try {
        run = JSON.parse(source.readText('run.json'));
    }
    catch (e: any) {
        problem = e.message || String(e);
    }
    if (!run) {
        throw new Error(`${path.basename(source.path)} is not a CloudBeat failure export: ${problem || 'run.json is empty'}`);
    }
    const schema = String(run?.schema || '');
    if (!schema.startsWith('cloudbeat.failures/')) {
        throw new Error(`${path.basename(source.path)} is not a CloudBeat failure export (run.json has no "${FAILURES_SCHEMA}" schema).`);
    }
    if (schema !== FAILURES_SCHEMA) {
        throw new Error(`${path.basename(source.path)} uses the export format ${schema}, which this cloudbeat-cli version does not know: update cloudbeat-cli.`);
    }
    run.failures = Array.isArray(run.failures) ? run.failures.filter(f => f && typeof f.folder === 'string') : [];
    return run;
};

/** The project's files as they ran (code.json), when the export has them. */
export const readCodeManifest = (source: IExportSource, run: IExportRun): { files: ICodeFile[]; leftOut: number } | undefined => {
    const name = run.code?.manifest || 'code.json';
    if (!/^[\w.-]+\.json$/.test(name) || !source.names().includes(name)) {
        return undefined;
    }
    try {
        const json = JSON.parse(source.readText(name));
        if (!String(json?.schema || '').startsWith('cloudbeat.code/') || !Array.isArray(json.files)) {
            return undefined;
        }
        const files = json.files.filter((f: any) => f && typeof f.path === 'string' && typeof f.sha256 === 'string');
        return { files, leftOut: Number(json.filesLeftOut) || 0 };
    }
    catch {
        return undefined;
    }
};

// --- the export folder ------------------------------------------------------------------------------

export interface IExportFile {
    file: string;
    name: string;
    // from the file name: <yyyyMMddTHHmmssZ>_<project>_<suite, case or monitor>_r<result id>.cb-failures.zip
    time?: string;
    project?: string;
    // the suite, case or monitor that ran
    run?: string;
    resultId?: number;
    // from run.json, when the listing read it
    failedTests?: number;
}

const FILE_NAME = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z_([^_]*)_(.*)_r(\d+)\.cb-failures\.zip$/i;

export const parseExportFileName = (name: string): Omit<IExportFile, 'file'> => {
    const m = FILE_NAME.exec(name);
    if (!m) {
        return { name };
    }
    return {
        name,
        time: `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`,
        project: m[7],
        run: m[8],
        resultId: parseInt(m[9], 10),
    };
};

// a project name as CloudBeat writes it into file names: no characters Windows does not allow, no spaces or "_"
export const fileNamePart = (value: string) =>
    Array.from((value || '').normalize('NFC'))
        .map(c => (/[\\/:*?"<>|_\s]/.test(c) || c.charCodeAt(0) < 32 ? '-' : c))
        .join('').replace(/-+/g, '-').replace(/^[-.]+|[-.]+$/g, '');

const sameProject = (filePart: string | undefined, project: string) => {
    if (!filePart) {
        return false;
    }
    const a = filePart.toLowerCase();
    const b = fileNamePart(project).toLowerCase();
    // names longer than 40 characters are cut in the file name
    return a === b || (a.length >= 40 && b.startsWith(a));
};

/** The failure exports in a folder, newest first (file names start with the UTC time). */
export const listExports = (dir: string, project?: string): IExportFile[] =>
    fs.readdirSync(dir, { withFileTypes: true })
        .filter(e => e.isFile() && isFailuresZip(e.name))
        .map(e => ({ file: path.join(dir, e.name), ...parseExportFileName(e.name) }))
        .filter(f => !project || sameProject(f.project, project))
        .sort((a, b) => (a.name < b.name ? 1 : a.name > b.name ? -1 : 0));

// --- the failed test --------------------------------------------------------------------------------

const testFolderName = (f: IExportFile | IExportFailure) => ('folder' in f ? f.folder.split('/').pop() || f.folder : '');

/**
 * Finds a failed test of a run by its folder ("tests/01_checkout", "01_checkout" or "1"), case id or name: the exact
 * name first (case ignored), then a unique part of it. Throws when several tests match.
 */
export const findFailure = (run: IExportRun, test: string): IExportFailure | undefined => {
    const wanted = test.trim();
    const lower = wanted.toLowerCase();
    const failures = run.failures;
    const byFolder = failures.find(f => f.folder === wanted || testFolderName(f) === wanted);
    if (byFolder) {
        return byFolder;
    }
    if (/^\d+$/.test(wanted)) {
        const n = parseInt(wanted, 10);
        const byNumber = failures.find(f => parseInt(testFolderName(f), 10) === n && /^\d+_/.test(testFolderName(f)));
        const byCase = failures.filter(f => f.caseId === n);
        // a short number is the folder number, a long one a case id
        if (byNumber && wanted.length <= 3) {
            return byNumber;
        }
        if (byCase.length) {
            return byCase[0];
        }
        if (byNumber) {
            return byNumber;
        }
    }
    const exact = failures.filter(f => (f.caseName || '').toLowerCase() === lower);
    if (exact.length) {
        return exact[0];
    }
    const partial = failures.filter(f => (f.caseName || '').toLowerCase().includes(lower));
    if (partial.length > 1) {
        throw new Error(`"${test}" matches ${partial.length} failed tests: ${partial.map(f => `"${f.caseName ?? ''}"`).join(', ')}. Use the full name or the test folder.`);
    }
    return partial[0];
};

/** Files of one failed test, relative to its folder. */
export const testFiles = (source: IExportSource, failure: IExportFailure): string[] => {
    const prefix = `${failure.folder.replace(/\/+$/, '')}/`;
    return source.names()
        .filter(n => n.startsWith(prefix))
        .map(n => n.substring(prefix.length))
        // never write outside the bundle folder
        .filter(rel => rel && !rel.split('/').some(part => part === '..' || part === '') && !path.isAbsolute(rel));
};
