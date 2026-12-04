# AGENTS.md

- Use `bun` exclusively (`bun install --frozen-lockfile`, `bun run check && bun run test && bun run build`).
- Chrome `declarativeNetRequest` `regexFilter` uses Google RE2 (ASCII-only, no lookarounds or backreferences) with a ~2KB per-rule memory limit and 1000 regex-rule quota; never blindly concatenate regex filters without `isRegexSupported` chunking (`src/lib/regex-filters.ts`).
- Release Please manages versions and Chrome Web Store publishing: use Conventional Commits on `main`, and do not manually bump versions or manually publish unless explicitly requested.
