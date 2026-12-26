import { describe, expect, it } from 'vitest';
import { ck, dom, flt, hdr, mkState, rdr } from './test-helpers';
import { validateHeaderState } from './validation';

describe('validateHeaderState', () => {
  it('allows Chrome RE2 flags and host or port references in redirect templates', () => {
    const redirects = [
      rdr('https://www.\\1/\\2', {
        sourcePattern: '(?i)^https://([a-z.]+)/(.*)$',
        sourceType: 'regex',
      }),
      rdr('https://\\1:\\2/', { id: 'port', sourcePattern: '^http://([^:]+):([0-9]+)/' }),
    ];
    expect(validateHeaderState(mkState({ redirects }))).toEqual([]);
  });

  it('skips validation of expired profiles until they are enabled again', () => {
    const invalid = { requestHeaders: [hdr('Bad Name')] };
    expect(validateHeaderState(mkState({ ...invalid, autoOffAt: Date.now() - 1 }))).toEqual([]);
    expect(validateHeaderState(mkState(invalid))).toHaveLength(1);
  });

  it('validates redirect URLs even for regex sources and accepts captures in the hostname', () => {
    const source = {
      sourcePattern: '^https://([a-z]+)\\.example/(.*)$',
      sourceType: 'regex',
    } as const;
    const issues = validateHeaderState(
      mkState({
        redirects: [
          rdr('https://\\1.test/\\2', source),
          rdr('https://', { ...source, id: 'empty-host' }),
          rdr('https://bad host/path', { ...source, id: 'bad-host' }),
          rdr('https://test.org/\\3', { ...source, id: 'no-group' }),
          rdr('https://test.org/\\1', { sourcePattern: 'old', id: 'plain' }),
          rdr('https://test.org/\npath', { ...source, id: 'control' }),
        ],
      }),
    );
    expect(issues.map((issue) => issue.itemId)).toEqual([
      'empty-host',
      'bad-host',
      'no-group',
      'plain',
      'control',
    ]);
  });

  it('uses enabled URL filters when a redirect has no source, including regex mode', () => {
    const redirects = [rdr('https://test.org/\\1', { sourceType: 'regex', sourcePattern: '' })];
    const filters = [flt('^https://old/(.*)$'), flt('old', { enabled: false, id: 'off' })];
    expect(validateHeaderState(mkState({ redirects, filters }))).toEqual([]);
    for (const extra of [flt('old'), flt('^https://old/')]) {
      expect(
        validateHeaderState(mkState({ redirects, filters: [...filters, extra] })),
      ).toMatchObject([{ itemId: 'r1' }]);
    }
    expect(validateHeaderState(mkState({ redirects }))).toMatchObject([{ itemId: 'r1' }]);
  });

  it('reports unsupported URL patterns on the original row before applying rules', () => {
    const issues = validateHeaderState(
      mkState({
        filters: [
          flt('café'),
          flt('||*example.com', { id: 'domain-anchor' }),
          flt('^https://例子/', { id: 'regex' }),
          flt('||example.com^', { id: 'ok' }),
        ],
        redirects: [
          rdr('https://test.org/', { sourcePattern: '例子' }),
          rdr('https://test.org/', { id: 'bad-source', sourcePattern: '^(' }),
        ],
      }),
    );
    expect(issues.map((issue) => issue.itemId)).toEqual([
      'f1',
      'domain-anchor',
      'regex',
      'r1',
      'bad-source',
    ]);
  });

  it('returns row-addressable errors for invalid headers, regex filters, domains, and redirects', () => {
    const issues = validateHeaderState(
      mkState({
        requestHeaders: [hdr('Bad Header', '')],
        filters: [flt('(', { matchType: 'regex' })],
        domainFilters: [dom('https://wrong.example/path')],
        redirects: [rdr('relative', { sourcePattern: '^https://', sourceType: 'regex' })],
      }),
    );
    expect(issues.map((i) => i.itemId)).toEqual(expect.arrayContaining(['h1', 'f1', 'd1', 'r1']));
  });

  it('rejects whitespace-only header values unless allowEmptyValue is enabled', () => {
    const issues = validateHeaderState(
      mkState({
        requestHeaders: [
          hdr('X-Blank', '   ', { id: 'h-blank' }),
          hdr('X-Allowed', '   ', { id: 'h-allowed', allowEmptyValue: true }),
        ],
      }),
    );
    expect(issues.map((i) => i.itemId)).toEqual(['h-blank']);
  });

  it('rejects wildcard prefixes in domainFilters and unsupported request header appends', () => {
    const domIssues = validateHeaderState(
      mkState({
        domainFilters: [
          dom('*.example.com', { id: 'd-wild' }),
          dom('example.com', { id: 'd-plain' }),
          dom('my_api.internal', { id: 'd-underscore' }),
        ],
      }),
    );
    expect(domIssues).toHaveLength(1);
    expect(domIssues[0]).toMatchObject({
      itemId: 'd-wild',
      message: expect.stringContaining('without wildcards'),
    });

    const appIssues = validateHeaderState(
      mkState({
        requestHeaders: [
          hdr('X-Custom', '1', { id: 'req-bad', operation: 'append' }),
          hdr('Cookie', 'a=1', { id: 'req-ok', operation: 'append' }),
        ],
        responseHeaders: [hdr('X-Custom', '1', { id: 'resp-ok', operation: 'append' })],
      }),
    );
    expect(appIssues).toHaveLength(1);
    expect(appIssues[0]).toMatchObject({
      itemId: 'req-bad',
      message: expect.stringContaining('X-Custom'),
    });
  });

  it('rejects CR, LF, and NUL control characters in header, cookie, and CSP values', () => {
    const issues = validateHeaderState(
      mkState({
        requestHeaders: [
          hdr('X-CR', 'a\rb', { id: 'h-cr' }),
          hdr('X-LF', 'a\nb', { id: 'h-lf' }),
          hdr('X-Nul', 'a\0b', { id: 'h-nul' }),
          hdr('X-Rem', 'a\nb', { id: 'h-rem', operation: 'remove' }),
        ],
        requestCookies: [ck('sid', '1\r\n2', { id: 'c-bad' })],
        responseCookies: [ck('sid', '1', { id: 'c-attr', attributes: 'Path=/\0' })],
        cspDirectives: [
          { id: 'csp-bad', enabled: true, name: 'default-src', value: "'self'\nscript-src *" },
        ],
      }),
    );
    expect(issues.map((i) => i.itemId)).toEqual([
      'h-cr',
      'h-lf',
      'h-nul',
      'c-bad',
      'c-attr',
      'csp-bad',
    ]);
  });

  it('reuses cached per-row header validation accurately across single-row updates', () => {
    const cache = new WeakMap();
    const good = hdr('X-Good', '1', { id: 'h-good' });
    const bad = hdr('Bad Header', '1', { id: 'h-bad' });
    const s1 = mkState({ requestHeaders: [good, bad] });
    expect(validateHeaderState(s1, Date.now(), cache).map((i) => i.itemId)).toEqual(['h-bad']);
    const s2 = {
      ...s1,
      groups: [{ ...s1.groups[0], requestHeaders: [good, { ...bad, name: 'X-Fixed' }] }],
    };
    expect(validateHeaderState(s2, Date.now(), cache)).toEqual([]);
  });
});
