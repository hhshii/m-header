import { describe, expect, it } from 'vitest';
import { validateHeaderState } from './validation';
import { DEFAULT_RESOURCE_TYPES } from './resource-types';
import type { HeaderState } from './types';

describe('validateHeaderState', () => {
  it('returns row-addressable errors for invalid enabled rules', () => {
    const state: HeaderState = {
      activeGroupId: 'g1',
      groups: [
        {
          id: 'g1',
          name: 'Profile',
          enabled: true,
          requestHeaders: [
            { id: 'h1', enabled: true, name: 'Bad Header', value: '', operation: 'set' },
          ],
          responseHeaders: [],
          filters: [{ id: 'f1', enabled: true, pattern: '(', matchType: 'regex' }],
          domainFilters: [
            {
              id: 'd1',
              enabled: true,
              domain: 'https://wrong.example/path',
              excluded: false,
              target: 'request',
            },
          ],
          redirects: [
            {
              id: 'r1',
              enabled: true,
              sourcePattern: '^https://',
              sourceType: 'regex',
              targetUrl: 'relative',
            },
          ],
          resourceTypes: DEFAULT_RESOURCE_TYPES,
        },
      ],
    };

    const issues = validateHeaderState(state);

    expect(issues.map((issue) => issue.itemId)).toEqual(
      expect.arrayContaining(['h1', 'f1', 'd1', 'r1']),
    );
  });

  it('rejects whitespace-only header values unless allowEmptyValue is enabled', () => {
    const state: HeaderState = {
      activeGroupId: 'g1',
      groups: [
        {
          id: 'g1',
          name: 'Profile',
          enabled: true,
          requestHeaders: [
            { id: 'h-blank', enabled: true, name: 'X-Blank', value: '   ', operation: 'set' },
            {
              id: 'h-allowed',
              enabled: true,
              name: 'X-Allowed',
              value: '   ',
              operation: 'set',
              allowEmptyValue: true,
            },
          ],
          responseHeaders: [],
          filters: [],
          redirects: [],
          resourceTypes: DEFAULT_RESOURCE_TYPES,
        },
      ],
    };

    const issues = validateHeaderState(state);

    expect(issues.map((issue) => issue.itemId)).toEqual(['h-blank']);
  });

  it('rejects wildcard prefixes in domainFilters with a clear message', () => {
    const state: HeaderState = {
      activeGroupId: 'g1',
      groups: [
        {
          id: 'g1',
          name: 'Profile',
          enabled: true,
          requestHeaders: [],
          responseHeaders: [],
          filters: [],
          domainFilters: [
            {
              id: 'd-wild',
              enabled: true,
              domain: '*.example.com',
              excluded: false,
              target: 'request',
            },
            {
              id: 'd-plain',
              enabled: true,
              domain: 'example.com',
              excluded: false,
              target: 'request',
            },
          ],
          redirects: [],
          resourceTypes: DEFAULT_RESOURCE_TYPES,
        },
      ],
    };

    const issues = validateHeaderState(state);

    expect(issues).toHaveLength(1);
    expect(issues[0].itemId).toBe('d-wild');
    expect(issues[0].message).toContain('without wildcards');
  });

  it('validates Chrome request header append whitelist without blocking response header appends', () => {
    const state: HeaderState = {
      activeGroupId: 'g1',
      groups: [
        {
          id: 'g1',
          name: 'Profile',
          enabled: true,
          requestHeaders: [
            { id: 'req-bad', enabled: true, name: 'X-Custom', value: '1', operation: 'append' },
            { id: 'req-ok', enabled: true, name: 'Cookie', value: 'a=1', operation: 'append' },
          ],
          responseHeaders: [
            { id: 'resp-ok', enabled: true, name: 'X-Custom', value: '1', operation: 'append' },
          ],
          filters: [],
          redirects: [],
          resourceTypes: DEFAULT_RESOURCE_TYPES,
        },
      ],
    };

    const issues = validateHeaderState(state);

    expect(issues).toHaveLength(1);
    expect(issues[0].itemId).toBe('req-bad');
    expect(issues[0].message).toContain('X-Custom');
  });

  it('rejects CR, LF, and NUL control characters in header, cookie, and CSP values', () => {
    const state: HeaderState = {
      activeGroupId: 'g1',
      groups: [
        {
          id: 'g1',
          name: 'Profile',
          enabled: true,
          requestHeaders: [
            { id: 'h-cr', enabled: true, name: 'X-CR', value: 'a\rb', operation: 'set' },
            { id: 'h-lf', enabled: true, name: 'X-LF', value: 'a\nb', operation: 'set' },
            { id: 'h-nul', enabled: true, name: 'X-Nul', value: 'a\0b', operation: 'set' },
            { id: 'h-rem', enabled: true, name: 'X-Rem', value: 'a\nb', operation: 'remove' },
          ],
          responseHeaders: [],
          filters: [],
          requestCookies: [
            {
              id: 'c-bad',
              enabled: true,
              name: 'sid',
              value: '1\r\n2',
              attributes: '',
              operation: 'append',
            },
          ],
          responseCookies: [
            {
              id: 'c-attr',
              enabled: true,
              name: 'sid',
              value: '1',
              attributes: 'Path=/\0',
              operation: 'append',
            },
          ],
          cspDirectives: [
            { id: 'csp-bad', enabled: true, name: 'default-src', value: "'self'\nscript-src *" },
          ],
          redirects: [],
          resourceTypes: DEFAULT_RESOURCE_TYPES,
        },
      ],
    };

    const issues = validateHeaderState(state);

    expect(issues.map((issue) => issue.itemId)).toEqual([
      'h-cr',
      'h-lf',
      'h-nul',
      'c-bad',
      'c-attr',
      'csp-bad',
    ]);
  });
});
