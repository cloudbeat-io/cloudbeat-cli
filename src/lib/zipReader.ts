import fs from 'fs';
import path from 'path';
import { pipeline } from 'stream/promises';
import zlib from 'zlib';

/*
 * A small zip reader for the failure exports of CloudBeat (tests fix --from): reads the central directory, and
 * single entries on demand, so a large export on a network share is never read as a whole. Supports what zip
 * writers produce for files below 4 GB: stored and deflated entries, UTF-8 names. No encryption, no Zip64.
 */

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const EOCD_MIN = 22;
const MAX_COMMENT = 0xffff;

export interface IZipEntry {
    name: string;
    method: number;
    compressedSize: number;
    size: number;
    localHeaderOffset: number;
    encrypted: boolean;
}

export class ZipReader {
    readonly entries: Map<string, IZipEntry> = new Map();

    private constructor(readonly file: string, private readonly fd: number) {}

    static open(file: string): ZipReader {
        const fd = fs.openSync(file, 'r');
        const zip = new ZipReader(file, fd);
        try {
            zip.readCentralDirectory();
        }
        catch (e) {
            zip.close();
            throw e;
        }
        return zip;
    }

    close() {
        try {
            fs.closeSync(this.fd);
        }
        catch {
            // already closed
        }
    }

    names(): string[] {
        return [...this.entries.keys()];
    }

    has(name: string) {
        return this.entries.has(name);
    }

    readBuffer(name: string): Buffer {
        const entry = this.entry(name);
        const data = this.read(this.dataOffset(entry), entry.compressedSize);
        const content = entry.method === 0 ? data : zlib.inflateRawSync(data);
        if (content.length !== entry.size) {
            throw new Error(`${path.basename(this.file)}: ${name} is damaged`);
        }
        return content;
    }

    readText(name: string): string {
        return this.readBuffer(name).toString('utf8').replace(/^\ufeff/, '');
    }

    // streams one entry into a file: traces and videos can be large
    async extract(name: string, dest: string) {
        const entry = this.entry(name);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        const start = this.dataOffset(entry);
        if (entry.compressedSize === 0) {
            fs.writeFileSync(dest, Buffer.alloc(0));
            return;
        }
        const input = fs.createReadStream(this.file, { start, end: start + entry.compressedSize - 1 });
        if (entry.method === 0) {
            await pipeline(input, fs.createWriteStream(dest));
        }
        else {
            await pipeline(input, zlib.createInflateRaw(), fs.createWriteStream(dest));
        }
        if (fs.statSync(dest).size !== entry.size) {
            throw new Error(`${path.basename(this.file)}: ${name} is damaged`);
        }
    }

    private entry(name: string): IZipEntry {
        const entry = this.entries.get(name);
        if (!entry) {
            throw new Error(`${path.basename(this.file)} has no ${name}`);
        }
        if (entry.encrypted) {
            throw new Error(`${path.basename(this.file)}: ${name} is encrypted`);
        }
        if (entry.method !== 0 && entry.method !== 8) {
            throw new Error(`${path.basename(this.file)}: ${name} uses an unsupported compression method (${entry.method})`);
        }
        return entry;
    }

    private read(position: number, length: number): Buffer {
        const buffer = Buffer.alloc(length);
        let done = 0;
        while (done < length) {
            const n = fs.readSync(this.fd, buffer, done, length - done, position + done);
            if (n === 0) {
                throw new Error(`${path.basename(this.file)} is truncated`);
            }
            done += n;
        }
        return buffer;
    }

    private dataOffset(entry: IZipEntry) {
        const header = this.read(entry.localHeaderOffset, 30);
        if (header.readUInt32LE(0) !== LOCAL_SIGNATURE) {
            throw new Error(`${path.basename(this.file)}: ${entry.name} is damaged`);
        }
        return entry.localHeaderOffset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
    }

    private readCentralDirectory() {
        const size = fs.fstatSync(this.fd).size;
        if (size < EOCD_MIN) {
            throw new Error(`${path.basename(this.file)} is not a zip file`);
        }
        const tailLength = Math.min(size, EOCD_MIN + MAX_COMMENT);
        const tail = this.read(size - tailLength, tailLength);
        let eocd = -1;
        for (let i = tail.length - EOCD_MIN; i >= 0; i--) {
            if (tail.readUInt32LE(i) === EOCD_SIGNATURE) {
                eocd = i;
                break;
            }
        }
        if (eocd < 0) {
            throw new Error(`${path.basename(this.file)} is not a zip file, or it is incomplete`);
        }
        const count = tail.readUInt16LE(eocd + 10);
        const cdSize = tail.readUInt32LE(eocd + 12);
        const cdOffset = tail.readUInt32LE(eocd + 16);
        if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
            throw new Error(`${path.basename(this.file)} is a Zip64 file, which is not supported`);
        }
        const cd = this.read(cdOffset, cdSize);
        let p = 0;
        for (let i = 0; i < count; i++) {
            if (p + 46 > cd.length || cd.readUInt32LE(p) !== CENTRAL_SIGNATURE) {
                throw new Error(`${path.basename(this.file)} is damaged`);
            }
            const flags = cd.readUInt16LE(p + 8);
            const nameLength = cd.readUInt16LE(p + 28);
            const extraLength = cd.readUInt16LE(p + 30);
            const commentLength = cd.readUInt16LE(p + 32);
            // names are UTF-8 (flag 11) or ASCII in the zips CloudBeat writes; backslashes from Windows tools become slashes
            const name = cd.toString('utf8', p + 46, p + 46 + nameLength).replace(/\\/g, '/');
            this.entries.set(name, {
                name,
                method: cd.readUInt16LE(p + 10),
                compressedSize: cd.readUInt32LE(p + 20),
                size: cd.readUInt32LE(p + 24),
                localHeaderOffset: cd.readUInt32LE(p + 42),
                encrypted: flags % 2 === 1,
            });
            p += 46 + nameLength + extraLength + commentLength;
        }
    }
}
