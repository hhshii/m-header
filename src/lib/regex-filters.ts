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
  const checks = state.groups.flatMap((group) => {
    if (!group.enabled) return [];

    return [
      ...collectGroupRegexPatterns(group.filters).map((pattern) => ({
        pattern,
        item: 'URL filter',
        requireCapturing: false,
      })),
      ...group.redirects
        .filter((redirect) => redirect.enabled && redirect.sourceType === 'regex')
        .map((redirect) => ({
          pattern: (redirect.sourcePattern || '').trim(),
          item: 'redirect',
          requireCapturing: true,
        }))
        .filter((entry) => entry.pattern.length > 0),
    ];
  });

  for (const { pattern, item, requireCapturing } of checks) {
    const result = await isRegexSupported({
      regex: pattern,
      isCaseSensitive: false,
      ...(requireCapturing ? { requireCapturing: true } : {}),
    });
    if (!result.isSupported) {
      if (result.reason === 'memoryLimitExceeded') {
        return `${item} regex exceeds Chrome's 2KB complexity limit. Simplify the pattern or split it into smaller filters.`;
      }
      return `${item} regex is not supported by Chrome: ${result.reason || 'unsupported RE2 syntax'}`;
    }
  }

  return undefined;
}
