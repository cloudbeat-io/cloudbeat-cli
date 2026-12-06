import { ResultApi } from '@cloudbeat/client/v1';
import { IAuth } from '../lib/config';
import * as out from '../lib/output';
import { PROJECT_REQUIRED, projectParams, resolveProject } from '../lib/projectRef';

/*
 * "project export": what a project writes to the installation's export folder (failed runs as *.cb-failures.zip,
 * monitor runs as *.cb-monitor.jsonl). The folder itself is set up on the CloudBeat server (the Exporter's
 * FolderExport settings); this only chooses, per project, what goes into it.
 */

const SETTINGS_PATH = '/folder-export/api/projects';
const INCLUDE_KINDS = ['trace', 'screenshots', 'logs', 'video', 'har', 'attachments'];

export interface IFolderExportSettings {
    failures: { enabled: boolean; suiteIds?: number[] | null; caseRuns: boolean; newOnly: boolean; include?: string[] | null };
    monitors: { enabled: boolean; monitorIds?: number[] | null };
}

export interface IProjectExportOptions {
    failures?: string;
    suites?: string;
    caseRuns?: string;
    newOnly?: string;
    include?: string;
    monitors?: string;
    monitorIds?: string;
}

class FolderExportClient extends ResultApi {
    async get(params: Record<string, string | number | undefined>): Promise<IFolderExportSettings> {
        return unwrap(await this.instance.get(this.url(params)));
    }

    async put(params: Record<string, string | number | undefined>, body: IFolderExportSettings): Promise<IFolderExportSettings> {
        return unwrap(await this.instance.put(this.url(params), body));
    }

    private url(params: Record<string, string | number | undefined>) {
        const query = Object.entries(params)
            .filter(([, value]) => value !== undefined && value !== '')
            .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
            .join('&');
        return `${SETTINGS_PATH}?${query}`;
    }
}

// the API wraps the payload in { statusCode, data }
const unwrap = (body: any) => (body && typeof body === 'object' && 'data' in body && 'statusCode' in body ? body.data : body);

const onOff = (name: string, value?: string): boolean | undefined => {
    if (value === undefined) {
        return undefined;
    }
    const v = value.trim().toLowerCase();
    if (['on', 'true', 'yes', '1'].includes(v)) {
        return true;
    }
    if (['off', 'false', 'no', '0'].includes(v)) {
        return false;
    }
    return out.fail(`--${name} must be "on" or "off".`, 'invalid_args');
};

// "all" (or empty) = every one; otherwise comma-separated ids
const idList = (name: string, value?: string): number[] | null | undefined => {
    if (value === undefined) {
        return undefined;
    }
    if (!value.trim() || value.trim().toLowerCase() === 'all') {
        return null;
    }
    const parts = value.split(',').map(x => x.trim()).filter(Boolean);
    if (!parts.every(x => /^\d+$/.test(x))) {
        return out.fail(`--${name} takes ids separated by commas, or "all".`, 'invalid_args');
    }
    return parts.map(x => parseInt(x, 10));
};

const kindList = (value?: string): string[] | null | undefined => {
    if (value === undefined) {
        return undefined;
    }
    if (!value.trim() || value.trim().toLowerCase() === 'all') {
        return null;
    }
    const kinds = value.split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
    const unknown = kinds.filter(k => !INCLUDE_KINDS.includes(k));
    if (unknown.length) {
        return out.fail(`--include knows ${INCLUDE_KINDS.join(', ')} (or "all"), not: ${unknown.join(', ')}.`, 'invalid_args');
    }
    return kinds;
};

/** The settings with the options applied; undefined when no option asks for a change. */
export const applyOptions = (current: IFolderExportSettings, opts: IProjectExportOptions): IFolderExportSettings | undefined => {
    const changes = {
        failures: onOff('failures', opts.failures), suiteIds: idList('suites', opts.suites), caseRuns: onOff('case-runs', opts.caseRuns),
        newOnly: onOff('new-only', opts.newOnly), include: kindList(opts.include),
        monitors: onOff('monitors', opts.monitors), monitorIds: idList('monitor-ids', opts.monitorIds),
    };
    if (Object.values(changes).every(v => v === undefined)) {
        return undefined;
    }
    const pick = <T>(value: T | undefined, fallback: T) => (value === undefined ? fallback : value);
    const f = current.failures;
    const m = current.monitors;
    return {
        failures: {
            enabled: pick(changes.failures, f.enabled), suiteIds: pick(changes.suiteIds, f.suiteIds ?? null),
            caseRuns: pick(changes.caseRuns, f.caseRuns), newOnly: pick(changes.newOnly, f.newOnly), include: pick(changes.include, f.include ?? null),
        },
        monitors: { enabled: pick(changes.monitors, m.enabled), monitorIds: pick(changes.monitorIds, m.monitorIds ?? null) },
    };
};

const ids = (list?: number[] | null) => (list?.length ? list.join(', ') : 'all');

export const describeSettings = (label: string, s: IFolderExportSettings) => {
    const f = s.failures;
    const lines = [`Folder export of project "${label}":`];
    lines.push(f.enabled
        ? `  Failed runs: on - suites: ${ids(f.suiteIds)}; runs of single test cases: ${f.caseRuns ? 'yes' : 'no'}; ${f.newOnly ? 'only failures new since the previous run' : 'every failed run'}; files: ${f.include?.length ? f.include.join(', ') : 'all'}`
        : '  Failed runs: off');
    lines.push(s.monitors.enabled ? `  Monitor runs: on - monitors: ${ids(s.monitors.monitorIds)}` : '  Monitor runs: off');
    return lines.join('\n');
};

export const projectExport = async (auth: IAuth, projectArg: string | undefined, opts: IProjectExportOptions) => {
    const project = resolveProject(projectArg);
    if (!project) {
        return out.fail(PROJECT_REQUIRED, 'invalid_args');
    }
    const params = projectParams(project);
    const label = project.projectName || `#${project.projectId || ''}`;
    const api = new FolderExportClient(auth.apiKey, auth.apiBaseUrl);
    try {
        const current = await api.get(params);
        const wanted = applyOptions(current, opts);
        if (!wanted) {
            return out.success({ project: params, settings: current, changed: false }, describeSettings(label, current));
        }
        const saved = await api.put(params, wanted);
        return out.success({ project: params, settings: saved, changed: true }, `${describeSettings(label, saved)}\nSaved.`);
    }
    catch (e: any) {
        const body = e?.response?.data;
        const detail = typeof body?.message === 'string' ? body.message : typeof body === 'string' && body.length < 300 ? body : '';
        if (out.httpStatus(e) === 404) {
            return out.fail(`Folder export settings of "${label}": ${detail || 'not found'}`, 'not_found');
        }
        return out.fail(`Folder export settings of "${label}": ${out.errorMessage(e)}${detail ? ` - ${detail}` : ''}`, out.apiErrorCode(e));
    }
};
