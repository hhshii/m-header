import { describe, expect, it } from 'vitest';
import { hostToUrlRegex } from '@/lib/current-host';
import { DEFAULT_RESOURCE_TYPES } from '@/lib/resource-types';
import type { HeaderGroup } from '@/lib/types';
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
  it('creates a complete empty profile with default resource types', () => {
    const group = createGroup(3);

    expect(group.name).toBe('Profile 3');
    expect(group.enabled).toBe(true);
    expect(group.resourceTypes).toEqual(DEFAULT_RESOURCE_TYPES);
    expect(group.requestHeaders).toEqual([]);
    expect(group.browserFilters).toEqual([]);
  });

  it('duplicates nested rows with fresh identities', () => {
    const source: HeaderGroup = {
      ...createGroup(1),
      id: 'source',
      requestHeaders: [
        { id: 'header-1', enabled: true, name: 'X-Test', value: 'yes', operation: 'set' },
      ],
      filters: [{ id: 'filter-1', enabled: true, pattern: 'example.test' }],
    };

    const copy = duplicateGroup(source);

    expect(copy.id).not.toBe(source.id);
    expect(copy.requestHeaders[0].id).not.toBe(source.requestHeaders[0].id);
    expect(copy.filters[0].id).not.toBe(source.filters[0].id);
    expect(copy.requestHeaders[0].name).toBe('X-Test');
  });

  it('enables only the requested profile and selects it', () => {
    const first = { ...createGroup(1), id: 'first', enabled: true };
    const second = { ...createGroup(2), id: 'second', enabled: false };
    const third = { ...createGroup(3), id: 'third', enabled: true };

    const state = enableOnlyGroup(
      { activeGroupId: first.id, groups: [first, second, third] },
      second.id,
    );

    expect(state.activeGroupId).toBe(second.id);
    expect(state.groups.map((group) => group.enabled)).toEqual([false, true, false]);
  });

  it('enables or disables all profiles without changing the selection', () => {
    const first = { ...createGroup(1), id: 'first', enabled: true };
    const second = { ...createGroup(2), id: 'second', enabled: false };
    const source = { activeGroupId: second.id, groups: [first, second] };

    const disabled = setAllGroupsEnabled(source, false);
    const enabled = setAllGroupsEnabled(disabled, true);

    expect(disabled.activeGroupId).toBe(second.id);
    expect(disabled.groups.map((group) => group.enabled)).toEqual([false, false]);
    expect(enabled.groups.map((group) => group.enabled)).toEqual([true, true]);
  });

  it('removes a profile without changing an unrelated selection', () => {
    const first = { ...createGroup(1), id: 'first' };
    const second = { ...createGroup(2), id: 'second' };
    const third = { ...createGroup(3), id: 'third' };

    const state = removeGroup(
      { activeGroupId: first.id, groups: [first, second, third] },
      second.id,
    );

    expect(state.activeGroupId).toBe(first.id);
    expect(state.groups.map((group) => group.id)).toEqual(['first', 'third']);
  });

  it('selects the nearest remaining profile after deleting the active one', () => {
    const first = { ...createGroup(1), id: 'first' };
    const second = { ...createGroup(2), id: 'second' };
    const third = { ...createGroup(3), id: 'third' };

    const state = removeGroup(
      { activeGroupId: second.id, groups: [first, second, third] },
      second.id,
    );

    expect(state.activeGroupId).toBe(third.id);
    expect(removeGroup({ activeGroupId: first.id, groups: [first] }, first.id).groups).toHaveLength(
      1,
    );
  });

  it('recognizes default resource visibility and sorts header names naturally', () => {
    expect(isResourceFilterVisible([...DEFAULT_RESOURCE_TYPES])).toBe(false);
    expect(isResourceFilterVisible(['main_frame'])).toBe(true);

    const headers = [
      { id: '2', enabled: true, name: 'X-Header-10', value: 'b', operation: 'set' as const },
      { id: '1', enabled: true, name: 'X-Header-2', value: 'a', operation: 'set' as const },
    ];
    expect(sortHeaders(headers).map((header) => header.id)).toEqual(['1', '2']);
  });

  it('keeps incomplete enabled rows as drafts until they are ready to apply', () => {
    const group = createGroup(1);
    group.requestHeaders = [
      { id: 'new-header', enabled: true, name: '', value: '', operation: 'set' },
    ];
    const state = { activeGroupId: group.id, groups: [group] };

    expect(isStateReadyToApply(state)).toBe(false);
    expect(
      isStateReadyToApply({
        ...state,
        groups: [
          {
            ...group,
            requestHeaders: [
              {
                ...group.requestHeaders[0],
                name: 'X-Debug',
                value: 'enabled',
              },
            ],
          },
        ],
      }),
    ).toBe(true);
  });

  it('creates a regex filter when prefilled with the current host regex and falls back to contains when blank', () => {
    const prefilled = createFilter(hostToUrlRegex('api.example.com'));
    const fallback = createFilter('');

    expect(prefilled).toMatchObject({
      enabled: true,
      matchType: 'regex',
      pattern: '^https?://(?:[^/]+\\.)?api\\.example\\.com(?::[0-9]+)?(?:/|$)',
    });
    expect(fallback).toMatchObject({
      enabled: true,
      matchType: 'contains',
      pattern: '',
    });
  });

  it('formats singular and plural counts cleanly', () => {
    expect(pluralize(0, 'rule')).toBe('0 rules');
    expect(pluralize(1, 'rule')).toBe('1 rule');
    expect(pluralize(2, 'rule')).toBe('2 rules');
    expect(pluralize(1, 'issue')).toBe('1 issue');
  });

  it('evaluates active tab matching across filters, domains, and browser scopes', () => {
    const matched = {
      ...createGroup(1),
      id: 'matched',
      requestHeaders: [
        { id: 'h1', enabled: true, name: 'X-Env', value: 'dev', operation: 'set' as const },
      ],
      domainFilters: [
        {
          id: 'd1',
          enabled: true,
          domain: 'example.com',
          excluded: false,
          target: 'request' as const,
        },
      ],
      filters: [
        { id: 'f1', enabled: true, pattern: 'api.example.com/v1', matchType: 'contains' as const },
      ],
    };
    const excluded = {
      ...createGroup(2),
      id: 'excluded',
      requestHeaders: [
        { id: 'h2', enabled: true, name: 'X-No', value: '1', operation: 'set' as const },
      ],
      domainFilters: [
        {
          id: 'd2',
          enabled: true,
          domain: 'api.example.com',
          excluded: true,
          target: 'request' as const,
        },
      ],
    };
    const wrongTab = {
      ...createGroup(3),
      id: 'wrong-tab',
      requestHeaders: [
        { id: 'h3', enabled: true, name: 'X-Tab', value: '1', operation: 'set' as const },
      ],
      browserFilters: [
        { id: 'b1', enabled: true, type: 'tab' as const, scopeId: 99, label: 'Other tab' },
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
  });

  it('distinguishes paused profiles, missing rules, and an unavailable web page', () => {
    const profile = createGroup(1);
    const state = { activeGroupId: profile.id, groups: [profile] };
    const tab = { url: 'https://example.com/', hostname: 'example.com' };

    expect(evaluateTabMatch(setAllGroupsEnabled(state, false), tab)).toEqual({
      kind: 'paused',
    });
    expect(evaluateTabMatch(state, tab)).toEqual({ kind: 'no-rules' });
    expect(evaluateTabMatch(state, null)).toEqual({ kind: 'unavailable' });
  });
});
