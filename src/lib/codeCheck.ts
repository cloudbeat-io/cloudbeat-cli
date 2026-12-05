import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

/*
 * Is the local copy the code that ran? A failure export lists the project's files as CloudBeat ran them (code.json,
 * format cloudbeat.code/1), each with the SHA-256 of its content with CRLF line ends turned into LF - so a checkout
 * with other line ends still matches. This compares them with the files of a local folder.
 */

export interface ICodeFile {
    path: string;
    sha256: string;
    size?: number;
}

export interface ICodeCheck {
    // files listed in the export
    total: number;
    same: number;
    changed: string[];
    missing: string[];
    // files the export did not list (too many)
    leftOut: number;
}

const CR = 0x0d;
const LF = 0x0a;

/** SHA-256 (lower-case hex) of the content with every CRLF turned into LF, as CloudBeat hashes it. */
export const hashNormalized = (content: Buffer) => {
    const out = Buffer.allocUnsafe(content.length);
    let n = 0;
    for (let i = 0; i < content.length; i++) {
        if (!(content[i] === CR && content[i + 1] === LF)) {
            out[n++] = content[i];
        }
    }
    return crypto.createHash('sha256').update(out.subarray(0, n)).digest('hex');
};

// a path from the export, made safe to read under dir: relative, no "..", no drive
const safeRelative = (p: string) => {
    const parts = String(p || '').replace(/\\/g, '/').split('/').filter(Boolean);
    if (!parts.length || parts.some(x => x === '..' || x === '.') || /^[a-z]:$/i.test(parts[0]) || path.isAbsolute(p)) {
        return undefined;
    }
    return path.join(...parts);
};

export const compareCode = (files: ICodeFile[], dir: string, leftOut = 0): ICodeCheck => {
    const check: ICodeCheck = { total: files.length, same: 0, changed: [], missing: [], leftOut };
    for (const f of files) {
        const rel = safeRelative(f.path);
        const full = rel && path.join(dir, rel);
        if (!full || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
            check.missing.push(f.path);
        }
        else if (hashNormalized(fs.readFileSync(full)) === String(f.sha256 || '').toLowerCase()) {
            check.same++;
        }
        else {
            check.changed.push(f.path);
        }
    }
    return check;
};

const list = (paths: string[], max = 8) =>
    paths.slice(0, max).map(p => `\`${p}\``).join(', ') + (paths.length > max ? ` and ${paths.length - max} more` : '');

/**
 * What the comparison means for the developer: `match` when the folder holds exactly the code that ran, otherwise a
 * `warning` that names what differs.
 */
export const describeCodeCheck = (check: ICodeCheck): { match?: string; warning?: string } => {
    const found = check.same + check.changed.length;
    const partial = check.leftOut ? ` (CloudBeat listed ${check.total} of ${check.total + check.leftOut})` : '';
    if (!check.total) {
        return {};
    }
    if (found < check.total / 2) {
        return { warning: `Only ${found} of the ${check.total} files that ran are in this folder: run the command in the project's root folder to compare with the code that ran.` };
    }
    if (!check.changed.length && !check.missing.length) {
        return { match: `The local copy is the code that ran: all ${check.total} files are the same${partial}.` };
    }
    const parts = [];
    if (check.changed.length) {
        parts.push(`${check.changed.length} file${check.changed.length === 1 ? '' : 's'} changed since it ran: ${list(check.changed)}`);
    }
    if (check.missing.length) {
        parts.push(`${check.missing.length} file${check.missing.length === 1 ? ' is' : 's are'} not here: ${list(check.missing)}`);
    }
    return { warning: `The local copy differs from the code that ran - ${parts.join('; ')}.` };
};
