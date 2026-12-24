import {
  isProfileEnabled,
  type FilterMatchType,
  type HeaderState,
  type UrlFilter,
  type UrlRedirect,
} from './types';
import { splitUrlFilter } from './url-patterns';

export const usesRegexSubstitution = (redirect: UrlRedirect): boolean =>
  redirect.sourceType === 'regex' || /\\[0-9]/.test(redirect.targetUrl);

export type RegexSupportChecker = (
  options: chrome.declarativeNetRequest.RegexOptions,
) => Promise<chrome.declarativeNetRequest.IsRegexSupportedResult>;

// Chrome lowercases the whole pattern of a case-insensitive regex rule, which turns \S into \s
// and breaks (?P<name>). Keep the pattern intact and let RE2 ignore case instead.
export const toChromeRegex = (pattern: string): string => `(?i)${pattern}`;

const checkRegex = (isRegexSupported: RegexSupportChecker, pattern: string, capturing = false) =>
  isRegexSupported({
    regex: toChromeRegex(pattern),
    isCaseSensitive: true,
    ...(capturing ? { requireCapturing: true } : {}),
  });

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

// Chrome applies all matching append rules. Use one checked alternative for the
// whole profile when possible, without changing redirect capture groups.
export async function resolveAppendRegexes(
  state: HeaderState,
  isRegexSupported: RegexSupportChecker,
): Promise<Record<string, string>> {
  const entries = await Promise.all(
    state.groups.map(async (group) => {
      if (!isProfileEnabled(group, Date.now()) || group.filters.length < 2) return;
      const rows = [
        group.requestHeaders,
        group.responseHeaders,
        group.requestCookies,
        group.responseCookies,
      ];
      if (!rows.some((list) => list?.some((row) => row.enabled && row.operation === 'append')))
        return;
      const filters = group.filters.filter((f) => f.enabled && f.pattern.trim());
      if (filters.length < 2 || filters.every((f) => isRegexFilterTarget(f.pattern, f.matchType)))
        return;
      const patterns = filters.map((f) => {
        const pattern = f.pattern.trim();
        if (isRegexFilterTarget(pattern, f.matchType)) return pattern;
        const { prefix, parts, suffix } = splitUrlFilter(pattern);
        return prefix + parts.join('.*') + suffix;
      });
      const regex = combineRegexPatterns([...new Set(patterns)]);
      const support = await checkRegex(isRegexSupported, regex);
      if (support.isSupported) return [group.id, regex] as const;
    }),
  );
  return Object.fromEntries(entries.filter((entry) => entry !== undefined));
}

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
    const support = await checkRegex(isRegexSupported, candidate);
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
      const patterns = isProfileEnabled(g, Date.now()) ? collectGroupRegexPatterns(g.filters) : [];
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
    if (!isProfileEnabled(g, Date.now())) continue;
    const needCapture = g.redirects.some(
      (r) => r.enabled && !r.sourcePattern?.trim() && usesRegexSubstitution(r),
    );
    for (const p of collectGroupRegexPatterns(g.filters)) add(p, 'URL filter', needCapture);
    for (const r of g.redirects) {
      const source = r.sourcePattern?.trim();
      if (r.enabled && source && isRegexFilterTarget(source, r.sourceType)) {
        add(source, 'redirect', usesRegexSubstitution(r));
      }
    }
  }
  if (!checks.length) return undefined;

  const results = await Promise.all(
    checks.map(async (check) => ({
      check,
      result: await checkRegex(isRegexSupported, check.pattern, check.requireCapturing),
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
