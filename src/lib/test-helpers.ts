import { vi } from 'vitest';
import {
  DEFAULT_RESOURCE_TYPES,
  type CookieEntry,
  type DomainFilter,
  type HeaderGroup,
  type HeaderState,
  type RequestHeaderEntry,
  type UrlFilter,
  type UrlRedirect,
} from './types';

export const hdr = (
  name: string,
  value = 'yes',
  o: Partial<RequestHeaderEntry> = {},
): RequestHeaderEntry => ({
  id: 'h1',
  enabled: true,
  name,
  value,
  operation: 'set',
  ...o,
});
export const flt = (pattern: string, o: Partial<UrlFilter> = {}): UrlFilter => ({
  id: 'f1',
  enabled: true,
  pattern,
  ...o,
});
export const dom = (domain: string, o: Partial<DomainFilter> = {}): DomainFilter => ({
  id: 'd1',
  enabled: true,
  domain,
  excluded: false,
  target: 'request',
  ...o,
});
export const ck = (name: string, value = 'local', o: Partial<CookieEntry> = {}): CookieEntry => ({
  id: 'c1',
  enabled: true,
  name,
  value,
  attributes: '',
  operation: 'append',
  ...o,
});
export const rdr = (targetUrl: string, o: Partial<UrlRedirect> = {}): UrlRedirect => ({
  id: 'r1',
  enabled: true,
  targetUrl,
  ...o,
});
export const mkGroup = (o: Partial<HeaderGroup> = {}): HeaderGroup => ({
  id: 'g1',
  name: 'Profile 1',
  enabled: true,
  requestHeaders: [],
  responseHeaders: [],
  filters: [],
  redirects: [],
  resourceTypes: DEFAULT_RESOURCE_TYPES,
  ...o,
});
export const mkState = (
  g: Partial<HeaderGroup> | HeaderGroup[] = {},
  extra: Partial<HeaderState> = {},
): HeaderState => {
  const groups = Array.isArray(g) ? g : [mkGroup(g)];
  return { activeGroupId: groups[0].id, groups, ...extra };
};

export function deferred<T>() {
  let resolve!: (v: T | PromiseLike<T>) => void;
  return { promise: new Promise<T>((r) => (resolve = r)), resolve };
}

export function createRuleStore() {
  const rules: chrome.declarativeNetRequest.Rule[] = [];
  return {
    rules,
    get: vi.fn(async () => [...rules]),
    update: vi.fn(async (o: chrome.declarativeNetRequest.UpdateRuleOptions) => {
      const rm = new Set(o.removeRuleIds || []);
      rules.splice(0, rules.length, ...rules.filter((r) => !rm.has(r.id)), ...(o.addRules || []));
    }),
  };
}

export function stubChromeStorage(
  localInit: Record<string, unknown> = {},
  syncInit: Record<string, unknown> = {},
) {
  const makeArea = (store: Record<string, unknown>) => ({
    store,
    get: vi.fn(async (keys: string | string[] | null) =>
      keys === null
        ? { ...store }
        : Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map((k) => [k, store[k]])),
    ),
    set: vi.fn(async (items: Record<string, unknown>) => void Object.assign(store, items)),
    remove: vi.fn(async (keys: string | string[]) => {
      for (const k of Array.isArray(keys) ? keys : [keys]) delete store[k];
    }),
  });
  const local = makeArea(localInit);
  const sync = makeArea(syncInit);
  const listeners = new Set<
    (c: Record<string, chrome.storage.StorageChange>, area: string) => void
  >();
  const addListener = vi.fn((fn) => listeners.add(fn));
  const removeListener = vi.fn((fn) => listeners.delete(fn));
  const storage = { local, sync, onChanged: { addListener, removeListener } };
  vi.stubGlobal('chrome', { storage });
  return {
    localStore: local.store,
    syncStore: sync.store,
    local,
    sync,
    addListener,
    removeListener,
    storage,
    emitChange: (c: Record<string, chrome.storage.StorageChange>, area: string) =>
      listeners.forEach((fn) => fn(c, area)),
  };
}
