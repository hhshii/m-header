import type { FilterMatchType, HeaderState, UrlFilter } from './types';

export type RegexSupportChecker = (
  options: chrome.declarativeNetRequest.RegexOptions,
) => Promise<chrome.declarativeNetRequest.IsRegexSupportedResult>;

export function isRegexFilterTarget(pattern: string, matchType?: FilterMatchType): boolean {
  const normalized = pattern.trim();
  if (!normalized) return false;
  return matchType === 'regex' || (!matchType && normalized.startsWith('^'));
}

export function combineRegexPatterns(patterns: string[]): string {
  if (patterns.length === 0) return '';
  if (patterns.length === 1) return patterns[0];
  return patterns.map((pattern) => `(?:${pattern})`).join('|');
}

export function collectGroupRegexPatterns(filters: UrlFilter[]): string[] {
  const patterns: string[] = [];
  const seen = new Set<string>();

  for (const filter of filters) {
    if (!filter.enabled) continue;
    const normalized = filter.pattern.trim();
    if (!isRegexFilterTarget(normalized, filter.matchType)) continue;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    patterns.push(normalized);
  }

  return patterns;
}

export async function resolveRegexFilterChunks(
  patterns: string[],
  isRegexSupported: RegexSupportChecker,
): Promise<string[]> {
  const unique = [...new Set(patterns.map((pattern) => pattern.trim()).filter(Boolean))];
  if (unique.length <= 1) return unique;

  const chunks: string[] = [];
  let current: string[] = [unique[0]];

  for (let index = 1; index < unique.length; index += 1) {
    const pattern = unique[index];
    const candidate = combineRegexPatterns([...current, pattern]);
    const support = await isRegexSupported({
      regex: candidate,
      isCaseSensitive: false,
    });

    if (support.isSupported) {
      current.push(pattern);
    } else {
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
    state.groups.map(async (group) => {
      if (!group.enabled) return [group.id, undefined] as const;

      const patterns = collectGroupRegexPatterns(group.filters);
      if (patterns.length < 2) return [group.id, undefined] as const;

      const chunks = await resolveRegexFilterChunks(patterns, isRegexSupported);
      return [group.id, chunks] as const;
    }),
  );

  return Object.fromEntries(
    entries.filter((entry): entry is readonly [string, string[]] => entry[1] !== undefined),
  );
}

export async function validateChromeRegexes(
  state: HeaderState,
  isRegexSupported: RegexSupportChecker,
): Promise<string | undefined> {
  const uniqueChecks: Array<{
    pattern: string;
    item: string;
    requireCapturing: boolean;
  }> = [];
  const seen = new Set<string>();

  for (const group of state.groups) {
    if (!group.enabled) continue;

    const groupRedirectsUseRegexSub = group.redirects.some(
      (redirect) =>
        redirect.enabled &&
        !redirect.sourcePattern?.trim() &&
        (redirect.sourceType === 'regex' || /\\[0-9]/.test(redirect.targetUrl)),
    );

    for (const pattern of collectGroupRegexPatterns(group.filters)) {
      const requireCapturing = groupRedirectsUseRegexSub;
      const key = `${requireCapturing ? '1' : '0'}:${pattern}`;
      if (seen.has(key)) continue;
      seen.add(key);
      uniqueChecks.push({ pattern, item: 'URL filter', requireCapturing });
    }

    for (const redirect of group.redirects) {
      if (!redirect.enabled || redirect.sourceType !== 'regex') continue;
      const pattern = (redirect.sourcePattern || '').trim();
      if (!pattern) continue;
      const key = `1:${pattern}`;
      if (seen.has(key)) continue;
      seen.add(key);
      uniqueChecks.push({ pattern, item: 'redirect', requireCapturing: true });
    }
  }

  if (uniqueChecks.length === 0) return undefined;

  const results = await Promise.all(
    uniqueChecks.map(async (check) => {
      const result = await isRegexSupported({
        regex: check.pattern,
        isCaseSensitive: false,
        ...(check.requireCapturing ? { requireCapturing: true } : {}),
      });
      return { check, result };
    }),
  );

  for (const { check, result } of results) {
    if (!result.isSupported) {
      if (result.reason === 'memoryLimitExceeded') {
        return `${check.item} regex exceeds Chrome's 2KB complexity limit. Simplify the pattern or split it into smaller filters.`;
      }
      return `${check.item} regex is not supported by Chrome: ${result.reason || 'unsupported RE2 syntax'}`;
    }
  }

  return undefined;
}
