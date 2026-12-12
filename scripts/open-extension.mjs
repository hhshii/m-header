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

const testBrowser =
  process.env.GHC_CHROME_APP?.trim() ||
  ['/Applications/Google Chrome for Testing.app', '/Applications/Chromium.app'].find((path) =>
    existsSync(path),
  );
// Branded Chrome 137+ ignores --load-extension.
if (!testBrowser) {
  console.log(
    `In Google Chrome, enable Developer mode and use Load unpacked to select ${distDir}.`,
  );
}
mkdirSync(profileDir, { recursive: true });
spawn(
  'open',
  [
    '-na',
    testBrowser || 'Google Chrome',
    '--args',
    `--user-data-dir=${profileDir}`,
    ...(testBrowser
      ? [`--disable-extensions-except=${distDir}`, `--load-extension=${distDir}`]
      : []),
    'chrome://extensions/',
  ],
  { stdio: 'inherit' },
).on('exit', (code) => code && process.exit(code));
