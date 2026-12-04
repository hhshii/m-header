import { describe, expect, it } from 'vitest';
import { duplicateGroup } from '../components/mod-header/editor-utils';
import { compileDynamicRules } from './dnr';
import { parsePortableState, stringifyPortableState } from './portable-state';
import { normalizeHeaderState } from './storage';
import type { HeaderGroup, HeaderState } from './types';
import { validateHeaderState } from './validation';

describe('persisted profile schema contract', () => {
  it('round-trips every HeaderGroup and HeaderState field across storage, portable JSON, duplicate, validation, and DNR', () => {
    // Compile-time exhaustiveness guard: adding any field to HeaderGroup or HeaderState
    // requires updating this canonical fixture so storage, export/import, duplication,
    // validation, and DNR compilation stay in sync.
    const expectedGroupKeys = {
      id: true,
      name: true,
      enabled: true,
      requestHeaders: true,
      responseHeaders: true,
      filters: true,
      domainFilters: true,
      browserFilters: true,
      requestMethods: true,
      requestCookies: true,
      responseCookies: true,
      cspDirectives: true,
      redirects: true,
      resourceTypes: true,
      autoOffAt: true,
    } satisfies Record<keyof HeaderGroup, true>;

    const expectedStateKeys = {
      activeGroupId: true,
      groups: true,
      syncEnabled: true,
    } satisfies Record<keyof HeaderState, true>;

    const futureAutoOff = Date.now() + 60 * 60_000;
    const canonicalGroup: Required<HeaderGroup> = {
      id: 'profile-canonical',
      name: 'Canonical Profile',
      enabled: true,
      requestHeaders: [
        {
          id: 'req-h-1',
          enabled: true,
          name: 'X-Canonical',
          value: 'ok',
          operation: 'set',
          allowEmptyValue: true,
        },
      ],
      responseHeaders: [
        {
          id: 'res-h-1',
          enabled: true,
          name: 'X-Response-Canonical',
          value: '1',
          operation: 'append',
        },
      ],
      filters: [
        {
          id: 'flt-1',
          enabled: true,
          pattern: '^https://api\\.example\\.com/',
          matchType: 'regex',
        },
      ],
      domainFilters: [
        {
          id: 'dom-1',
          enabled: true,
          domain: 'api.example.com',
          excluded: false,
          target: 'request',
        },
      ],
      browserFilters: [
        {
          id: 'scope-1',
          enabled: true,
          type: 'tab',
          scopeId: 42,
          label: 'Tab 42',
        },
      ],
      requestMethods: ['get', 'post'],
      requestCookies: [
        {
          id: 'req-c-1',
          enabled: true,
          name: 'session',
          value: 'abc',
          attributes: '',
          operation: 'append',
        },
      ],
      responseCookies: [
        {
          id: 'res-c-1',
          enabled: true,
          name: 'theme',
          value: 'dark',
          attributes: 'Path=/; Secure',
          operation: 'set',
        },
      ],
      cspDirectives: [
        {
          id: 'csp-1',
          enabled: true,
          name: 'default-src',
          value: "'self'",
        },
      ],
      redirects: [
        {
          id: 'redir-1',
          enabled: true,
          sourcePattern: '^https://old\\.example\\.com/(.*)$',
          sourceType: 'regex',
          targetUrl: 'https://new.example.com/\\1',
        },
      ],
      resourceTypes: ['main_frame', 'xmlhttprequest'],
      autoOffAt: futureAutoOff,
    };

    const canonicalState: Required<HeaderState> = {
      activeGroupId: canonicalGroup.id,
      groups: [canonicalGroup],
      syncEnabled: true,
    };

    expect(Object.keys(canonicalGroup).sort()).toEqual(Object.keys(expectedGroupKeys).sort());
    expect(Object.keys(canonicalState).sort()).toEqual(Object.keys(expectedStateKeys).sort());
    expect(validateHeaderState(canonicalState)).toEqual([]);

    const normalized = normalizeHeaderState(canonicalState);
    expect(normalized).toEqual(canonicalState);

    const exported = stringifyPortableState(canonicalState);
    const imported = parsePortableState(exported);
    expect(imported.ok).toBe(true);
    if (imported.ok) {
      expect(imported.state).toEqual(canonicalState);
    }

    const duplicated = duplicateGroup(canonicalGroup);
    expect(Object.keys(duplicated).sort()).toEqual(Object.keys(expectedGroupKeys).sort());
    expect(duplicated.id).not.toBe(canonicalGroup.id);
    expect(duplicated.autoOffAt).toBe(futureAutoOff);
    expect(duplicated.requestMethods).toEqual(canonicalGroup.requestMethods);
    expect(duplicated.resourceTypes).toEqual(canonicalGroup.resourceTypes);

    const rules = compileDynamicRules(canonicalState, {
      now: futureAutoOff - 1_000,
      tabIdsByGroup: { [canonicalGroup.id]: [42] },
    });
    expect(rules.length).toBeGreaterThan(0);
  });
});
