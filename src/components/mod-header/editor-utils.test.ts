import { describe, expect, it } from 'vitest';
import { hostToUrlRegex } from '@/lib/browser-scope';
import { dom, flt, hdr } from '@/lib/test-helpers';
import { DEFAULT_RESOURCE_TYPES } from '@/lib/types';
import {
  createFilter,
  createGroup,
  duplicateGroup,
  enableOnlyGroup,
  evaluateTabMatch,
  isResourceFilterVisible,
  isStateReadyToApply,
  pluralize,
  removeGroup,
  setAllGroupsEnabled,
  sortHeaders,
} from './editor-utils';

describe('Svelte editor utilities', () => {
  it('creates, duplicates, toggles, and removes profiles cleanly', () => {
    expect(createGroup(3)).toMatchObject({
      name: 'Profile 3',
      enabled: true,
      resourceTypes: DEFAULT_RESOURCE_TYPES,
      requestHeaders: [],
      browserFilters: [],
    });

    const src = {
      ...createGroup(1),
      id: 'source',
      requestHeaders: [hdr('X-Test', 'yes', { id: 'header-1' })],
      filters: [flt('example.test', { id: 'filter-1' })],
    };
    const copy = duplicateGroup(src);
    expect(copy.id).not.toBe(src.id);
    expect(copy.requestHeaders[0].id).not.toBe('header-1');
    expect(copy.filters[0].id).not.toBe('filter-1');
    expect(copy.requestHeaders[0].name).toBe('X-Test');

    const [a, b, c] = [
      { ...createGroup(1), id: 'first', enabled: true },
      { ...createGroup(2), id: 'second', enabled: false },
      { ...createGroup(3), id: 'third', enabled: true },
    ];
    const onlyB = enableOnlyGroup({ activeGroupId: a.id, groups: [a, b, c] }, b.id);
    expect([onlyB.activeGroupId, onlyB.groups.map((g) => g.enabled)]).toEqual([
      b.id,
      [false, true, false],
    ]);

    const off = setAllGroupsEnabled({ activeGroupId: b.id, groups: [a, b] }, false);
    expect([
      off.activeGroupId,
      off.groups.map((g) => g.enabled),
      setAllGroupsEnabled(off, true).groups.map((g) => g.enabled),
    ]).toEqual([b.id, [false, false], [true, true]]);

    expect(removeGroup({ activeGroupId: a.id, groups: [a, b, c] }, b.id)).toMatchObject({
      activeGroupId: a.id,
      groups: [a, c],
    });
    expect(removeGroup({ activeGroupId: b.id, groups: [a, b, c] }, b.id).activeGroupId).toBe(c.id);
    expect(removeGroup({ activeGroupId: a.id, groups: [a] }, a.id).groups).toHaveLength(1);
  });

  it('handles resource visibility, sorting, draft readiness, filter prefill, pluralize, and tab matching', () => {
    expect([
      isResourceFilterVisible([...DEFAULT_RESOURCE_TYPES]),
      isResourceFilterVisible(['main_frame']),
    ]).toEqual([false, true]);
    expect(
      sortHeaders([hdr('X-Header-10', 'b', { id: '2' }), hdr('X-Header-2', 'a', { id: '1' })]).map(
        (h) => h.id,
      ),
    ).toEqual(['1', '2']);

    const draft = { ...createGroup(1), requestHeaders: [hdr('', '', { id: 'new' })] };
    expect(isStateReadyToApply({ activeGroupId: draft.id, groups: [draft] })).toBe(false);
    expect(
      isStateReadyToApply({
        activeGroupId: draft.id,
        groups: [{ ...draft, requestHeaders: [hdr('X-Debug', 'enabled', { id: 'new' })] }],
      }),
    ).toBe(true);

    expect(createFilter(hostToUrlRegex('api.example.com'))).toMatchObject({
      enabled: true,
      matchType: 'regex',
      pattern: '^https?://(?:[^/]+\\.)?api\\.example\\.com(?::[0-9]+)?(?:/|$)',
    });
    expect(createFilter('')).toMatchObject({ enabled: true, matchType: 'contains', pattern: '' });
    expect([
      pluralize(0, 'rule'),
      pluralize(1, 'rule'),
      pluralize(2, 'rule'),
      pluralize(1, 'issue'),
    ]).toEqual(['0 rules', '1 rule', '2 rules', '1 issue']);

    const matched = {
      ...createGroup(1),
      id: 'matched',
      requestHeaders: [hdr('X-Env', 'dev')],
      domainFilters: [dom('example.com')],
      filters: [flt('api.example.com/v1', { matchType: 'contains' })],
    };
    const excluded = {
      ...createGroup(2),
      id: 'excluded',
      requestHeaders: [hdr('X-No', '1', { id: 'h2' })],
      domainFilters: [dom('api.example.com', { id: 'd2', excluded: true })],
    };
    const wrongTab = {
      ...createGroup(3),
      id: 'wrong-tab',
      requestHeaders: [hdr('X-Tab', '1', { id: 'h3' })],
      browserFilters: [
        { id: 'b1', enabled: true, type: 'tab' as const, scopeId: 99, label: 'Other' },
      ],
    };
    const tab = {
      url: 'https://api.example.com/v1/users',
      hostname: 'api.example.com',
      tabId: 42,
      windowId: 1,
    };

    expect(
      evaluateTabMatch({ activeGroupId: matched.id, groups: [matched, excluded, wrongTab] }, tab),
    ).toEqual({ kind: 'matched', hostname: tab.hostname, profileNames: [matched.name] });
    expect(
      evaluateTabMatch({ activeGroupId: excluded.id, groups: [excluded, wrongTab] }, tab),
    ).toEqual({ kind: 'unmatched', hostname: tab.hostname });

    const empty = { activeGroupId: 'p1', groups: [{ ...createGroup(1), id: 'p1' }] };
    expect([
      evaluateTabMatch(setAllGroupsEnabled(empty, false), tab),
      evaluateTabMatch(empty, tab),
      evaluateTabMatch(empty, null),
    ]).toEqual([{ kind: 'paused' }, { kind: 'no-rules' }, { kind: 'unavailable' }]);
  });
});
