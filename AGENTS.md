# AGENTS.md

Guidance for AI coding agents working in `m-header` (**GHC — Global Header Control**), a Chrome Manifest V3 extension built with Svelte 5, TypeScript, Tailwind CSS v4, and Vite Plus.

## Package Manager & Toolchain

- **Use Bun exclusively** (`bun install --frozen-lockfile`, `bun run ...`). Do not run `npm`, `pnpm`, or `yarn` to avoid conflicting lockfiles or `node_modules` layouts.
- **TypeScript 6 + 7 split & `tsrs`**: Full Svelte + TS type checking uses TypeScript 7 via `@typescript/native` (`svelte-check --tsconfig ./tsconfig.json --tsgo`), while `typescript` stays on `~6.0.3` for `svelte-check` compiler API compatibility. Type-aware linting in `vp check` (`lint.options.typeAware: true`) is powered by `tsrs` (`tsrs-lint` bundled with `vite-plus`); keep `lint.options.typeCheck` off because `tsrs` does not run `svelte2tsx`. Keep both TypeScript versions when upgrading dependencies.
- Never commit generated artifacts (`dist/`, `ghc-*.zip`, `.chrome-profile/`).

## Key Paths

- `public/manifest.json` — MV3 manifest, permissions, popup/options/service worker declarations.
- `src/background.ts` — Service worker: validates rules, resolves tab/regex context, syncs DNR dynamic & session rules, manages auto-off alarms and draft promotion.
- `src/lib/dnr.ts` — Compiles enabled profiles into `chrome.declarativeNetRequest.Rule[]`.
- `src/lib/regex-filters.ts` — Validates RE2 regexes via `chrome.declarativeNetRequest.isRegexSupported` and greedily chunks multiple regex URL filters so no merged `regexFilter` exceeds Chrome's 2KB RE2 memory limit.
- `src/lib/validation.ts` — Client-side row-level validation (keep in sync with `dnr.ts` usability checks).
- `src/lib/storage.ts` — `chrome.storage.local` / `chrome.storage.sync` persistence, draft handling, and state normalization.
- `src/components/mod-header/` — Shared Svelte 5 editor UI for Popup and Options surfaces.
- `scripts/pack-extension.mjs` — Verifies version parity (`package.json` vs `public/manifest.json` vs optional tag) and builds `ghc-<version>.zip` from `dist/`.
- `scripts/publish-cws.mjs` — Zero-dependency Chrome Web Store API v2 uploader/publisher (OIDC access token primary, Service Account JSON fallback).

## Commands

```bash
bun run check   # oxfmt + oxlint (vp check) + svelte-check --tsgo
bun run test    # Vitest unit tests (vp test --run)
bun run build   # Production extension build into dist/
bun run pack    # Verify version parity and zip dist/ into ghc-<version>.zip
bun run dev     # Vite dev server for quick UI preview (no chrome.* APIs)
bun run dev:ext # Watch-build dist/ for real Chrome extension debugging
```

Run `bun run check && bun run test && bun run build` before committing changes.

## Extension & DNR Rules

- Chrome `declarativeNetRequest` `regexFilter` uses **Google RE2** (ASCII-only, no lookarounds or backreferences) with a **~2KB per-rule memory limit** and a **1000 regex-rule quota**.
- Do not blindly concatenate all regex URL filters into a single pattern without `resolveRegexFiltersByGroup` / `isRegexSupported` chunking.
- When adding persisted profile fields, update `src/lib/types.ts`, `src/lib/storage.ts`, `src/lib/validation.ts`, `src/lib/portable-state.ts`, `src/lib/dnr.ts`, and their tests together.
- Overlay components (`bits-ui` Dialog/Select/DropdownMenu/ContextMenu) use native CSS `@starting-style` for enter transitions (not `data-starting-style`).

## Release Workflow

Releases are automated via **Release Please + GitHub OIDC (Workload Identity Federation) + Chrome Web Store API v2** in `.github/workflows/release.yml`:

1. **Use Conventional Commits** on `main` so Release Please computes semver bumps and `CHANGELOG.md` entries automatically:
   - `fix:` → patch bump (`0.3.2` → `0.3.3`)
   - `feat:` → minor bump (`0.3.2` → `0.4.0`)
   - `feat!:` / `fix!:` or `BREAKING CHANGE:` footer → major bump
   - `chore:`, `docs:`, `ci:`, `refactor:` → no version bump on their own
2. **Do not manually bump versions** in `package.json`, `public/manifest.json`, or `.release-please-manifest.json` unless explicitly asked — Release Please keeps all three in sync via `release-please-config.json` (`extra-files` updates `public/manifest.json` `$.version`).
3. **Do not manually package/upload releases** unless explicitly requested; merging the Release Please PR is the single release trigger.
4. **Publishing flow**:
   - Pushing to `main` runs the `release-please` job to open/update a Release PR.
   - Merging the Release PR creates the `vX.Y.Z` tag and GitHub Release, then triggers the `publish` job in the same workflow.
   - The `publish` job runs `check` → `test` → `build` → `pack`, attaches `ghc-<version>.zip` to the GitHub Release, exchanges GitHub OIDC for a short-lived Google access token via `google-github-actions/auth@v3`, and publishes to Chrome Web Store via `scripts/publish-cws.mjs`.
   - Manual releases are also supported via `workflow_dispatch` (`publish`, `staged`, `upload-only`, `github-only`) or pushing a matching `v*` tag.
5. **Keyless auth**: Store `CWS_WIF_PROVIDER`, `CWS_SERVICE_ACCOUNT`, `CWS_PUBLISHER_ID`, and `CWS_EXTENSION_ID` as GitHub **Repository Variables** (never long-lived private keys or refresh tokens in Secrets).
