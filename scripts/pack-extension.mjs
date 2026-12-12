import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

const root = resolve(import.meta.dirname, '..');
const readJson = (p) => JSON.parse(readFileSync(resolve(root, p), 'utf8'));
const pkg = readJson('package.json');
const manifest = readJson('public/manifest.json');
const distDir = resolve(root, 'dist');

if (!pkg.version || !manifest.version)
  throw new Error('Missing version in package.json or public/manifest.json.');
if (pkg.version !== manifest.version) {
  throw new Error(
    `Version mismatch: package.json (${pkg.version}) !== public/manifest.json (${manifest.version}).`,
  );
}

const tagArgIndex = process.argv.indexOf('--tag');
const tag = tagArgIndex >= 0 ? process.argv[tagArgIndex + 1] : process.env.RELEASE_TAG;
if (tagArgIndex >= 0 && !tag) throw new Error('Missing version tag after --tag.');
if (tag && tag !== `v${pkg.version}`)
  throw new Error(`Tag mismatch: expected v${pkg.version}, received ${tag}.`);

const requiredFiles = [
  'manifest.json',
  manifest.background.service_worker,
  manifest.action.default_popup,
  manifest.options_page,
  ...Object.values(manifest.icons),
  ...Object.values(manifest.action.default_icon),
];
for (const path of new Set(requiredFiles)) {
  if (!statSync(resolve(distDir, path), { throwIfNoEntry: false })?.isFile())
    throw new Error(`dist/${path} not found. Run \`bun run build\` before packing.`);
}
if (!isDeepStrictEqual(readJson('dist/manifest.json'), manifest))
  throw new Error('dist/manifest.json is out of date. Run `bun run build` before packing.');

const zipName = `ghc-${pkg.version}.zip`;
const zipPath = resolve(root, zipName);
const tempDir = mkdtempSync(resolve(root, '.ghc-pack-'));
try {
  const staged = resolve(tempDir, zipName);
  execFileSync('zip', ['-r', '-q', staged, '.'], { cwd: distDir, stdio: 'inherit' });
  renameSync(staged, zipPath);
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
console.log(`Packed ${zipName} (${(statSync(zipPath).size / 1024).toFixed(1)} KB)`);
