import { describe, expect, it, vi } from 'vitest';
import {
  collectGroupRegexPatterns,
  combineRegexPatterns,
  resolveRegexFilterChunks,
  resolveRegexFiltersByGroup,
  validateChromeRegexes,
  type RegexSupportChecker,
} from './regex-filters';
import { DEFAULT_RESOURCE_TYPES } from './resource-types';
import type { HeaderGroup, HeaderState } from './types';

describe('combineRegexPatterns', () => {
  it('returns single pattern unchanged and joins multiple patterns with non-capturing groups', () => {
    expect(combineRegexPatterns([])).toBe('');
    expect(combineRegexPatterns(['^https://a\\.example/'])).toBe('^https://a\\.example/');
    expect(combineRegexPatterns(['^https://a\\.example/', '^https://b\\.example/'])).toBe(
      '(?:^https://a\\.example/)|(?:^https://b\\.example/)',
    );
  });
});

describe('collectGroupRegexPatterns', () => {
  it('collects enabled explicit and legacy regex filters in order without duplicates', () => {
    expect(
      collectGroupRegexPatterns([
        { id: 'f1', enabled: true, pattern: ' ^https://a\\.example/ ', matchType: 'regex' },
        { id: 'f2', enabled: false, pattern: '^https://disabled\\.example/', matchType: 'regex' },
        { id: 'f3', enabled: true, pattern: 'example.com/api', matchType: 'contains' },
        { id: 'f4', enabled: true, pattern: '^https://legacy\\.example/' },
        { id: 'f5', enabled: true, pattern: '^https://a\\.example/', matchType: 'regex' },
      ]),
    ).toEqual(['^https://a\\.example/', '^https://legacy\\.example/']);
  });
});

describe('resolveRegexFilterChunks', () => {
  it('combines all patterns into one chunk when Chrome supports the merged regex', async () => {
    const checker = vi.fn<RegexSupportChecker>().mockResolvedValue({ isSupported: true });

    const chunks = await resolveRegexFilterChunks(
      ['^https://a\\.example/', '^https://b\\.example/', '^https://c\\.example/'],
      checker,
    );

    expect(chunks).toEqual([
      '(?:^https://a\\.example/)|(?:^https://b\\.example/)|(?:^https://c\\.example/)',
    ]);
  });

  it('splits regex filters into multiple chunks when adding a 3rd regex exceeds the 2KB limit', async () => {
    const p1 = '^https?://(?:[^/]+\\.)?alpha\\.example\\.com(?::[0-9]+)?(?:/|$)';
    const p2 = '^https?://(?:[^/]+\\.)?beta\\.example\\.com(?::[0-9]+)?(?:/|$)';
    const p3 = '^https?://(?:[^/]+\\.)?gamma\\.example\\.com(?::[0-9]+)?(?:/|$)';
    const p4 = '^https?://(?:[^/]+\\.)?delta\\.example\\.com(?::[0-9]+)?(?:/|$)';

    const checker = vi.fn<RegexSupportChecker>(async ({ regex }) => ({
      isSupported: regex.length <= 140,
      ...(regex.length > 140 ? { reason: 'memoryLimitExceeded' as const } : {}),
    }));

    const chunks = await resolveRegexFilterChunks([p1, p2, p3, p4], checker);

    expect(chunks).toEqual([`(?:${p1})|(?:${p2})`, `(?:${p3})|(?:${p4})`]);
  });

  it('keeps each regex in its own chunk when no two patterns can be merged', async () => {
    const checker = vi.fn<RegexSupportChecker>().mockResolvedValue({
      isSupported: false,
      reason: 'memoryLimitExceeded',
    });

    const chunks = await resolveRegexFilterChunks(['^a$', '^b$', '^c$'], checker);

    expect(chunks).toEqual(['^a$', '^b$', '^c$']);
  });
});

describe('resolveRegexFiltersByGroup', () => {
  it('resolves chunks only for enabled groups with at least two regex filters', async () => {
    const checker = vi.fn<RegexSupportChecker>(async ({ regex }) => ({
      isSupported: regex.split('|').length <= 2,
      ...(regex.split('|').length > 2 ? { reason: 'memoryLimitExceeded' as const } : {}),
    }));

    const state: HeaderState = {
      activeGroupId: 'g1',
      groups: [
        createGroup({
          id: 'g1',
          filters: [
            { id: 'f1', enabled: true, pattern: '^https://a/', matchType: 'regex' },
            { id: 'f2', enabled: true, pattern: '^https://b/', matchType: 'regex' },
            { id: 'f3', enabled: true, pattern: '^https://c/', matchType: 'regex' },
          ],
        }),
        createGroup({
          id: 'g2',
          enabled: false,
          filters: [
            { id: 'f4', enabled: true, pattern: '^https://d/', matchType: 'regex' },
            { id: 'f5', enabled: true, pattern: '^https://e/', matchType: 'regex' },
          ],
        }),
        createGroup({
          id: 'g3',
          filters: [{ id: 'f6', enabled: true, pattern: '^https://f/', matchType: 'regex' }],
        }),
      ],
    };

    const resolved = await resolveRegexFiltersByGroup(state, checker);

    expect(resolved).toEqual({
      g1: ['(?:^https://a/)|(?:^https://b/)', '^https://c/'],
    });
  });
});

describe('validateChromeRegexes', () => {
  it('skips disabled groups and reports memoryLimitExceeded clearly', async () => {
    const checker = vi.fn<RegexSupportChecker>(async ({ regex }) => {
      if (regex.includes('huge')) {
        return { isSupported: false, reason: 'memoryLimitExceeded' };
      }
      return { isSupported: true };
    });

    const state: HeaderState = {
      activeGroupId: 'g1',
      groups: [
        createGroup({
          id: 'g1',
          enabled: false,
          filters: [{ id: 'f1', enabled: true, pattern: '(?!disabled)', matchType: 'regex' }],
        }),
        createGroup({
          id: 'g2',
          enabled: true,
          filters: [{ id: 'f2', enabled: true, pattern: '^https://huge/', matchType: 'regex' }],
        }),
      ],
    };

    const error = await validateChromeRegexes(state, checker);

    expect(checker).toHaveBeenCalledTimes(1);
    expect(checker).toHaveBeenCalledWith({
      regex: '^https://huge/',
      isCaseSensitive: false,
    });
    expect(error).toContain('2KB complexity limit');
  });

  it('passes requireCapturing for regex redirects', async () => {
    const checker = vi.fn<RegexSupportChecker>().mockResolvedValue({ isSupported: true });
    const state: HeaderState = {
      activeGroupId: 'g1',
      groups: [
        createGroup({
          redirects: [
            {
              id: 'r1',
              enabled: true,
              sourcePattern: '^https://old\\.example/(.*)$',
              sourceType: 'regex',
              targetUrl: 'https://new.example/\\1',
            },
          ],
        }),
      ],
    };

    const error = await validateChromeRegexes(state, checker);

    expect(error).toBeUndefined();
    expect(checker).toHaveBeenCalledWith({
      regex: '^https://old\\.example/(.*)$',
      isCaseSensitive: false,
      requireCapturing: true,
    });
  });

  it('runs unique regex checks in parallel and deduplicates identical (pattern, requireCapturing) pairs', async () => {
    let activeCalls = 0;
    let peakConcurrency = 0;
    const checker = vi.fn<RegexSupportChecker>(async () => {
      activeCalls += 1;
      peakConcurrency = Math.max(peakConcurrency, activeCalls);
      await Promise.resolve();
      activeCalls -= 1;
      return { isSupported: true };
    });

    const state: HeaderState = {
      activeGroupId: 'g1',
      groups: [
        createGroup({
          id: 'g1',
          filters: [
            { id: 'f1', enabled: true, pattern: '^https://shared\\.example/', matchType: 'regex' },
            { id: 'f2', enabled: true, pattern: '^https://alpha\\.example/', matchType: 'regex' },
          ],
          redirects: [
            {
              id: 'r1',
              enabled: true,
              sourcePattern: '^https://shared\\.example/',
              sourceType: 'regex',
              targetUrl: 'https://dest.example/',
            },
          ],
        }),
        createGroup({
          id: 'g2',
          filters: [
            { id: 'f3', enabled: true, pattern: '^https://shared\\.example/', matchType: 'regex' },
          ],
          redirects: [
            {
              id: 'r2',
              enabled: true,
              sourcePattern: '^https://shared\\.example/',
              sourceType: 'regex',
              targetUrl: 'https://dest2.example/',
            },
          ],
        }),
      ],
    };

    const error = await validateChromeRegexes(state, checker);

    expect(error).toBeUndefined();
    // 3 unique (pattern, requireCapturing) pairs:
    // (shared, false), (alpha, false), (shared, true)
    expect(checker).toHaveBeenCalledTimes(3);
    expect(peakConcurrency).toBe(3);
  });
});

function createGroup(overrides: Partial<HeaderGroup> = {}): HeaderGroup {
  return {
    id: 'g1',
    name: 'Profile 1',
    enabled: true,
    requestHeaders: [],
    responseHeaders: [],
    filters: [],
    redirects: [],
    resourceTypes: DEFAULT_RESOURCE_TYPES,
    ...overrides,
  };
}
