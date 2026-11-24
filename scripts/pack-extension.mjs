import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
const manifest = JSON.parse(readFileSync(resolve(root, 'public/manifest.json'), 'utf8'));
const distDir = resolve(root, 'dist');
const distManifestPath = resolve(distDir, 'manifest.json');

if (!pkg.version || !manifest.version) {
  throw new Error('Missing version in package.json or public/manifest.json.');
}

if (pkg.version !== manifest.version) {
  throw new Error(
    `Version mismatch: package.json (${pkg.version}) !== public/manifest.json (${manifest.version}).`,
  );
}

const tagArgIndex = process.argv.indexOf('--tag');
const tag = tagArgIndex >= 0 ? process.argv[tagArgIndex + 1] : process.env.RELEASE_TAG;
if (tag && tag !== `v${pkg.version}`) {
  throw new Error(`Tag mismatch: expected v${pkg.version}, received ${tag}.`);
}

if (!existsSync(distManifestPath)) {
  throw new Error('dist/manifest.json not found. Run `bun run build` before packing.');
}

const zipName = `ghc-${pkg.version}.zip`;
const zipPath = resolve(root, zipName);
rmSync(zipPath, { force: true });

execFileSync('zip', ['-r', '-q', zipPath, '.'], { cwd: distDir, stdio: 'inherit' });

const sizeKb = (statSync(zipPath).size / 1024).toFixed(1);
console.log(`Packed ${zipName} (${sizeKb} KB)`);
