/*
 * Creates dist/cloudbeat-cli-<version>.zip with the compiled CLI, the agent files and the production dependencies only,
 * for installations without access to an npm registry. Unzip it and run "node build/index.js".
 * The dependencies have no native binaries, so one archive works on every OS.
 */
const cp = require('child_process');
const fs = require('fs');
const path = require('path');
const pkg = require('../package.json');

const rootDir = path.join(__dirname, '..');

// source maps and type declarations are of no use at run time
const SKIPPED_FILES = /\.(map|d\.ts|d\.mts|d\.cts)$/;

// directories of the production dependencies, relative to the root. Fails if the installed tree is incomplete
const getProdDepDirs = () => cp.execSync('npm ls --omit=dev --all --parseable', { cwd: rootDir, maxBuffer: 50 * 1024 * 1024 })
    .toString()
    .split(/\r?\n/)
    .filter(Boolean)
    .map(dir => path.relative(rootDir, dir))
    .filter(Boolean);

// nested node_modules are skipped: "npm ls" lists the production ones itself, anything else there is not needed
const listFiles = dir => fs.readdirSync(path.join(rootDir, dir), { withFileTypes: true }).flatMap((entry) => {
    const relPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
        return entry.name === 'node_modules' ? [] : listFiles(relPath);
    }
    return [relPath];
});

const main = async () => {
    const depDirs = [...new Set(getProdDepDirs())];
    const files = [
        'package.json',
        'README.md',
        ...listFiles('agents'),
        ...[...listFiles('build'), ...depDirs.flatMap(listFiles)].filter(f => !SKIPPED_FILES.test(f)),
    ];

    const zipPath = path.join(rootDir, 'dist', `cloudbeat-cli-${pkg.version}.zip`);
    fs.mkdirSync(path.dirname(zipPath), { recursive: true });

    // archiver is ESM-only
    const { ZipArchive } = await import('archiver');
    await new Promise((resolve, reject) => {
        const output = fs.createWriteStream(zipPath);
        const archive = new ZipArchive({ zlib: { level: 9 } });
        output.on('close', resolve);
        output.on('error', reject);
        archive.on('error', reject);
        archive.pipe(output);
        files.forEach(f => archive.file(path.join(rootDir, f), { name: f.split(path.sep).join('/') }));
        archive.finalize();
    });

    console.log(`Created ${zipPath}: ${files.length} files, ${depDirs.length} production packages, ${(fs.statSync(zipPath).size / 1024).toFixed(0)} KB`);
};

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
