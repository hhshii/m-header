import { describe, expect, it } from 'vitest';
import { ck, dom, flt, hdr, mkState, rdr } from './test-helpers';
import { validateHeaderState } from './validation';

describe('validateHeaderState', () => {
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
});
