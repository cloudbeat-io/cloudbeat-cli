import fs from 'fs';
import path from 'path';

/*
 * The CloudBeat project a command works on: --project, then CB_PROJECT, then the project the setup wizard recorded in
 * .cloudbeat/setup.md ("- project id / name / type: 12 / Web Store / Playwright").
 */

export interface IProjectRef {
    projectName?: string;
    projectId?: number;
    source?: 'flag' | 'env' | 'setup';
}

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

export const resolveProject = (flag?: string, cwd = process.cwd()): IProjectRef | undefined => {
    const fromFlag = flag || process.env.CB_PROJECT;
    if (fromFlag) {
        const source = flag ? 'flag' : 'env';
        return /^\d+$/.test(fromFlag) ? { projectId: parseInt(fromFlag, 10), source } : { projectName: fromFlag, source };
    }
    return readSetupProject(cwd);
};

export const PROJECT_REQUIRED = 'Specify the CloudBeat project with --project "<name>" (or set CB_PROJECT; the setup wizard records it in .cloudbeat/setup.md).';

export const projectParams = (project: IProjectRef) => ({ projectName: project.projectName, projectId: project.projectId });
