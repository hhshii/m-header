import { describe, expect, it } from 'vitest';
import { compileDynamicRules, countEnabledHeaders } from './dnr';
import type { HeaderState } from './types';

describe('compileDynamicRules', () => {
  it('builds one request-header rule for each enabled filter target', () => {
    const state: HeaderState = {
      activeGroupId: 'g1',
      groups: [
        {
          id: 'g1',
          name: 'Profile 1',
          enabled: true,
          requestHeaders: [
            {
              id: 'h1',
              enabled: true,
              name: 'X-Test',
              value: 'yes',
              operation: 'set',
            },
          ],
          responseHeaders: [],
          filters: [
            { id: 'f1', enabled: true, pattern: '||example.com/' },
            { id: 'f2', enabled: true, pattern: '|https://api.example.test/' },
          ],
          redirects: [],
        },
      ],
    };

    const rules = compileDynamicRules(state);

    expect(rules).toHaveLength(2);
    expect(rules[0].action.requestHeaders).toEqual([
      { header: 'X-Test', operation: 'set', value: 'yes' },
    ]);
    expect(rules.map((rule) => rule.condition.urlFilter)).toEqual([
      '||example.com/',
      '|https://api.example.test/',
    ]);
  });

  it('uses all requests when a group has no enabled filters', () => {
    const state: HeaderState = {
      activeGroupId: 'g1',
      groups: [
        {
          id: 'g1',
          name: 'Profile 1',
          enabled: true,
          requestHeaders: [
            {
              id: 'h1',
              enabled: true,
              name: 'X-All',
              value: 'yes',
              operation: 'set',
            },
          ],
          responseHeaders: [],
          filters: [{ id: 'f1', enabled: false, pattern: '||example.com/' }],
          redirects: [],
        },
      ],
    };

    const [rule] = compileDynamicRules(state);

    expect(rule.condition.urlFilter).toBeUndefined();
    expect(rule.condition.resourceTypes).toContain('xmlhttprequest');
  });

  it('compiles regex-like filters as regexFilter conditions', () => {
    const state: HeaderState = {
      activeGroupId: 'g1',
      groups: [
        {
          id: 'g1',
          name: 'Profile 1',
          enabled: true,
          requestHeaders: [
            {
              id: 'h1',
              enabled: true,
              name: 'X-Test',
              value: 'yes',
              operation: 'set',
            },
          ],
          responseHeaders: [],
          filters: [
            {
              id: 'f1',
              enabled: true,
              pattern: '^https?://([^/]+\\.)?example\\.com(:[0-9]+)?(/|$)',
            },
          ],
          redirects: [],
        },
      ],
    };

    const [rule] = compileDynamicRules(state);

    expect(rule.condition.regexFilter).toBe('^https?://([^/]+\\.)?example\\.com(:[0-9]+)?(/|$)');
    expect(rule.condition.urlFilter).toBeUndefined();
  });

  it('skips disabled groups and incomplete headers', () => {
    const state: HeaderState = {
      activeGroupId: 'g1',
      groups: [
        {
          id: 'g1',
          name: 'Profile 1',
          enabled: true,
          requestHeaders: [
            { id: 'h1', enabled: true, name: '', value: 'yes', operation: 'set' },
            { id: 'h2', enabled: true, name: 'X-No-Value', value: '', operation: 'set' },
            { id: 'h3', enabled: true, name: 'Cookie', value: '', operation: 'remove' },
          ],
          responseHeaders: [],
          filters: [],
          redirects: [],
        },
        {
          id: 'g2',
          name: 'Disabled',
          enabled: false,
          requestHeaders: [
            { id: 'h4', enabled: true, name: 'X-Skip', value: 'yes', operation: 'set' },
          ],
          responseHeaders: [],
          filters: [],
          redirects: [],
        },
      ],
    };

    const rules = compileDynamicRules(state);

    expect(rules).toHaveLength(1);
    expect(countEnabledHeaders(state)).toBe(1);
    expect(rules[0].action.requestHeaders).toEqual([{ header: 'Cookie', operation: 'remove' }]);
  });

  it('builds response-header rules separately from request headers', () => {
    const state: HeaderState = {
      activeGroupId: 'g1',
      groups: [
        {
          id: 'g1',
          name: 'Profile 1',
          enabled: true,
          requestHeaders: [
            {
              id: 'h1',
              enabled: true,
              name: 'X-Request-Test',
              value: 'request',
              operation: 'set',
            },
          ],
          responseHeaders: [
            {
              id: 'h2',
              enabled: true,
              name: 'X-Response-Test',
              value: 'response',
              operation: 'set',
            },
          ],
          filters: [{ id: 'f1', enabled: true, pattern: '||example.com/' }],
          redirects: [],
        },
      ],
    };

    const rules = compileDynamicRules(state);

    expect(rules).toHaveLength(2);
    expect(rules[0].action.requestHeaders).toEqual([
      { header: 'X-Request-Test', operation: 'set', value: 'request' },
    ]);
    expect(rules[0].action.responseHeaders).toBeUndefined();
    expect(rules[1].action.responseHeaders).toEqual([
      { header: 'X-Response-Test', operation: 'set', value: 'response' },
    ]);
    expect(rules[1].action.requestHeaders).toBeUndefined();
    expect(countEnabledHeaders(state)).toBe(2);
  });

  it('builds redirect rules only when filters and absolute targets are enabled', () => {
    const state: HeaderState = {
      activeGroupId: 'g1',
      groups: [
        {
          id: 'g1',
          name: 'Profile 1',
          enabled: true,
          requestHeaders: [],
          responseHeaders: [],
          filters: [{ id: 'f1', enabled: true, pattern: '||example.com/' }],
          redirects: [
            {
              id: 'r1',
              enabled: true,
              targetUrl: 'https://example.org/replacement',
            },
            {
              id: 'r2',
              enabled: true,
              targetUrl: '/relative-path',
            },
          ],
        },
      ],
    };

    const rules = compileDynamicRules(state);

    expect(rules).toHaveLength(1);
    expect(rules[0].action).toEqual({
      type: 'redirect',
      redirect: { url: 'https://example.org/replacement' },
    });
    expect(rules[0].condition.urlFilter).toBe('||example.com/');
  });

  it('does not redirect every request when a group has no enabled filters', () => {
    const state: HeaderState = {
      activeGroupId: 'g1',
      groups: [
        {
          id: 'g1',
          name: 'Profile 1',
          enabled: true,
          requestHeaders: [],
          responseHeaders: [],
          filters: [],
          redirects: [
            {
              id: 'r1',
              enabled: true,
              targetUrl: 'https://example.org/replacement',
            },
          ],
        },
      ],
    };

    expect(compileDynamicRules(state)).toEqual([]);
  });
});
