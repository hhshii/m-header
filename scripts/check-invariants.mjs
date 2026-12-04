import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const SRC_DIR = resolve(ROOT, 'src');
const failures = [];

function readText(relPath) {
  return readFileSync(resolve(ROOT, relPath), 'utf8');
}

function readJson(relPath) {
  return JSON.parse(readText(relPath));
}

function assert(condition, message) {
  if (!condition) failures.push(message);
}

function walkFiles(dir, exts) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      results.push(full);
    }
  }
  return results;
}

// 1. Toolchain, Bun-only lockfile, TS 6+7 split, and tsrs config
const pkg = readJson('package.json');
const manifest = readJson('public/manifest.json');
const rpManifest = readJson('.release-please-manifest.json');
const viteConfig = readText('vite.config.ts');

assert(
  (pkg.packageManager ?? '').startsWith('bun@'),
  'package.json must pin packageManager to bun@*',
);
assert(Boolean(pkg.engines?.bun), 'package.json must declare engines.bun');
for (const lockfile of ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock']) {
  assert(
    !existsSync(resolve(ROOT, lockfile)),
    `Foreign lockfile ${lockfile} is forbidden; use Bun exclusively`,
  );
}
assert(
  /^~?6\.0\./.test(pkg.devDependencies?.typescript ?? ''),
  'devDependencies.typescript must stay on ~6.0.x for svelte-check compiler API compatibility',
);
assert(
  /^npm:typescript@\^?7\./.test(pkg.devDependencies?.['@typescript/native'] ?? ''),
  'devDependencies["@typescript/native"] must track npm:typescript@^7.x',
);
assert(
  pkg.scripts?.check?.includes('svelte-check --tsconfig ./tsconfig.json --tsgo'),
  'package.json scripts.check must run svelte-check --tsconfig ./tsconfig.json --tsgo',
);
assert(
  viteConfig.includes('typeAware: true'),
  'vite.config.ts must keep lint.options.typeAware: true',
);
assert(
  !/typeCheck:\s*true/.test(viteConfig),
  'vite.config.ts must keep lint.options.typeCheck off (tsrs does not run svelte2tsx)',
);

// 2. Version parity & manifest entry wiring
assert(
  pkg.version === manifest.version && pkg.version === rpManifest['.'],
  `Version mismatch: package.json=${pkg.version}, manifest.json=${manifest.version}, .release-please-manifest.json=${rpManifest['.']}`,
);
assert(manifest.manifest_version === 3, 'public/manifest.json must be Manifest V3');
assert(
  manifest.background?.service_worker === 'assets/background.js',
  'public/manifest.json service_worker must be assets/background.js',
);
assert(
  manifest.action?.default_popup === 'popup.html' && manifest.options_page === 'options.html',
  'public/manifest.json popup/options paths must match popup.html and options.html',
);

// 3. Generated artifacts excluded & bloated packages banned
const gitignoreLines = readText('.gitignore')
  .split(/\r?\n/)
  .map((line) => line.trim());
for (const required of ['dist/', 'ghc-*.zip', '.chrome-profile/', 'node_modules/']) {
  assert(gitignoreLines.includes(required), `.gitignore must exclude ${required}`);
}
const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
for (const forbidden of ['lucide-svelte', 'tailwind-variants', 'tailwind-merge']) {
  assert(!(forbidden in allDeps), `Forbidden dependency ${forbidden} found in package.json`);
}

// 4. DNR background & editor RE2 validation + chunking wiring
const background = readText('src/background.ts');
const editorSession = readText('src/components/mod-header/editor-session.svelte.ts');
assert(
  background.includes('validateChromeRegexes') && background.includes('resolveRegexFiltersByGroup'),
  'src/background.ts must validate and chunk DNR regex filters via regex-filters.ts',
);
assert(
  editorSession.includes('resolveRegexFiltersByGroup'),
  'src/components/mod-header/editor-session.svelte.ts must resolve chunked DNR regex filters consistently with background.ts',
);

// 5. CSS & Svelte overlay / styling / composition hygiene
const indexCss = readText('src/index.css');
assert(
  indexCss.includes("@import 'tailwindcss' source('../src');"),
  'src/index.css must scope Tailwind scanning to source("../src") so markdown docs cannot bloat production CSS',
);
assert(indexCss.includes('@starting-style'), 'src/index.css must use native CSS @starting-style');
assert(
  !indexCss.includes('data-starting-style'),
  'src/index.css must not use data-starting-style (use native @starting-style)',
);
assert(
  !/transition:\s*all\b|\btransition-all\b/.test(indexCss),
  'src/index.css must not use transition: all / transition-all',
);

for (const file of walkFiles(SRC_DIR, ['.svelte'])) {
  const rel = relative(ROOT, file);
  const content = readFileSync(file, 'utf8');
  assert(
    !content.includes('data-starting-style'),
    `${rel}: use @starting-style, not data-starting-style`,
  );
  assert(!/\btransition-all\b/.test(content), `${rel}: avoid transition-all; specify properties`);
}

const rawPaletteColor =
  /\b(?:bg|text|border)-(?:red|blue|green|emerald|gray|slate|zinc|yellow|amber|purple|pink|indigo)-[0-9]{2,3}\b/;
for (const file of walkFiles(resolve(SRC_DIR, 'components/mod-header'), ['.svelte'])) {
  const rel = relative(ROOT, file);
  const content = readFileSync(file, 'utf8');
  assert(!/\bspace-[xy]-[0-9]/.test(content), `${rel}: use flex/grid gap-* instead of space-x/y-*`);
  assert(
    !rawPaletteColor.test(content),
    `${rel}: use semantic design tokens instead of raw palette colors`,
  );
  assert(
    !/\bdark:/.test(content),
    `${rel}: use semantic CSS tokens instead of manual dark: overrides`,
  );

  if (content.includes('<Dialog.Content')) {
    assert(
      content.includes('<Dialog.Title'),
      `${rel}: Dialog.Content requires Dialog.Title for a11y`,
    );
  }
  if (content.includes('<DropdownMenu.Content')) {
    assert(
      content.includes('<DropdownMenu.Group'),
      `${rel}: DropdownMenu items must be inside DropdownMenu.Group`,
    );
  }
  if (content.includes('<ContextMenu.Content')) {
    assert(
      content.includes('<ContextMenu.Group'),
      `${rel}: ContextMenu items must be inside ContextMenu.Group`,
    );
  }
  if (content.includes('<Tabs.Trigger')) {
    assert(content.includes('<Tabs.List'), `${rel}: Tabs.Trigger must sit inside Tabs.List`);
  }
}

assert(
  readText('src/components/ui/Select.svelte').includes('<Select.Group'),
  'src/components/ui/Select.svelte must wrap Select.Item in Select.Group',
);

if (failures.length > 0) {
  console.error(`Repository invariant check failed (${failures.length}):`);
  for (const failure of failures) {
    console.error(`  - ${failure}`);
  }
  process.exit(1);
}

console.log('pass: Repository invariants verified.');
