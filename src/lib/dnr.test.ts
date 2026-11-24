import { describe, expect, it } from 'vitest';
import {
  compileDynamicRules,
  countEnabledGroupRules,
  countEnabledHeaderEntries,
  countEnabledRules,
  isRequestHeaderAppendSupported,
} from './dnr';
import { DEFAULT_RESOURCE_TYPES } from './resource-types';
import type { HeaderGroup, HeaderState } from './types';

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
          resourceTypes: DEFAULT_RESOURCE_TYPES,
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

  it('combines regex filters so an append modification can only run once per request', () => {
    const state: HeaderState = {
      activeGroupId: 'g1',
      groups: [
        createGroup({
          requestHeaders: [
            {
              id: 'h1',
              enabled: true,
              name: 'Cookie',
              value: 'debug=true',
              operation: 'append',
            },
          ],
          filters: [
            { id: 'f1', enabled: true, pattern: '^https://example\\.com/' },
            { id: 'f2', enabled: true, pattern: '^https://example\\.com/api/' },
          ],
        }),
      ],
    };

    const rules = compileDynamicRules(state);

    expect(rules).toHaveLength(1);
    expect(rules[0].condition.regexFilter).toBe(
      '(?:^https://example\\.com/)|(?:^https://example\\.com/api/)',
    );
    expect(rules[0].action.requestHeaders).toEqual([
      { header: 'cookie', operation: 'append', value: 'debug=true' },
    ]);
  });

  it('expands resolved regex filter chunks into separate DNR rules when provided', () => {
    const state: HeaderState = {
      activeGroupId: 'g1',
      groups: [
        createGroup({
          requestHeaders: [
            {
              id: 'h1',
              enabled: true,
              name: 'X-Env',
              value: 'staging',
              operation: 'set',
            },
          ],
          filters: [
            { id: 'f1', enabled: true, pattern: '^https://a\\.example/', matchType: 'regex' },
            { id: 'f2', enabled: true, pattern: 'api.example.com', matchType: 'contains' },
            { id: 'f3', enabled: true, pattern: '^https://b\\.example/', matchType: 'regex' },
            { id: 'f4', enabled: true, pattern: '^https://c\\.example/', matchType: 'regex' },
          ],
        }),
      ],
    };

    const rules = compileDynamicRules(state, {
      regexFiltersByGroup: {
        g1: ['(?:^https://a\\.example/)|(?:^https://b\\.example/)', '^https://c\\.example/'],
      },
    });

    expect(rules).toHaveLength(3);
    expect(rules.map((rule) => rule.condition.regexFilter ?? rule.condition.urlFilter)).toEqual([
      '(?:^https://a\\.example/)|(?:^https://b\\.example/)',
      '^https://c\\.example/',
      'api.example.com',
    ]);
  });

  it('skips unsupported request appends without blocking response appends', () => {
    const group = createGroup({
      requestHeaders: [
        {
          id: 'h1',
          enabled: true,
          name: 'X-Unsupported',
          value: 'request',
          operation: 'append',
        },
      ],
      responseHeaders: [
        {
          id: 'h2',
          enabled: true,
          name: 'X-Supported',
          value: 'response',
          operation: 'append',
        },
      ],
    });

    const rules = compileDynamicRules({ activeGroupId: group.id, groups: [group] });

    expect(rules).toHaveLength(1);
    expect(rules[0].action.requestHeaders).toBeUndefined();
    expect(rules[0].action.responseHeaders).toEqual([
      { header: 'X-Supported', operation: 'append', value: 'response' },
    ]);
    expect(countEnabledGroupRules(group)).toBe(1);
    expect(isRequestHeaderAppendSupported('Cookie')).toBe(true);
    expect(isRequestHeaderAppendSupported('X-Unsupported')).toBe(false);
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
          resourceTypes: DEFAULT_RESOURCE_TYPES,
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
          resourceTypes: DEFAULT_RESOURCE_TYPES,
        },
      ],
    };

    const [rule] = compileDynamicRules(state);

    expect(rule.condition.regexFilter).toBe('^https?://([^/]+\\.)?example\\.com(:[0-9]+)?(/|$)');
    expect(rule.condition.urlFilter).toBeUndefined();
  });

  it('compiles plain URL fragments as fuzzy urlFilter conditions', () => {
    const state: HeaderState = {
      activeGroupId: 'g1',
      groups: [
        createGroup({
          requestHeaders: [
            {
              id: 'h1',
              enabled: true,
              name: 'X-Test',
              value: 'yes',
              operation: 'set',
            },
          ],
          filters: [{ id: 'f1', enabled: true, pattern: 'example.com/api?debug=true' }],
        }),
      ],
    };

    const [rule] = compileDynamicRules(state);

    expect(rule.condition.urlFilter).toBe('example.com/api?debug=true');
    expect(rule.condition.regexFilter).toBeUndefined();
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
          resourceTypes: DEFAULT_RESOURCE_TYPES,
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
          resourceTypes: DEFAULT_RESOURCE_TYPES,
        },
      ],
    };

    const rules = compileDynamicRules(state);

    expect(rules).toHaveLength(1);
    expect(countEnabledRules(state)).toBe(1);
    expect(rules[0].action.requestHeaders).toEqual([{ header: 'Cookie', operation: 'remove' }]);
  });

  it('builds cookie shortcut headers as request and response modifications', () => {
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
              name: 'Cookie',
              value: 'session=local',
              operation: 'set',
            },
          ],
          responseHeaders: [
            {
              id: 'h2',
              enabled: true,
              name: 'Set-Cookie',
              value: 'session=local; Path=/',
              operation: 'append',
            },
          ],
          filters: [],
          redirects: [],
          resourceTypes: DEFAULT_RESOURCE_TYPES,
        },
      ],
    };

    const rules = compileDynamicRules(state);

    expect(rules).toHaveLength(2);
    expect(rules[0].action.requestHeaders).toEqual([
      { header: 'Cookie', operation: 'set', value: 'session=local' },
    ]);
    expect(rules[1].action.responseHeaders).toEqual([
      { header: 'Set-Cookie', operation: 'append', value: 'session=local; Path=/' },
    ]);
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
          resourceTypes: DEFAULT_RESOURCE_TYPES,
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
    expect(countEnabledRules(state)).toBe(2);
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
          resourceTypes: DEFAULT_RESOURCE_TYPES,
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

  it('uses enabled URL filters when the UI stores an empty redirect source pattern', () => {
    const group = createGroup({
      filters: [{ id: 'f1', enabled: true, pattern: '||example.com/' }],
      redirects: [
        {
          id: 'r1',
          enabled: true,
          sourcePattern: '',
          sourceType: 'contains',
          targetUrl: 'https://example.org/replacement',
        },
      ],
    });

    const [rule] = compileDynamicRules({ activeGroupId: group.id, groups: [group] });

    expect(rule.action).toEqual({
      type: 'redirect',
      redirect: { url: 'https://example.org/replacement' },
    });
    expect(rule.condition.urlFilter).toBe('||example.com/');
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
          resourceTypes: DEFAULT_RESOURCE_TYPES,
        },
      ],
    };

    expect(compileDynamicRules(state)).toEqual([]);
  });

  it('limits compiled rules to selected resource types', () => {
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
              name: 'X-XHR',
              value: 'yes',
              operation: 'set',
            },
          ],
          responseHeaders: [],
          filters: [],
          redirects: [],
          resourceTypes: ['xmlhttprequest'],
        },
      ],
    };

    const [rule] = compileDynamicRules(state);

    expect(rule.condition.resourceTypes).toEqual(['xmlhttprequest']);
  });

  it('skips groups with no selected resource types', () => {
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
              name: 'X-Skip',
              value: 'yes',
              operation: 'set',
            },
          ],
          responseHeaders: [],
          filters: [],
          redirects: [],
          resourceTypes: [],
        },
      ],
    };

    expect(compileDynamicRules(state)).toEqual([]);
  });

  it('sends an intentionally empty header value instead of dropping the rule', () => {
    const group = createGroup({
      requestHeaders: [
        {
          id: 'h1',
          enabled: true,
          name: 'X-Empty',
          value: '',
          operation: 'set',
          allowEmptyValue: true,
        },
      ],
    });

    const [rule] = compileDynamicRules({ activeGroupId: group.id, groups: [group] });

    expect(rule.action.requestHeaders).toEqual([
      { header: 'X-Empty', operation: 'set', value: '' },
    ]);
  });

  it('combines domain, tab-domain, browser-scope, and request-method filters', () => {
    const group = createGroup({
      requestHeaders: [
        { id: 'h1', enabled: true, name: 'X-Scoped', value: 'yes', operation: 'set' },
      ],
      domainFilters: [
        {
          id: 'd1',
          enabled: true,
          domain: 'api.example.com',
          excluded: false,
          target: 'request',
        },
        {
          id: 'd2',
          enabled: true,
          domain: 'ads.example.com',
          excluded: true,
          target: 'request',
        },
        {
          id: 'd3',
          enabled: true,
          domain: 'app.example.com',
          excluded: false,
          target: 'tab',
        },
      ],
      browserFilters: [{ id: 'b1', enabled: true, type: 'window', scopeId: 3, label: 'Window 3' }],
      requestMethods: ['get', 'post'],
    });

    const [rule] = compileDynamicRules(
      { activeGroupId: group.id, groups: [group] },
      {
        now: 1000,
        tabIdsByGroup: { [group.id]: [12, 13] },
      },
    );

    expect(rule.condition).toMatchObject({
      requestDomains: ['api.example.com'],
      excludedRequestDomains: ['ads.example.com'],
      initiatorDomains: ['app.example.com'],
      requestMethods: ['get', 'post'],
      tabIds: [12, 13],
    });
  });

  it('does not compile an expired auto-off profile', () => {
    const group = createGroup({
      autoOffAt: 999,
      requestHeaders: [
        { id: 'h1', enabled: true, name: 'X-Expired', value: 'yes', operation: 'set' },
      ],
    });

    expect(
      compileDynamicRules({ activeGroupId: group.id, groups: [group] }, { now: 1000 }),
    ).toEqual([]);
  });

  it('compiles structured cookies and CSP directives into header modifications', () => {
    const group = createGroup({
      requestCookies: [
        {
          id: 'c1',
          enabled: true,
          name: 'session',
          value: 'local',
          attributes: '',
          operation: 'append',
        },
      ],
      responseCookies: [
        {
          id: 'c2',
          enabled: true,
          name: 'session',
          value: 'local',
          attributes: 'Path=/; HttpOnly',
          operation: 'append',
        },
      ],
      cspDirectives: [
        { id: 'csp1', enabled: true, name: 'default-src', value: "'self'" },
        { id: 'csp2', enabled: true, name: 'img-src', value: '*' },
      ],
    });

    const rules = compileDynamicRules({ activeGroupId: group.id, groups: [group] });

    expect(rules).toHaveLength(3);
    expect(rules[0].action.requestHeaders).toEqual([
      { header: 'cookie', operation: 'append', value: 'session=local' },
    ]);
    expect(rules[1].action.responseHeaders).toEqual([
      {
        header: 'Set-Cookie',
        operation: 'append',
        value: 'session=local; Path=/; HttpOnly',
      },
    ]);
    expect(rules[2].action.responseHeaders).toEqual([
      {
        header: 'Content-Security-Policy',
        operation: 'set',
        value: "default-src 'self'; img-src *",
      },
    ]);
  });

  it('supports regex substitution redirects without a separate URL filter', () => {
    const group = createGroup({
      redirects: [
        {
          id: 'r1',
          enabled: true,
          sourcePattern: '^https://old\\.example/(.*)$',
          sourceType: 'regex',
          targetUrl: 'https://new.example/\\1',
        },
      ],
    });

    const [rule] = compileDynamicRules({ activeGroupId: group.id, groups: [group] });

    expect(rule.condition.regexFilter).toBe('^https://old\\.example/(.*)$');
    expect(rule.action.redirect).toEqual({
      regexSubstitution: 'https://new.example/\\1',
    });
  });
});

describe('countEnabledGroupRules', () => {
  it('counts one enabled header once when it targets multiple filters', () => {
    const group = createGroup({
      requestHeaders: [{ id: 'h1', enabled: true, name: 'X-Test', value: 'yes', operation: 'set' }],
      filters: [
        { id: 'f1', enabled: true, pattern: '||example.com/' },
        { id: 'f2', enabled: true, pattern: '||example.test/' },
      ],
    });

    expect(countEnabledGroupRules(group)).toBe(1);
  });

  it('does not count enabled headers until their required fields are complete', () => {
    const headers = [
      { id: 'h1', enabled: true, name: '', value: 'yes', operation: 'set' as const },
      { id: 'h2', enabled: true, name: 'X-Missing', value: '', operation: 'append' as const },
      { id: 'h3', enabled: true, name: 'X-Remove', value: '', operation: 'remove' as const },
    ];

    expect(countEnabledHeaderEntries(headers, 'request')).toBe(1);
  });

  it('returns zero when the group cannot apply rules', () => {
    const disabledGroup = createGroup({
      enabled: false,
      requestHeaders: [{ id: 'h1', enabled: true, name: 'X-Test', value: 'yes', operation: 'set' }],
    });
    const noResourcesGroup = createGroup({
      resourceTypes: [],
      requestHeaders: [{ id: 'h1', enabled: true, name: 'X-Test', value: 'yes', operation: 'set' }],
    });

    expect(countEnabledGroupRules(disabledGroup)).toBe(0);
    expect(countEnabledGroupRules(noResourcesGroup)).toBe(0);
  });

  it('counts a valid redirect only when at least one URL filter can scope it', () => {
    const group = createGroup({
      redirects: [
        { id: 'r1', enabled: true, targetUrl: 'https://example.org/replacement' },
        { id: 'r2', enabled: true, targetUrl: '/relative-path' },
      ],
      filters: [{ id: 'f1', enabled: true, pattern: '||example.com/' }],
    });

    expect(countEnabledGroupRules(group)).toBe(1);
    expect(countEnabledGroupRules({ ...group, filters: [] })).toBe(0);
  });
});

describe('countEnabledRules', () => {
  it('counts effective mods across enabled groups without counting filter expansion', () => {
    const state: HeaderState = {
      activeGroupId: 'g1',
      groups: [
        createGroup({
          requestHeaders: [
            { id: 'h1', enabled: true, name: 'X-Test', value: 'yes', operation: 'set' },
          ],
          redirects: [{ id: 'r1', enabled: true, targetUrl: 'https://example.org/replacement' }],
          filters: [
            { id: 'f1', enabled: true, pattern: '||example.com/' },
            { id: 'f2', enabled: true, pattern: '||example.test/' },
          ],
        }),
        createGroup({
          id: 'g2',
          enabled: false,
          responseHeaders: [
            { id: 'h2', enabled: true, name: 'X-Skip', value: 'yes', operation: 'set' },
          ],
        }),
      ],
    };

    expect(countEnabledRules(state)).toBe(2);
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
