import fs from 'fs';
import path from 'path';
import { listGitFiles } from './git';

/*
 * Paths a test run reports (failure location, stack frames) are relative to wherever the runner was: the agent's
 * folder, or the test folder (Playwright reports "../pages/x.ts" for a page object outside testDir). These helpers
 * map them to a file of the local project when exactly one file matches by its trailing part.
 */

const SKIP = new Set(['node_modules', '.git', '.cloudbeat', 'build', 'dist', 'target', 'bin', 'obj', '__pycache__', '.venv', 'venv']);
const MAX_FILES = 20000;

// project files without Git: a bounded walk that leaves out dependencies and build output
const walk = (root: string) => {
    const files: string[] = [];
    const visit = (rel: string) => {
        if (files.length >= MAX_FILES) {
            return;
        }
        let entries: fs.Dirent[];
        try {
            entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true });
        }
        catch (e) {
            return;
        }
        for (const e of entries) {
            const child = rel ? `${rel}/${e.name}` : e.name;
            if (e.isDirectory() && !SKIP.has(e.name)) {
                visit(child);
            }
            else if (e.isFile() && files.length < MAX_FILES) {
                files.push(child);
            }
        }
    };
    visit('');
    return files;
};

export const listProjectFiles = (root: string): string[] =>
    (listGitFiles(root) || walk(root)).map(f => f.replace(/\\/g, '/'));

// "../pages/x.ts", "./x.ts", "C:\agent\work\x.ts" → "pages/x.ts", "x.ts", "C:/agent/work/x.ts"
const trimRelative = (p: string) => p.replace(/\\/g, '/').replace(/^(?:\.\.?\/)+/, '');

/** The project file a reported path stands for (relative to root, "/" separators), or undefined. */
export const resolveLocalPath = (reported: string, files: string[]): string | undefined => {
    const parts = trimRelative(reported).split('/').filter(Boolean);
    // the longest trailing part that names exactly one file wins
    for (let n = parts.length; n >= 1; n--) {
        const tail = parts.slice(-n).join('/');
        const hits = files.filter(f => f === tail || f.endsWith(`/${tail}`));
        if (hits.length === 1) {
            return hits[0];
        }
        if (hits.length > 1) {
            return undefined;
        }
    }
    return undefined;
};

/** "file:line" locations with the file mapped to the local project where it can be; "../" dropped otherwise. */
export const localLocations = (locations: string[], files?: string[]) => {
    const out: string[] = [];
    for (const loc of locations) {
        const m = /^(.*?)(:\d+(?::\d+)?)?$/.exec(loc)!;
        const local = files && resolveLocalPath(m[1], files);
        const mapped = `${local || trimRelative(m[1])}${m[2] || ''}`;
        if (!out.includes(mapped)) {
            out.push(mapped);
        }
    }
    return out;
};
