import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const SRC_DIR = resolve(ROOT, 'src');
const failures = [];

const readText = (relPath) => readFileSync(resolve(ROOT, relPath), 'utf8');
const readJson = (relPath) => JSON.parse(readText(relPath));
const check = (cond, msg) => !cond && failures.push(msg);
const walk = (dir, ext) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(ext))
    .map((e) => join(e.parentPath ?? e.path, e.name));

const pkg = readJson('package.json');
const manifest = readJson('public/manifest.json');
const rpManifest = readJson('.release-please-manifest.json');
const viteConfig = readText('vite.config.ts');
const gitignore = new Set(
  readText('.gitignore')
    .split(/\r?\n/)
    .map((l) => l.trim()),
);
const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
const background = readText('src/background.ts');
const editorSession = readText('src/components/mod-header/editor-session.svelte.ts');
const indexCss = readText('src/index.css');

const checks = [
  [(pkg.packageManager ?? '').startsWith('bun@'), 'package.json must pin packageManager to bun@*'],
  [Boolean(pkg.engines?.bun), 'package.json must declare engines.bun'],
  [
    /^~?6\.0\./.test(pkg.devDependencies?.typescript ?? ''),
    'devDependencies.typescript must stay on ~6.0.x for svelte-check compiler API compatibility',
  ],
  [
    /^npm:typescript@\^?7\./.test(pkg.devDependencies?.['@typescript/native'] ?? ''),
    'devDependencies["@typescript/native"] must track npm:typescript@^7.x',
  ],
  [
    pkg.scripts?.check?.includes('svelte-check --tsconfig ./tsconfig.json --tsgo'),
    'package.json scripts.check must run svelte-check --tsconfig ./tsconfig.json --tsgo',
  ],
  [viteConfig.includes('typeAware: true'), 'vite.config.ts must keep lint.options.typeAware: true'],
  [
    !/typeCheck:\s*true/.test(viteConfig),
    'vite.config.ts must keep lint.options.typeCheck off (tsrs does not run svelte2tsx)',
  ],
  [
    pkg.version === manifest.version && pkg.version === rpManifest['.'],
    `Version mismatch: package.json=${pkg.version}, manifest.json=${manifest.version}, .release-please-manifest.json=${rpManifest['.']}`,
  ],
  [manifest.manifest_version === 3, 'public/manifest.json must be Manifest V3'],
  [
    manifest.background?.service_worker === 'assets/background.js',
    'public/manifest.json service_worker must be assets/background.js',
  ],
  [
    manifest.action?.default_popup === 'popup.html' && manifest.options_page === 'options.html',
    'public/manifest.json popup/options paths must match popup.html and options.html',
  ],
  [
    background.includes('validateChromeRegexes') &&
      background.includes('resolveRegexFiltersByGroup'),
    'src/background.ts must validate and chunk DNR regex filters via regex-filters.ts',
  ],
  [
    editorSession.includes('resolveRegexFiltersByGroup'),
    'src/components/mod-header/editor-session.svelte.ts must resolve chunked DNR regex filters consistently with background.ts',
  ],
  [
    indexCss.includes("@import 'tailwindcss' source('../src');"),
    'src/index.css must scope Tailwind scanning to source("../src") so markdown docs cannot bloat production CSS',
  ],
  [indexCss.includes('@starting-style'), 'src/index.css must use native CSS @starting-style'],
  [
    !indexCss.includes('data-starting-style'),
    'src/index.css must not use data-starting-style (use native @starting-style)',
  ],
  [
    !/transition:\s*all\b|\btransition-all\b/.test(indexCss),
    'src/index.css must not use transition: all / transition-all',
  ],
  [
    readText('src/components/ui/Select.svelte').includes('<Select.Group'),
    'src/components/ui/Select.svelte must wrap Select.Item in Select.Group',
  ],
];
for (const [cond, msg] of checks) check(cond, msg);
for (const f of ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock']) {
  check(!existsSync(resolve(ROOT, f)), `Foreign lockfile ${f} is forbidden; use Bun exclusively`);
}
for (const req of ['dist/', 'ghc-*.zip', '.chrome-profile/', 'node_modules/']) {
  check(gitignore.has(req), `.gitignore must exclude ${req}`);
}
for (const dep of ['lucide-svelte', 'tailwind-variants', 'tailwind-merge']) {
  check(!(dep in allDeps), `Forbidden dependency ${dep} found in package.json`);
}

const rawPalette =
  /\b(?:bg|text|border)-(?:red|blue|green|emerald|gray|slate|zinc|yellow|amber|purple|pink|indigo)-[0-9]{2,3}\b/;
const pairs = [
  ['<Dialog.Content', '<Dialog.Title', 'Dialog.Content requires Dialog.Title for a11y'],
  [
    '<DropdownMenu.Content',
    '<DropdownMenu.Group',
    'DropdownMenu items must be inside DropdownMenu.Group',
  ],
  [
    '<ContextMenu.Content',
    '<ContextMenu.Group',
    'ContextMenu items must be inside ContextMenu.Group',
  ],
  ['<Tabs.Trigger', '<Tabs.List', 'Tabs.Trigger must sit inside Tabs.List'],
];

for (const file of walk(SRC_DIR, '.svelte')) {
  const rel = relative(ROOT, file);
  const content = readFileSync(file, 'utf8');
  check(
    !content.includes('data-starting-style'),
    `${rel}: use @starting-style, not data-starting-style`,
  );
  check(!/\btransition-all\b/.test(content), `${rel}: avoid transition-all; specify properties`);
  if (!rel.startsWith('src/components/mod-header/')) continue;
  check(!/\bspace-[xy]-[0-9]/.test(content), `${rel}: use flex/grid gap-* instead of space-x/y-*`);
  check(
    !rawPalette.test(content),
    `${rel}: use semantic design tokens instead of raw palette colors`,
  );
  check(
    !/\bdark:/.test(content),
    `${rel}: use semantic CSS tokens instead of manual dark: overrides`,
  );
  for (const [trigger, required, msg] of pairs) {
    if (content.includes(trigger)) check(content.includes(required), `${rel}: ${msg}`);
  }
}

if (failures.length) {
  console.error(`Repository invariant check failed (${failures.length}):`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('pass: Repository invariants verified.');
