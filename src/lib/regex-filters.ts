import type { FilterMatchType, HeaderState, UrlFilter } from './types';

export type RegexSupportChecker = (
  options: chrome.declarativeNetRequest.RegexOptions,
) => Promise<chrome.declarativeNetRequest.IsRegexSupportedResult>;

export function isRegexFilterTarget(pattern: string, matchType?: FilterMatchType): boolean {
  const normalized = pattern.trim();
  return (
    Boolean(normalized) && (matchType === 'regex' || (!matchType && normalized.startsWith('^')))
  );
}

export const combineRegexPatterns = (patterns: string[]): string =>
  patterns.length <= 1 ? (patterns[0] ?? '') : patterns.map((p) => `(?:${p})`).join('|');

export const collectGroupRegexPatterns = (filters: UrlFilter[]): string[] => [
  ...new Set(
    filters
      .filter((f) => f.enabled && isRegexFilterTarget(f.pattern, f.matchType))
      .map((f) => f.pattern.trim()),
  ),
];

export async function resolveRegexFilterChunks(
  patterns: string[],
  isRegexSupported: RegexSupportChecker,
): Promise<string[]> {
  const unique = [...new Set(patterns.map((p) => p.trim()).filter(Boolean))];
  if (unique.length <= 1) return unique;

  const chunks: string[] = [];
  let current = [unique[0]];
  for (const pattern of unique.slice(1)) {
    const candidate = combineRegexPatterns([...current, pattern]);
    const support = await isRegexSupported({ regex: candidate, isCaseSensitive: false });
    if (support.isSupported) current.push(pattern);
    else {
      chunks.push(combineRegexPatterns(current));
      current = [pattern];
    }
  }
  chunks.push(combineRegexPatterns(current));
  return chunks;
}

export async function resolveRegexFiltersByGroup(
  state: HeaderState,
  isRegexSupported: RegexSupportChecker,
): Promise<Record<string, string[]>> {
  const entries = await Promise.all(
    state.groups.map(async (g) => {
      const patterns = g.enabled ? collectGroupRegexPatterns(g.filters) : [];
      return patterns.length >= 2
        ? ([g.id, await resolveRegexFilterChunks(patterns, isRegexSupported)] as const)
        : undefined;
    }),
  );
  return Object.fromEntries(entries.filter((e): e is readonly [string, string[]] => Boolean(e)));
}

export async function validateChromeRegexes(
  state: HeaderState,
  isRegexSupported: RegexSupportChecker,
): Promise<string | undefined> {
  const checks: Array<{ pattern: string; item: string; requireCapturing: boolean }> = [];
  const seen = new Set<string>();
  const add = (pattern: string, item: string, requireCapturing: boolean) => {
    const key = `${requireCapturing ? '1' : '0'}:${pattern}`;
    if (!pattern || seen.has(key)) return;
    seen.add(key);
    checks.push({ pattern, item, requireCapturing });
  };

  for (const g of state.groups) {
    if (!g.enabled) continue;
    const needCapture = g.redirects.some(
      (r) =>
        r.enabled &&
        !r.sourcePattern?.trim() &&
        (r.sourceType === 'regex' || /\\[0-9]/.test(r.targetUrl)),
    );
    for (const p of collectGroupRegexPatterns(g.filters)) add(p, 'URL filter', needCapture);
    for (const r of g.redirects) {
      if (r.enabled && r.sourceType === 'regex')
        add((r.sourcePattern || '').trim(), 'redirect', true);
    }
  }
  if (!checks.length) return undefined;

  const results = await Promise.all(
    checks.map(async (check) => ({
      check,
      result: await isRegexSupported({
        regex: check.pattern,
        isCaseSensitive: false,
        ...(check.requireCapturing ? { requireCapturing: true } : {}),
      }),
    })),
  );
  for (const { check, result } of results) {
    if (!result.isSupported) {
      return result.reason === 'memoryLimitExceeded'
        ? `${check.item} regex exceeds Chrome's 2KB complexity limit. Simplify the pattern or split it into smaller filters.`
        : `${check.item} regex is not supported by Chrome: ${result.reason || 'unsupported RE2 syntax'}`;
    }
  }
  return undefined;
}
