import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const distDir = resolve(root, 'dist');
const profileDir = resolve(root, '.chrome-profile');

if (!existsSync(resolve(distDir, 'manifest.json'))) {
  console.error('dist/manifest.json was not found. Run `bun run build` first.');
  process.exit(1);
}

mkdirSync(profileDir, { recursive: true });
spawn(
  'open',
  [
    '-na',
    'Google Chrome',
    '--args',
    `--user-data-dir=${profileDir}`,
    `--disable-extensions-except=${distDir}`,
    `--load-extension=${distDir}`,
    'chrome://extensions/',
  ],
  { stdio: 'inherit' },
).on('exit', (code) => code && process.exit(code));
