import { isProfileEnabled, type BrowserScopeType, type HeaderState } from './types';

type QueryTabs = (query: chrome.tabs.QueryInfo) => Promise<Array<{ id?: number }>>;
export const hasDynamicBrowserScope = (s: HeaderState) =>
  s.groups.some(
    (g) => isProfileEnabled(g) && g.browserFilters?.some((r) => r.enabled && r.type !== 'tab'),
  );

export async function resolveTabIdsByGroup(state: HeaderState, query: QueryTabs) {
  const lookups = new Map<string, Promise<number[]>>();
  const result: Record<string, number[]> = Object.create(null);
  const resolve = (type: BrowserScopeType, id: number) => {
    if (type === 'tab') return Promise.resolve([id]);
    const k = type + id;
    let req = lookups.get(k);
    if (!req) {
      req = query(type === 'window' ? { windowId: id } : { groupId: id }).then(
        (tabs) => tabs.flatMap((t) => (typeof t.id === 'number' ? [t.id] : [])),
        () => [],
      );
      lookups.set(k, req);
    }
    return req;
  };
  await Promise.all(
    state.groups.map(async (g) => {
      const scopes = isProfileEnabled(g) ? g.browserFilters?.filter((r) => r.enabled) : undefined;
      if (!scopes?.length) return;
      const lists = await Promise.all(scopes.map((r) => resolve(r.type, r.scopeId)));
      result[g.id] = [...new Set(lists.flat())].sort((a, b) => a - b);
    }),
  );
  return result;
}

const activeTab = async () =>
  typeof chrome !== 'undefined' && chrome.tabs?.query
    ? (await chrome.tabs.query({ active: true, currentWindow: true }))[0]
    : undefined;

export async function captureCurrentBrowserScope(type: BrowserScopeType) {
  const tab = await activeTab();
  if (!tab) throw new Error('Open the extension on an active browser tab.');
  if (type === 'tab' && tab.url?.startsWith(chrome.runtime.getURL('')))
    throw new Error('Open GHC from the toolbar on the tab you want to target.');
  const scopeId = { tab: tab.id, window: tab.windowId, 'tab-group': tab.groupId }[type];
  if (scopeId === undefined || scopeId < 0) throw new Error(`No active ${type} was found.`);
  const kind = { tab: 'Tab', window: 'Window', 'tab-group': 'Tab group' }[type];
  return { type, scopeId, label: (type === 'tab' && tab.title) || `${kind} ${scopeId}` };
}

export async function currentPage() {
  const tab = await activeTab();
  if (!tab?.url || !URL.canParse(tab.url)) return null;
  const { hostname, protocol } = new URL(tab.url);
  if (!/^https?:$/.test(protocol)) return null;
  return { url: tab.url, hostname, tabId: tab.id, windowId: tab.windowId, groupId: tab.groupId };
}

export function hostToUrlRegex(host: string) {
  const name = host
    .trim()
    .toLowerCase()
    .replace(/^\.+|\.+$/g, '');
  if (!name || name === '[]') return '';
  const esc = name.replace(/[.*+?${}()|[\]\\]/g, '\\$&');
  let domain = '(?:[^/]+\\.)?' + esc;
  if (name.includes(':')) domain = name.startsWith('[') ? esc : `\\[${esc}\\]`;
  return `^https?://${domain}(?::[0-9]+)?(?:/|$)`;
}

export async function getCurrentHostRegex() {
  const host =
    typeof chrome === 'undefined' || !chrome.tabs?.query
      ? window.location.hostname
      : (await currentPage())?.hostname;
  return hostToUrlRegex(host ?? '');
}
