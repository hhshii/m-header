import { describe, expect, it } from 'vitest';
import {
  compileDynamicRules,
  countEnabledGroupRules,
  countEnabledHeaderEntries,
  countEnabledRules,
  isRequestHeaderAppendSupported,
  resolveDynamicValues,
} from './dnr';
import { ck, dom, flt, hdr, mkGroup, mkState, rdr } from './test-helpers';

describe('resolveDynamicValues', () => {
  it('resolves supported tokens deterministically and leaves unknown tokens visible', () => {
    expect(
      resolveDynamicValues(
        '{{uuid}}|{{timestamp}}|{{iso_date}}|{{utc_date}}|{{ip_v4}}|{{unknown}}',
        { now: 1_700_000_000_000, uuid: () => 'fixed-uuid', random: () => 0.5 },
      ),
    ).toBe(
      'fixed-uuid|1700000000|2023-11-14T22:13:20.000Z|Tue, 14 Nov 2023 22:13:20 GMT|128.128.128.128|{{unknown}}',
    );
  });
});

describe('compileDynamicRules', () => {
  it('builds rules per URL filter, combines regex filters, and expands resolved regex chunks', () => {
    const urlRules = compileDynamicRules(
      mkState({
        requestHeaders: [hdr('X-Test')],
        filters: [flt('||example.com/'), flt('|https://api.example.test/', { id: 'f2' })],
      }),
    );
    expect(urlRules).toHaveLength(2);
    expect(urlRules[0].action.requestHeaders).toEqual([
      { header: 'X-Test', operation: 'set', value: 'yes' },
    ]);
    expect(urlRules.map((r) => r.condition.urlFilter)).toEqual([
      '||example.com/',
      '|https://api.example.test/',
    ]);

    const rxRules = compileDynamicRules(
      mkState({
        requestHeaders: [hdr('Cookie', 'debug=true', { operation: 'append' })],
        filters: [flt('^https://example\\.com/'), flt('^https://example\\.com/api/', { id: 'f2' })],
      }),
    );
    expect(rxRules).toHaveLength(1);
    expect(rxRules[0].condition.regexFilter).toBe(
      '(?:^https://example\\.com/)|(?:^https://example\\.com/api/)',
    );
    expect(rxRules[0].action.requestHeaders).toEqual([
      { header: 'cookie', operation: 'append', value: 'debug=true' },
    ]);

    const chunked = compileDynamicRules(
      mkState({
        requestHeaders: [hdr('X-Env', 'staging')],
        filters: [
          flt('^https://a\\.example/', { matchType: 'regex' }),
          flt('api.example.com', { id: 'f2', matchType: 'contains' }),
          flt('^https://b\\.example/', { id: 'f3', matchType: 'regex' }),
          flt('^https://c\\.example/', { id: 'f4', matchType: 'regex' }),
        ],
      }),
      {
        regexFiltersByGroup: {
          g1: ['(?:^https://a\\.example/)|(?:^https://b\\.example/)', '^https://c\\.example/'],
        },
      },
    );
    expect(chunked.map((r) => r.condition.regexFilter ?? r.condition.urlFilter)).toEqual([
      '(?:^https://a\\.example/)|(?:^https://b\\.example/)',
      '^https://c\\.example/',
      'api.example.com',
    ]);
  });

  it.each([
    ['no enabled filters', [flt('||example.com/', { enabled: false })], undefined, undefined],
    [
      'regex-like filter',
      [flt('^https?://([^/]+\\.)?example\\.com(:[0-9]+)?(/|$)')],
      undefined,
      '^https?://([^/]+\\.)?example\\.com(:[0-9]+)?(/|$)',
    ],
    [
      'fuzzy url fragment',
      [flt('example.com/api?debug=true')],
      'example.com/api?debug=true',
      undefined,
    ],
  ])('compiles %s correctly', (_l, filters, urlFilter, regexFilter) => {
    const [rule] = compileDynamicRules(mkState({ requestHeaders: [hdr('X-Test')], filters }));
    expect([rule.condition.urlFilter, rule.condition.regexFilter]).toEqual([
      urlFilter,
      regexFilter,
    ]);
    expect(rule.condition.resourceTypes).toContain('xmlhttprequest');
  });

  it('handles append whitelist, disabled/incomplete rows, and request+response consolidation', () => {
    const appGroup = mkGroup({
      requestHeaders: [hdr('X-Unsupported', 'req', { operation: 'append' })],
      responseHeaders: [hdr('X-Supported', 'res', { id: 'h2', operation: 'append' })],
    });
    const appRules = compileDynamicRules(mkState([appGroup]));
    expect(appRules[0].action.requestHeaders).toBeUndefined();
    expect(appRules[0].action.responseHeaders).toEqual([
      { header: 'X-Supported', operation: 'append', value: 'res' },
    ]);
    expect([
      countEnabledGroupRules(appGroup),
      isRequestHeaderAppendSupported('Cookie'),
      isRequestHeaderAppendSupported('X-Unsupported'),
    ]).toEqual([1, true, false]);

    const skipState = mkState([
      mkGroup({
        requestHeaders: [
          hdr('', 'yes'),
          hdr('X-No-Value', '', { id: 'h2' }),
          hdr('Cookie', '', { id: 'h3', operation: 'remove' }),
        ],
      }),
      mkGroup({ id: 'g2', enabled: false, requestHeaders: [hdr('X-Skip', 'yes', { id: 'h4' })] }),
    ]);
    const skipRules = compileDynamicRules(skipState);
    expect([skipRules.length, countEnabledRules(skipState)]).toEqual([1, 1]);
    expect(skipRules[0].action.requestHeaders).toEqual([{ header: 'Cookie', operation: 'remove' }]);

    const mergedState = mkState({
      requestHeaders: [hdr('Cookie', 'session=local'), hdr('X-Req', 'req', { id: 'h3' })],
      responseHeaders: [
        hdr('Set-Cookie', 'session=local; Path=/', { id: 'h2', operation: 'append' }),
      ],
      filters: [flt('||example.com/')],
    });
    const [merged] = compileDynamicRules(mergedState);
    expect(merged.action).toEqual({
      type: 'modifyHeaders',
      requestHeaders: [
        { header: 'Cookie', operation: 'set', value: 'session=local' },
        { header: 'X-Req', operation: 'set', value: 'req' },
      ],
      responseHeaders: [
        { header: 'Set-Cookie', operation: 'append', value: 'session=local; Path=/' },
      ],
    });
    expect(countEnabledRules(mergedState)).toBe(3);
  });

  it('builds redirects only when scoped and absolute, and never pairs regexSubstitution with urlFilter', () => {
    const scoped = compileDynamicRules(
      mkState({
        filters: [flt('||example.com/')],
        redirects: [
          rdr('https://example.org/replacement', { sourcePattern: '', sourceType: 'contains' }),
          rdr('/relative', { id: 'r2' }),
        ],
      }),
    );
    expect(scoped).toHaveLength(1);
    expect(scoped[0].action).toEqual({
      type: 'redirect',
      redirect: { url: 'https://example.org/replacement' },
    });
    expect(scoped[0].condition.urlFilter).toBe('||example.com/');
    expect(
      compileDynamicRules(mkState({ redirects: [rdr('https://example.org/replacement')] })),
    ).toEqual([]);

    const [sub] = compileDynamicRules(
      mkState({
        redirects: [
          rdr('https://new.example/\\1', {
            sourcePattern: '^https://old\\.example/(.*)$',
            sourceType: 'regex',
          }),
        ],
      }),
    );
    expect(sub.condition.regexFilter).toBe('^https://old\\.example/(.*)$');
    expect(sub.action.redirect).toEqual({ regexSubstitution: 'https://new.example/\\1' });

    const mixed = compileDynamicRules(
      mkState({
        filters: [
          flt('example.com/old', { matchType: 'contains' }),
          flt('^https://old\\.example/(.*)$', { id: 'f2', matchType: 'regex' }),
        ],
        redirects: [rdr('https://new.example/landing', { sourcePattern: '', sourceType: 'regex' })],
      }),
    );
    expect(mixed.find((r) => r.condition.urlFilter)?.action.redirect).toEqual({
      url: 'https://new.example/landing',
    });
    expect(mixed.find((r) => r.condition.regexFilter)?.action.redirect).toEqual({
      regexSubstitution: 'https://new.example/landing',
    });
  });

  it('handles resourceTypes, empty values, auto-off, wildcards, domains, scopes, methods, cookies, CSP, and control chars', () => {
    expect(
      compileDynamicRules(
        mkState({ requestHeaders: [hdr('X-XHR')], resourceTypes: ['xmlhttprequest'] }),
      )[0].condition.resourceTypes,
    ).toEqual(['xmlhttprequest']);
    expect(
      compileDynamicRules(mkState({ requestHeaders: [hdr('X-Skip')], resourceTypes: [] })),
    ).toEqual([]);
    expect(
      compileDynamicRules(mkState({ autoOffAt: 999, requestHeaders: [hdr('X-Expired')] }), {
        now: 1000,
      }),
    ).toEqual([]);
    expect(
      compileDynamicRules(
        mkState({ requestHeaders: [hdr('X-Empty', '', { allowEmptyValue: true })] }),
      )[0].action.requestHeaders,
    ).toEqual([{ header: 'X-Empty', operation: 'set', value: '' }]);
    expect(
      compileDynamicRules(
        mkState({
          requestHeaders: [hdr('X-Test', '1')],
          domainFilters: [dom('*.api.example.com'), dom('*.', { id: 'd2' })],
        }),
      )[0].condition.requestDomains,
    ).toEqual(['api.example.com']);

    const [scoped] = compileDynamicRules(
      mkState({
        requestHeaders: [hdr('X-Scoped')],
        domainFilters: [
          dom('api.example.com'),
          dom('ads.example.com', { id: 'd2', excluded: true }),
          dom('app.example.com', { id: 'd3', target: 'tab' }),
        ],
        browserFilters: [{ id: 'b1', enabled: true, type: 'window', scopeId: 3, label: 'W3' }],
        requestMethods: ['get', 'post'],
      }),
      { now: 1000, tabIdsByGroup: { g1: [12, 13] } },
    );
    expect(scoped.condition).toMatchObject({
      requestDomains: ['api.example.com'],
      excludedRequestDomains: ['ads.example.com'],
      initiatorDomains: ['app.example.com'],
      requestMethods: ['get', 'post'],
      tabIds: [12, 13],
    });

    const [cc] = compileDynamicRules(
      mkState({
        requestCookies: [ck('session')],
        responseCookies: [ck('session', 'local', { id: 'c2', attributes: 'Path=/; HttpOnly' })],
        cspDirectives: [
          { id: 'csp1', enabled: true, name: 'default-src', value: "'self'" },
          { id: 'csp2', enabled: true, name: 'img-src', value: '*' },
        ],
      }),
    );
    expect(cc.action.requestHeaders).toEqual([
      { header: 'cookie', operation: 'append', value: 'session=local' },
    ]);
    expect(cc.action.responseHeaders).toEqual([
      { header: 'Set-Cookie', operation: 'append', value: 'session=local; Path=/; HttpOnly' },
      {
        header: 'Content-Security-Policy',
        operation: 'set',
        value: "default-src 'self'; img-src *",
      },
    ]);

    const [ctrl] = compileDynamicRules(
      mkState({
        requestHeaders: [
          hdr('X-Bad', 'a\r\nInjected: 1'),
          hdr('X-Nul', 'a\0b', { id: 'h2' }),
          hdr('X-Good', 'clean', { id: 'h3' }),
        ],
        requestCookies: [ck('bad', 'v\n1')],
        cspDirectives: [{ id: 'csp1', enabled: true, name: 'default-src', value: "'self'\r\n" }],
      }),
    );
    expect(ctrl.action.requestHeaders).toEqual([
      { header: 'X-Good', operation: 'set', value: 'clean' },
    ]);
    expect(ctrl.action.responseHeaders).toBeUndefined();
  });

  it('splits conflicting duplicate headers into layered rules with descending positive priorities', () => {
    const layered = compileDynamicRules(
      mkState({
        requestHeaders: [
          hdr('X-Env', 'primary'),
          hdr('X-Trace', '1', { id: 'h2' }),
          hdr('x-env', 'secondary', { id: 'h3' }),
        ],
        responseHeaders: [
          hdr('Set-Cookie', 'a=1', { id: 'r1', operation: 'append' }),
          hdr('X-Resp', 'ok', { id: 'r2' }),
          hdr('set-cookie', 'b=2', { id: 'r3', operation: 'append' }),
          hdr('SET-COOKIE', 'c=3', { id: 'r4', operation: 'append' }),
        ],
      }),
    );
    expect(layered).toHaveLength(3);
    expect(layered[1].action.requestHeaders).toEqual([
      { header: 'x-env', operation: 'set', value: 'secondary' },
    ]);
    expect(layered[2].action.responseHeaders).toEqual([
      { header: 'SET-COOKIE', operation: 'append', value: 'c=3' },
    ]);
    expect(layered[0].priority!).toBeGreaterThan(layered[1].priority!);
    expect(layered[1].priority!).toBeGreaterThan(layered[2].priority!);

    const large = compileDynamicRules(
      mkState([
        mkGroup({
          id: 'g-0',
          requestHeaders: Array.from({ length: 120 }, (_, i) =>
            hdr('X-Dup', String(i), { id: `h-${i}` }),
          ),
        }),
        ...Array.from({ length: 120 }, (_, i) =>
          mkGroup({
            id: `g-${i + 1}`,
            requestHeaders: [hdr('X-Group', String(i + 1), { id: `gh-${i}` })],
          }),
        ),
      ]),
    );
    expect(large).toHaveLength(240);
    expect(large.every((r) => (r.priority ?? 0) >= 1)).toBe(true);
    expect(large[119].priority!).toBeGreaterThan(large[120].priority!);
    expect(large[220].priority!).toBeGreaterThan(large[239].priority!);
  });
});

describe('countEnabledGroupRules & countEnabledRules', () => {
  it('counts effective mods without filter expansion and ignores disabled, incomplete, unscoped, and empty-tab-scope entries', () => {
    expect(
      countEnabledGroupRules(
        mkGroup({
          requestHeaders: [hdr('X-Test')],
          filters: [flt('||example.com/'), flt('||example.test/', { id: 'f2' })],
        }),
      ),
    ).toBe(1);
    expect(
      countEnabledHeaderEntries(
        [
          hdr('', 'yes'),
          hdr('X-Missing', '', { id: 'h2', operation: 'append' }),
          hdr('X-Remove', '', { id: 'h3', operation: 'remove' }),
        ],
        'request',
      ),
    ).toBe(1);
    expect(
      countEnabledGroupRules(mkGroup({ enabled: false, requestHeaders: [hdr('X-Test')] })),
    ).toBe(0);
    expect(
      countEnabledGroupRules(mkGroup({ resourceTypes: [], requestHeaders: [hdr('X-Test')] })),
    ).toBe(0);

    const rg = mkGroup({
      redirects: [rdr('https://example.org/replacement'), rdr('/relative', { id: 'r2' })],
      filters: [flt('||example.com/')],
    });
    expect([countEnabledGroupRules(rg), countEnabledGroupRules({ ...rg, filters: [] })]).toEqual([
      1, 0,
    ]);
    expect(
      countEnabledGroupRules(
        mkGroup({
          redirects: [
            rdr('https://new.example/', {
              sourcePattern: '^https://old\\.example/',
              sourceType: 'regex',
            }),
            rdr('https://unscoped.example/', { id: 'r2', sourcePattern: '' }),
          ],
        }),
      ),
    ).toBe(1);

    const sg = mkGroup({
      requestHeaders: [hdr('X-Test', '1')],
      browserFilters: [{ id: 'b1', enabled: true, type: 'window', scopeId: 9, label: 'W9' }],
    });
    expect([
      countEnabledGroupRules(sg, { tabIdsByGroup: { g1: [] } }),
      countEnabledGroupRules(sg, { tabIdsByGroup: { g1: [42] } }),
      countEnabledRules(mkState([sg]), { tabIdsByGroup: { g1: [] } }),
    ]).toEqual([0, 1, 0]);
    expect(
      countEnabledRules(
        mkState([
          mkGroup({
            requestHeaders: [hdr('X-Test')],
            redirects: [rdr('https://example.org/')],
            filters: [flt('||example.com/'), flt('||example.test/', { id: 'f2' })],
          }),
          mkGroup({
            id: 'g2',
            enabled: false,
            responseHeaders: [hdr('X-Skip', 'yes', { id: 'h2' })],
          }),
        ]),
      ),
    ).toBe(2);
  });
});
