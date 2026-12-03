import type { BrowserScopeFilter, BrowserScopeType, HeaderState } from './types';

type QueryTabs = (query: chrome.tabs.QueryInfo) => Promise<Array<Pick<chrome.tabs.Tab, 'id'>>>;

export function hasDynamicBrowserScope(state: HeaderState): boolean {
  return state.groups.some(
    (group) =>
      group.enabled &&
      (group.browserFilters || []).some(
        (filter) => filter.enabled && (filter.type === 'window' || filter.type === 'tab-group'),
      ),
  );
}

export async function resolveTabIdsByGroup(
  state: HeaderState,
  queryTabs: QueryTabs,
): Promise<Record<string, number[]>> {
  const entries = await Promise.all(
    state.groups.map(async (group) => {
      const filters = (group.browserFilters || []).filter((filter) => filter.enabled);
      if (!filters.length) return [group.id, undefined] as const;

      const tabIds = new Set<number>();
      await Promise.all(
        filters.map(async (filter) => {
          if (filter.type === 'tab') {
            tabIds.add(filter.scopeId);
            return;
          }

          const tabs = await queryTabs(
            filter.type === 'window' ? { windowId: filter.scopeId } : { groupId: filter.scopeId },
          ).catch(() => []);
          tabs.forEach((tab) => {
            if (typeof tab.id === 'number') tabIds.add(tab.id);
          });
        }),
      );

      return [group.id, [...tabIds].sort((left, right) => left - right)] as const;
    }),
  );

  return Object.fromEntries(
    entries.filter((entry): entry is readonly [string, number[]] => entry[1] !== undefined),
  );
}

export async function captureCurrentBrowserScope(
  type: BrowserScopeType,
): Promise<Omit<BrowserScopeFilter, 'id' | 'enabled'>> {
  if (typeof chrome === 'undefined' || !chrome.tabs?.query) {
    throw new Error('Browser scope filters are only available inside the extension.');
  }

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) throw new Error('No active browser tab was found.');

  if (type === 'tab') {
    if (typeof tab.id !== 'number') throw new Error('The active tab does not have an ID.');
    return { type, scopeId: tab.id, label: tab.title || `Tab ${tab.id}` };
  }

  if (type === 'window') {
    if (typeof tab.windowId !== 'number') throw new Error('The active window does not have an ID.');
    return { type, scopeId: tab.windowId, label: `Window ${tab.windowId}` };
  }

  if (typeof tab.groupId !== 'number' || tab.groupId < 0) {
    throw new Error('The active tab is not in a tab group.');
  }
  return { type, scopeId: tab.groupId, label: `Tab group ${tab.groupId}` };
}
