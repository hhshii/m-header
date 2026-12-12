import {
  isProfileEnabled,
  type BrowserScopeFilter,
  type BrowserScopeType,
  type HeaderState,
} from './types';

type QueryTabs = (query: chrome.tabs.QueryInfo) => Promise<Array<Pick<chrome.tabs.Tab, 'id'>>>;

export const hasDynamicBrowserScope = (state: HeaderState): boolean =>
  state.groups.some(
    (g) =>
      isProfileEnabled(g, Date.now()) &&
      (g.browserFilters || []).some(
        (f) => f.enabled && (f.type === 'window' || f.type === 'tab-group'),
      ),
  );

export async function resolveTabIdsByGroup(
  state: HeaderState,
  queryTabs: QueryTabs,
): Promise<Record<string, number[]>> {
  const entries = await Promise.all(
    state.groups.map(async (g) => {
      if (!isProfileEnabled(g, Date.now())) return undefined;
      const filters = (g.browserFilters || []).filter((f) => f.enabled);
      if (!filters.length) return undefined;
      const tabIds = new Set<number>();
      await Promise.all(
        filters.map(async (f) => {
          if (f.type === 'tab') return tabIds.add(f.scopeId);
          const tabs = await queryTabs(
            f.type === 'window' ? { windowId: f.scopeId } : { groupId: f.scopeId },
          ).catch(() => []);
          for (const tab of tabs) if (typeof tab.id === 'number') tabIds.add(tab.id);
        }),
      );
      return [g.id, [...tabIds].sort((a, b) => a - b)] as const;
    }),
  );
  return Object.fromEntries(entries.filter((e): e is readonly [string, number[]] => Boolean(e)));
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
    if (tab.url?.startsWith(chrome.runtime.getURL(''))) {
      throw new Error('Open GHC from the toolbar on the tab you want to target.');
    }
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

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function hostToUrlRegex(host: string): string {
  const trimmed = host.trim();
  if (!trimmed) return '';
  const bracketed = trimmed.startsWith('[') && trimmed.endsWith(']');
  if (bracketed || trimmed.includes(':')) {
    const raw = bracketed ? trimmed.slice(1, -1).trim() : trimmed;
    return raw && raw.includes(':')
      ? `^https?://\\[${escapeRegex(raw.toLowerCase())}\\](?::[0-9]+)?(?:/|$)`
      : '';
  }
  const normalized = trimmed.replace(/^\.+|\.+$/g, '').toLowerCase();
  return normalized
    ? `^https?://(?:[^/]+\\.)?${normalized.split('.').map(escapeRegex).join('\\.')}(?::[0-9]+)?(?:/|$)`
    : '';
}

export async function getCurrentHostRegex(): Promise<string> {
  if (typeof chrome === 'undefined' || !chrome.tabs?.query)
    return hostToUrlRegex(window.location.hostname);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url) return '';
  try {
    const url = new URL(tab.url);
    return url.protocol === 'http:' || url.protocol === 'https:'
      ? hostToUrlRegex(url.hostname)
      : '';
  } catch {
    return '';
  }
}
