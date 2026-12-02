// archiver 8 is ESM-only and ships no type declarations; this covers the subset we use.
declare module 'archiver' {
    import { Transform } from 'stream';

    export class ZipArchive extends Transform {
        constructor(options?: { zlib?: { level?: number } });
        file(filepath: string, data: { name: string }): this;
        finalize(): Promise<void>;
    }
}
