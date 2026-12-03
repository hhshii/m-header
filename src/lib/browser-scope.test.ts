import { describe, expect, it, vi } from 'vitest';
import { hasDynamicBrowserScope, resolveTabIdsByGroup } from './browser-scope';
import { DEFAULT_RESOURCE_TYPES } from './resource-types';
import type { HeaderState } from './types';

describe('resolveTabIdsByGroup', () => {
  it('combines direct tabs with current window and tab-group membership', async () => {
    const queryTabs = vi.fn(async (query: chrome.tabs.QueryInfo) => {
      if (query.windowId === 7) return [{ id: 11 }, { id: 12 }];
      if (query.groupId === 3) return [{ id: 12 }, { id: 13 }];
      return [];
    });
    const state = createState([
      { id: 'b1', enabled: true, type: 'tab', scopeId: 10, label: 'Tab 10' },
      { id: 'b2', enabled: true, type: 'window', scopeId: 7, label: 'Window 7' },
      { id: 'b3', enabled: true, type: 'tab-group', scopeId: 3, label: 'Group 3' },
    ]);

    await expect(resolveTabIdsByGroup(state, queryTabs)).resolves.toEqual({
      g1: [10, 11, 12, 13],
    });
  });

  it('returns an empty scope when matching tabs no longer exist', async () => {
    const state = createState([
      { id: 'b1', enabled: true, type: 'window', scopeId: 7, label: 'Closed window' },
    ]);

    await expect(resolveTabIdsByGroup(state, vi.fn().mockResolvedValue([]))).resolves.toEqual({
      g1: [],
    });
  });
});

describe('hasDynamicBrowserScope', () => {
  it('returns true only when an enabled group has an enabled window or tab-group filter', () => {
    expect(hasDynamicBrowserScope(createState([]))).toBe(false);
    expect(
      hasDynamicBrowserScope(
        createState([{ id: 'b1', enabled: true, type: 'tab', scopeId: 10, label: 'Tab 10' }]),
      ),
    ).toBe(false);
    expect(
      hasDynamicBrowserScope(
        createState([{ id: 'b1', enabled: false, type: 'window', scopeId: 7, label: 'Window 7' }]),
      ),
    ).toBe(false);
    expect(
      hasDynamicBrowserScope(
        createState([{ id: 'b1', enabled: true, type: 'window', scopeId: 7, label: 'Window 7' }]),
      ),
    ).toBe(true);
    expect(
      hasDynamicBrowserScope(
        createState([{ id: 'b1', enabled: true, type: 'tab-group', scopeId: 3, label: 'Group 3' }]),
      ),
    ).toBe(true);

    const disabledGroup = createState([
      { id: 'b1', enabled: true, type: 'tab-group', scopeId: 3, label: 'Group 3' },
    ]);
    disabledGroup.groups[0].enabled = false;
    expect(hasDynamicBrowserScope(disabledGroup)).toBe(false);
  });
});

function createState(
  browserFilters: NonNullable<HeaderState['groups'][number]['browserFilters']>,
): HeaderState {
  return {
    activeGroupId: 'g1',
    groups: [
      {
        id: 'g1',
        name: 'Profile 1',
        enabled: true,
        requestHeaders: [],
        responseHeaders: [],
        filters: [],
        browserFilters,
        redirects: [],
        resourceTypes: DEFAULT_RESOURCE_TYPES,
      },
    ],
  };
}
