import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  captureCurrentBrowserScope,
  hasDynamicBrowserScope,
  hostToUrlRegex,
  resolveTabIdsByGroup,
} from './browser-scope';
import { mkGroup, mkState } from './test-helpers';
import type { BrowserScopeFilter } from './types';

describe('captureCurrentBrowserScope', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('rejects the extension editor as a target tab while allowing its window', async () => {
    const base = 'chrome-extension://ghc/';
    vi.stubGlobal('chrome', {
      runtime: { getURL: () => base },
      tabs: { query: async () => [{ id: 7, windowId: 5, url: base + 'options.html' }] },
    });
    await expect(captureCurrentBrowserScope('tab')).rejects.toThrow('toolbar');
    await expect(captureCurrentBrowserScope('window')).resolves.toMatchObject({ scopeId: 5 });
  });
});

describe('resolveTabIdsByGroup & hasDynamicBrowserScope', () => {
  it('shares one lookup per scope per refresh without pinning old tab membership', async () => {
    const group = mkGroup({
      browserFilters: [{ id: 'w', enabled: true, type: 'window', scopeId: 4, label: 'Window 4' }],
    });
    const state = mkState([group, { ...group, id: 'other' }]);
    const query = vi
      .fn()
      .mockResolvedValueOnce([{ id: 8 }])
      .mockResolvedValueOnce([{ id: 9 }]);
    expect(await resolveTabIdsByGroup(state, query)).toEqual({ g1: [8], other: [8] });
    expect(await resolveTabIdsByGroup(state, query)).toEqual({ g1: [9], other: [9] });
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('combines direct tabs with window and tab-group membership and handles empty scopes', async () => {
    const queryTabs = vi.fn(async (q: chrome.tabs.QueryInfo) =>
      q.windowId === 7 ? [{ id: 11 }, { id: 12 }] : q.groupId === 3 ? [{ id: 12 }, { id: 13 }] : [],
    );
    const state = mkState({
      browserFilters: [
        { id: 'b1', enabled: true, type: 'tab', scopeId: 10, label: 'Tab 10' },
        { id: 'b2', enabled: true, type: 'window', scopeId: 7, label: 'Window 7' },
        { id: 'b3', enabled: true, type: 'tab-group', scopeId: 3, label: 'Group 3' },
      ],
    });
    await expect(resolveTabIdsByGroup(state, queryTabs)).resolves.toEqual({ g1: [10, 11, 12, 13] });

    const closed = mkState({
      browserFilters: [{ id: 'b1', enabled: true, type: 'window', scopeId: 7, label: 'Closed' }],
    });
    await expect(resolveTabIdsByGroup(closed, vi.fn().mockResolvedValue([]))).resolves.toEqual({
      g1: [],
    });
  });

  it.each<[string, boolean, BrowserScopeFilter[], boolean]>([
    ['none', true, [], false],
    ['tab only', true, [{ id: 'b1', enabled: true, type: 'tab', scopeId: 10, label: 'T' }], false],
    [
      'disabled window',
      true,
      [{ id: 'b1', enabled: false, type: 'window', scopeId: 7, label: 'W' }],
      false,
    ],
    [
      'enabled window',
      true,
      [{ id: 'b1', enabled: true, type: 'window', scopeId: 7, label: 'W' }],
      true,
    ],
    [
      'enabled tab-group',
      true,
      [{ id: 'b1', enabled: true, type: 'tab-group', scopeId: 3, label: 'G' }],
      true,
    ],
    [
      'disabled group',
      false,
      [{ id: 'b1', enabled: true, type: 'tab-group', scopeId: 3, label: 'G' }],
      false,
    ],
  ])('hasDynamicBrowserScope (%s) -> %s', (_label, enabled, browserFilters, expected) => {
    expect(hasDynamicBrowserScope(mkState([mkGroup({ enabled, browserFilters })]))).toBe(expected);
  });
});

describe('hostToUrlRegex', () => {
  it.each([
    ['docs.example.com', '^https?://(?:[^/]+\\.)?docs\\.example\\.com(?::[0-9]+)?(?:/|$)'],
    [' .Example.COM. ', '^https?://(?:[^/]+\\.)?example\\.com(?::[0-9]+)?(?:/|$)'],
    ['', ''],
    ['[::1]', '^https?://\\[::1\\](?::[0-9]+)?(?:/|$)'],
    ['::1', '^https?://\\[::1\\](?::[0-9]+)?(?:/|$)'],
    ['[2001:DB8::1]', '^https?://\\[2001:db8::1\\](?::[0-9]+)?(?:/|$)'],
    ['[]', ''],
  ])('hostToUrlRegex(%j)', (input, expected) => {
    expect(hostToUrlRegex(input)).toBe(expected);
  });

  it('matches IPv6 loopback accurately', () => {
    const rx = new RegExp(hostToUrlRegex('[::1]'));
    expect(rx.test('http://[::1]:3000/api')).toBe(true);
    expect(rx.test('https://[::1]')).toBe(true);
    expect(rx.test('http://[::12]/')).toBe(false);
  });
});
