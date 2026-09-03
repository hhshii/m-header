import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const distDir = resolve(root, 'dist');
const manifestPath = resolve(distDir, 'manifest.json');
const profileDir = resolve(root, '.chrome-profile');

if (!existsSync(manifestPath)) {
  console.error('dist/manifest.json was not found. Run `bun run build` first.');
  process.exit(1);
}

await mkdir(profileDir, { recursive: true });

const args = [
  '-na',
  'Google Chrome',
  '--args',
  `--user-data-dir=${profileDir}`,
  `--disable-extensions-except=${distDir}`,
  `--load-extension=${distDir}`,
  'chrome://extensions/',
];

const child = spawn('open', args, {
  stdio: 'inherit',
});

child.on('exit', (code) => {
  if (code && code !== 0) {
    process.exit(code);
  }
});
