import { describe, expect, it, vi } from 'vitest';
import {
  collectGroupRegexPatterns,
  combineRegexPatterns,
  resolveRegexFilterChunks,
  resolveRegexFiltersByGroup,
  validateChromeRegexes,
  type RegexSupportChecker,
} from './regex-filters';
import { flt, mkGroup, mkState, rdr } from './test-helpers';

describe('regex-filters', () => {
  it('checks a fitting union once and never emits an unchecked partial union', async () => {
    const patterns = Array.from({ length: 150 }, (_, i) => '^https://test/' + i);
    const accepted = new Set<string>();
    let limit = 150;
    const check = vi.fn<RegexSupportChecker>(async ({ regex }) => {
      const isSupported = regex.split('|').length <= limit;
      if (isSupported) accepted.add(regex);
      return { isSupported };
    });
    expect(await resolveRegexFilterChunks(patterns, check)).toEqual([
      combineRegexPatterns(patterns),
    ]);
    expect(check).toHaveBeenCalledOnce();
    limit = 11;
    const chunks = await resolveRegexFilterChunks(patterns, check);
    expect(chunks.every((chunk) => accepted.has('(?i)' + chunk))).toBe(true);
    expect(chunks.join('|')).toBe(combineRegexPatterns(patterns));
    expect(chunks).toHaveLength(14);
  });

  it('checks legacy caret-prefixed redirect sources with the same mode as compilation', async () => {
    const check = vi
      .fn<RegexSupportChecker>()
      .mockResolvedValue({ isSupported: false, reason: 'syntaxError' });
    const state = mkState({
      redirects: [rdr('https://new.example/\\1', { sourcePattern: '^https://old/(?!x)(.*)$' })],
    });
    expect(await validateChromeRegexes(state, check)).toContain('not supported by Chrome');
    expect(check).toHaveBeenCalledExactlyOnceWith({
      regex: '(?i)^https://old/(?!x)(.*)$',
      isCaseSensitive: true,
      requireCapturing: true,
    });
  });

  it('combines, collects, and chunks regex patterns per Chrome limits', async () => {
    expect([
      combineRegexPatterns([]),
      combineRegexPatterns(['^a']),
      combineRegexPatterns(['^a', '^b']),
    ]).toEqual(['', '^a', '(?:^a)|(?:^b)']);
    expect(
      collectGroupRegexPatterns([
        flt(' ^https://a\\.example/ ', { matchType: 'regex' }),
        flt('^https://disabled\\.example/', { id: 'f2', enabled: false, matchType: 'regex' }),
        flt('example.com/api', { id: 'f3', matchType: 'contains' }),
        flt('^https://legacy\\.example/', { id: 'f4' }),
        flt('^https://a\\.example/', { id: 'f5', matchType: 'regex' }),
      ]),
    ).toEqual(['^https://a\\.example/', '^https://legacy\\.example/']);

    const allOk = vi.fn<RegexSupportChecker>().mockResolvedValue({ isSupported: true });
    expect(await resolveRegexFilterChunks(['^a', '^b', '^c'], allOk)).toEqual([
      '(?:^a)|(?:^b)|(?:^c)',
    ]);

    const ps = ['alpha', 'beta', 'gamma', 'delta'].map(
      (n) => `^https?://(?:[^/]+\\.)?${n}\\.example\\.com(?::[0-9]+)?(?:/|$)`,
    );
    const lenCap = vi.fn<RegexSupportChecker>(async ({ regex }) =>
      regex.length <= 140
        ? { isSupported: true }
        : { isSupported: false, reason: 'memoryLimitExceeded' },
    );
    expect(await resolveRegexFilterChunks(ps, lenCap)).toEqual([
      `(?:${ps[0]})|(?:${ps[1]})`,
      `(?:${ps[2]})|(?:${ps[3]})`,
    ]);

    const none = vi
      .fn<RegexSupportChecker>()
      .mockResolvedValue({ isSupported: false, reason: 'memoryLimitExceeded' });
    expect(await resolveRegexFilterChunks(['^a$', '^b$', '^c$'], none)).toEqual([
      '^a$',
      '^b$',
      '^c$',
    ]);

    const byPipe = vi.fn<RegexSupportChecker>(async ({ regex }) =>
      regex.split('|').length <= 2
        ? { isSupported: true }
        : { isSupported: false, reason: 'memoryLimitExceeded' },
    );
    const groupState = mkState([
      mkGroup({
        id: 'g1',
        filters: ['a', 'b', 'c'].map((x, i) =>
          flt(`^https://${x}/`, { id: `f${i}`, matchType: 'regex' }),
        ),
      }),
      mkGroup({
        id: 'g2',
        enabled: false,
        filters: ['d', 'e'].map((x, i) =>
          flt(`^https://${x}/`, { id: `f${i}`, matchType: 'regex' }),
        ),
      }),
      mkGroup({ id: 'g3', filters: [flt('^https://f/', { id: 'f6', matchType: 'regex' })] }),
    ]);
    expect(await resolveRegexFiltersByGroup(groupState, byPipe)).toEqual({
      g1: ['(?:^https://a/)|(?:^https://b/)', '^https://c/'],
    });
  });

  it('validates regexes in parallel, skips disabled groups, passes requireCapturing, and deduplicates pairs', async () => {
    const mem = vi.fn<RegexSupportChecker>(async ({ regex }) =>
      regex.includes('huge')
        ? { isSupported: false, reason: 'memoryLimitExceeded' }
        : { isSupported: true },
    );
    const err = await validateChromeRegexes(
      mkState([
        mkGroup({
          id: 'g1',
          enabled: false,
          filters: [flt('(?!disabled)', { matchType: 'regex' })],
        }),
        mkGroup({ id: 'g2', filters: [flt('^https://huge/', { id: 'f2', matchType: 'regex' })] }),
      ]),
      mem,
    );
    expect(mem).toHaveBeenCalledExactlyOnceWith({
      regex: '(?i)^https://huge/',
      isCaseSensitive: true,
    });
    expect(err).toContain('2KB complexity limit');

    const cap = vi.fn<RegexSupportChecker>().mockResolvedValue({ isSupported: true });
    expect(
      await validateChromeRegexes(
        mkState({
          redirects: [
            rdr('https://new.example/\\1', {
              sourcePattern: '^https://old\\.example/(.*)$',
              sourceType: 'regex',
            }),
          ],
        }),
        cap,
      ),
    ).toBeUndefined();
    expect(cap).toHaveBeenCalledWith({
      regex: '(?i)^https://old\\.example/(.*)$',
      isCaseSensitive: true,
      requireCapturing: true,
    });

    let active = 0;
    let peak = 0;
    const par = vi.fn<RegexSupportChecker>(async () => {
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      active -= 1;
      return { isSupported: true };
    });
    const shared = '^https://shared\\.example/';
    const dupState = mkState([
      mkGroup({
        id: 'g1',
        filters: [
          flt(shared, { matchType: 'regex' }),
          flt('^https://alpha\\.example/', { id: 'f2', matchType: 'regex' }),
        ],
        redirects: [rdr('https://dest.example/', { sourcePattern: shared, sourceType: 'regex' })],
      }),
      mkGroup({
        id: 'g2',
        filters: [flt(shared, { id: 'f3', matchType: 'regex' })],
        redirects: [
          rdr('https://dest2.example/', { id: 'r2', sourcePattern: shared, sourceType: 'regex' }),
        ],
      }),
    ]);
    expect(await validateChromeRegexes(dupState, par)).toBeUndefined();
    expect([par.mock.calls.length, peak]).toEqual([3, 3]);
  });
});
