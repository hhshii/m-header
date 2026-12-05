import { describe, expect, it } from 'vitest';
import { duplicateGroup } from '../components/mod-header/editor-utils';
import { compileDynamicRules } from './dnr';
import { normalizeHeaderState, parsePortableState, stringifyPortableState } from './storage';
import { ck, dom, flt, hdr, rdr } from './test-helpers';
import type { HeaderGroup, HeaderState } from './types';
import { validateHeaderState } from './validation';

describe('persisted profile schema contract', () => {
  it('round-trips every HeaderGroup and HeaderState field across storage, portable JSON, duplicate, validation, and DNR', () => {
    const groupKeys = {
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
    const stateKeys = { activeGroupId: true, groups: true, syncEnabled: true } satisfies Record<
      keyof HeaderState,
      true
    >;

    const futureAutoOff = Date.now() + 60 * 60_000;
    const group: Required<HeaderGroup> = {
      id: 'profile-canonical',
      name: 'Canonical Profile',
      enabled: true,
      requestHeaders: [hdr('X-Canonical', 'ok', { id: 'req-h-1', allowEmptyValue: true })],
      responseHeaders: [hdr('X-Response-Canonical', '1', { id: 'res-h-1', operation: 'append' })],
      filters: [flt('^https://api\\.example\\.com/', { id: 'flt-1', matchType: 'regex' })],
      domainFilters: [dom('api.example.com', { id: 'dom-1' })],
      browserFilters: [{ id: 'scope-1', enabled: true, type: 'tab', scopeId: 42, label: 'Tab 42' }],
      requestMethods: ['get', 'post'],
      requestCookies: [ck('session', 'abc', { id: 'req-c-1' })],
      responseCookies: [
        ck('theme', 'dark', { id: 'res-c-1', attributes: 'Path=/; Secure', operation: 'set' }),
      ],
      cspDirectives: [{ id: 'csp-1', enabled: true, name: 'default-src', value: "'self'" }],
      redirects: [
        rdr('https://new.example.com/\\1', {
          id: 'redir-1',
          sourcePattern: '^https://old\\.example\\.com/(.*)$',
          sourceType: 'regex',
        }),
      ],
      resourceTypes: ['main_frame', 'xmlhttprequest'],
      autoOffAt: futureAutoOff,
    };
    const state: Required<HeaderState> = {
      activeGroupId: group.id,
      groups: [group],
      syncEnabled: true,
    };

    expect(Object.keys(group).sort()).toEqual(Object.keys(groupKeys).sort());
    expect(Object.keys(state).sort()).toEqual(Object.keys(stateKeys).sort());
    expect(validateHeaderState(state)).toEqual([]);
    expect(normalizeHeaderState(state)).toEqual(state);
    expect(parsePortableState(stringifyPortableState(state))).toEqual({ ok: true, state });

    const dup = duplicateGroup(group);
    expect(Object.keys(dup).sort()).toEqual(Object.keys(groupKeys).sort());
    expect(dup.id).not.toBe(group.id);
    expect([dup.autoOffAt, dup.requestMethods, dup.resourceTypes]).toEqual([
      futureAutoOff,
      group.requestMethods,
      group.resourceTypes,
    ]);
    expect(
      compileDynamicRules(state, {
        now: futureAutoOff - 1_000,
        tabIdsByGroup: { [group.id]: [42] },
      }).length,
    ).toBeGreaterThan(0);
  });
});
