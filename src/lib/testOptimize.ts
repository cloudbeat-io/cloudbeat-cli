import type { IStyle, ITestHealthItem } from './testHealth';

/*
 * Test Health optimization insights (run time wasted by sleeps, long timeouts, slow tests) and the history analysis
 * (backfill): contracts and the pure formatting used by "tests optimize", "tests analyze-history" and the fix bundle.
 */

export type OptimizeKind = 'sleep' | 'long-timeout' | 'timeout-failures' | 'slow' | 'slower';

export interface IOptimizeItem {
    caseId: number;
    caseName: string;
    kind: OptimizeKind;
    title?: string | null;
    detail?: string | null;
    // null for case-level kinds (slow, slower)
    stepName?: string | null;
    // sleep: average duration; timeouts: the timeout; slow/slower: p50
    currentMs?: number | null;
    // sleep: 0 (replace with a wait); long-timeout: the suggested timeout; slower: the baseline p50; otherwise null
    suggestedMs?: number | null;
    savingMsPerRun?: number | null;
    runs?: number | null;
    evidence?: { [key: string]: any } | null;
}

export interface IOptimizeReport {
    projectId?: number;
    days?: number;
    generatedAt?: string;
    tests?: number;
    totalSavingMsPerRun?: number;
    items: IOptimizeItem[];
}

export interface IBackfillStatus {
    state: 'running' | 'done' | 'failed' | 'none';
    projectId?: number;
    days?: number;
    reset?: boolean;
    resultsProcessed?: number;
    resultsTotal?: number;
    resultsSkipped?: number;
    iterationsProcessed?: number;
    eventsWritten?: number;
    casesWritten?: number;
    startedAt?: string | null;
    finishedAt?: string | null;
    error?: string | null;
}

/*
 * A duration for people: "450 ms", "2.5 s", "30 s", "1.5 min".
 */
export const formatMs = (ms?: number | null) => {
    if (ms === null || ms === undefined || isNaN(ms)) {
        return '—';
    }
    const trim = (n: number) => String(parseFloat(n.toFixed(1)));
    if (Math.abs(ms) < 1000) {
        return `${Math.round(ms)} ms`;
    }
    if (Math.abs(ms) < 60000) {
        return `${trim(ms / 1000)} s`;
    }
    return `${trim(ms / 60000)} min`;
};

export const DURATION_TREND_THRESHOLD = 20;

// p50 of the last clean passes, with an arrow when it changed by 20% or more: "41 s ↑ 35%"
export const formatItemDuration = (item: Pick<ITestHealthItem, 'durationP50Ms' | 'durationTrendPct'>) => {
    if (item.durationP50Ms === null || item.durationP50Ms === undefined) {
        return '—';
    }
    const trend = item.durationTrendPct;
    const arrow = trend !== null && trend !== undefined && Math.abs(trend) >= DURATION_TREND_THRESHOLD
        ? ` ${trend > 0 ? '↑' : '↓'} ${Math.round(Math.abs(trend))}%`
        : '';
    return `${formatMs(item.durationP50Ms)}${arrow}`;
};

const truncate = (s: string, max: number) => (s.length > max ? `${s.substring(0, max - 1)}…` : s);

const plain: IStyle = { bold: s => s, dim: s => s, ok: s => s, warn: s => s, status: (_, text) => text };

// --- tests optimize ---------------------------------------------------------------------------------

export const OPTIMIZE_KIND_LABELS: { [kind: string]: string } = {
    'sleep': 'Sleep', 'long-timeout': 'Long timeout', 'timeout-failures': 'Timeout failures', 'slow': 'Slow', 'slower': 'Slower',
};

export const formatOptimizeKind = (kind?: string | null) => (kind && OPTIMIZE_KIND_LABELS[kind]) || kind || '—';

// "30 s → 5 s"; a sleep is replaced with a wait; kinds without a suggestion show the current value only
export const formatCurrentSuggested = (item: Pick<IOptimizeItem, 'currentMs' | 'suggestedMs' | 'kind'>) => {
    const current = formatMs(item.currentMs);
    if (item.suggestedMs === null || item.suggestedMs === undefined) {
        return current;
    }
    return `${current} → ${item.suggestedMs === 0 || item.kind === 'sleep' ? 'wait' : formatMs(item.suggestedMs)}`;
};

export const formatSaving = (ms?: number | null) => (ms && ms > 0 ? formatMs(ms) : '—');

export const formatOptimizeTable = (items: IOptimizeItem[], style: IStyle = plain, maxNameWidth = 50, maxTitleWidth = 60) => {
    const rows = items.map(item => [
        truncate(item.caseName || `#${item.caseId}`, maxNameWidth),
        formatOptimizeKind(item.kind),
        truncate(item.title || item.stepName || '', maxTitleWidth),
        formatCurrentSuggested(item),
        formatSaving(item.savingMsPerRun),
    ]);
    const headers = ['TEST', 'KIND', 'DETAIL', 'CURRENT → SUGGESTED', 'SAVING/RUN'];
    const widths = headers.map((h, i) => Math.max(h.length, ...rows.map(r => r[i].length)));
    const line = (cells: string[]) => cells.map((c, i) => (i === cells.length - 1 ? c : c.padEnd(widths[i]))).join('  ');
    return [style.bold(line(headers)), ...rows.map(line)].join('\n');
};

// sum of the savings per run; per test, long-timeout and timeout-failures count once (the larger), as on the server
export const totalSavingMs = (items: IOptimizeItem[]) => {
    const timeouts = new Map<number, number>();
    let total = 0;
    for (const i of items) {
        const saving = i.savingMsPerRun && i.savingMsPerRun > 0 ? i.savingMsPerRun : 0;
        if (i.kind === 'long-timeout' || i.kind === 'timeout-failures') {
            timeouts.set(i.caseId, Math.max(timeouts.get(i.caseId) || 0, saving));
        }
        else {
            total += saving;
        }
    }
    timeouts.forEach(v => total += v);
    return total;
};

// "~1.4 min per run could be saved · 9 tests"
export const formatOptimizeFooter = (report: IOptimizeReport) => {
    const total = report.totalSavingMsPerRun ?? totalSavingMs(report.items || []);
    const tests = report.tests ?? new Set((report.items || []).map(i => i.caseId)).size;
    const minutes = String(parseFloat((total / 60000).toFixed(1)));
    return `~${minutes} min per run could be saved · ${tests} test${tests === 1 ? '' : 's'}`;
};

// --- tests analyze-history --------------------------------------------------------------------------

// "Analyzing history · 340/1200 results"
export const formatBackfillProgress = (status: IBackfillStatus) => {
    const total = status.resultsTotal;
    return `Analyzing history · ${status.resultsProcessed || 0}${total !== null && total !== undefined ? `/${total}` : ''} results`;
};

export const formatBackfillDone = (status: IBackfillStatus) => {
    const parts = [
        `${status.resultsProcessed || 0} result${status.resultsProcessed === 1 ? '' : 's'}${status.days ? ` of the last ${status.days} days` : ''}`,
        `${status.casesWritten || 0} test${status.casesWritten === 1 ? '' : 's'}`,
        `${status.eventsWritten || 0} event${status.eventsWritten === 1 ? '' : 's'}`,
    ];
    if (status.resultsSkipped) {
        parts.push(`${status.resultsSkipped} skipped`);
    }
    return `History analyzed · ${parts.join(' · ')}`;
};

// --- fix bundle -------------------------------------------------------------------------------------

// "timeout 30 s, p50 1.3 s, p99 2.5 s, max 2.5 s, successful samples 7, timeout failures 2"
export const formatEvidence = (evidence?: { [key: string]: any } | null) => {
    if (!evidence) {
        return '';
    }
    const words = (key: string) => key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
    return Object.entries(evidence)
        .filter(([, value]) => (value !== null && value !== undefined && value !== '' && typeof value !== 'object') || (Array.isArray(value) && value.length > 0))
        .map(([key, value]) => {
            if (Array.isArray(value)) {
                return `${words(key)} ${value.join(', ')}`;
            }
            if (typeof value === 'number' && /Ms(PerDay|PerRun)?$/.test(key)) {
                return `${words(key.replace(/Ms(?=PerDay|PerRun|$)/, ''))} ${formatMs(value)}`;
            }
            if (typeof value === 'number' && /Pct$/.test(key)) {
                return `${words(key.replace(/Pct$/, ''))} ${parseFloat(value.toFixed(1))}%`;
            }
            return `${words(key)} ${value}`;
        })
        .join(', ');
};

const OPTIMIZE_ADVICE: { [kind: string]: string } = {
    'sleep': 'replace the explicit sleep with a wait for the element or condition it is waiting for',
    'long-timeout': 'lower the timeout to the suggested value',
    'timeout-failures': 'nothing separate - fixing the failure removes this wait; do not lower the timeout for it',
    'slow': 'much slower than the other tests of the project; for information - do not restructure the test as part of this fix',
    'slower': 'slower than it used to be; for information - mention it to the user, the cause may be in the application',
};

// "Long timeout · step `locator.click`: 30 s → 5 s, saves ~5.6 s per run (7 runs)"
const optimizationHeadline = (o: IOptimizeItem) => {
    const step = o.stepName ? ` · step \`${o.stepName}\`` : '';
    const saving = o.savingMsPerRun && o.savingMsPerRun > 0 ? `, saves ~${formatMs(o.savingMsPerRun)} per run` : '';
    const runs = o.runs ? ` (${o.runs} run${o.runs === 1 ? '' : 's'})` : '';
    return `**${formatOptimizeKind(o.kind)}**${step}: ${formatCurrentSuggested(o)}${saving}${runs}`;
};

export const optimizationLines = (items: IOptimizeItem[], withAdvice: boolean) => {
    const lines: string[] = [];
    items.forEach(o => {
        if (o.kind === 'timeout-failures') {
            // the failure itself: one line says it all (CloudBeat's title and detail repeat the headline)
            const failures = Number(o.evidence?.failures) || o.runs || 0;
            const step = o.stepName ? ` · step \`${o.stepName}\`` : '';
            // the window CloudBeat counted in, so the count can be checked against the history
            const window = o.runs ? ` in the last ${o.runs} run${o.runs === 1 ? '' : 's'}` : '';
            lines.push(`- **${formatOptimizeKind(o.kind)}**${step}: ${failures ? `${failures} failure${failures === 1 ? '' : 's'}` : 'failures'}${window} waited the full ${formatMs(o.currentMs)} timeout${o.savingMsPerRun && o.savingMsPerRun > 0 ? ` (~${formatMs(o.savingMsPerRun)} per run)` : ''}`);
            if (withAdvice) {
                lines.push(`  - To do: ${OPTIMIZE_ADVICE[o.kind]}`);
            }
            return;
        }
        lines.push(`- ${optimizationHeadline(o)}`);
        if (o.title) {
            lines.push(`  - ${o.title}`);
        }
        if (o.detail) {
            lines.push(`  - ${o.detail}`);
        }
        const evidence = formatEvidence(o.evidence);
        if (evidence) {
            lines.push(`  - Evidence: ${evidence}`);
        }
        if (withAdvice && OPTIMIZE_ADVICE[o.kind]) {
            lines.push(`  - To do: ${OPTIMIZE_ADVICE[o.kind]}`);
        }
    });
    return lines;
};
