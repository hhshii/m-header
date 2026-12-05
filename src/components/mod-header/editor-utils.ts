import { countEnabledGroupRules, normalizeDomain } from '@/lib/dnr';
import { isRegexFilterTarget } from '@/lib/regex-filters';
import {
  DEFAULT_RESOURCE_TYPES,
  RESOURCE_TYPES,
  type CookieEntry,
  type CspDirective,
  type HeaderGroup,
  type HeaderOperation,
  type HeaderState,
  type RequestHeaderEntry,
  type ResourceType,
  type UrlFilter,
  type UrlRedirect,
} from '@/lib/types';
import { createId } from '@/lib/utils';
import { validateHeaderState } from '@/lib/validation';

export type ActiveTabInfo = {
  url: string;
  hostname: string;
  tabId?: number;
  windowId?: number;
  groupId?: number;
};
export type TabMatchSummary =
  | { kind: 'unavailable' | 'paused' | 'no-rules' }
  | { kind: 'unmatched'; hostname: string }
  | { kind: 'matched'; hostname: string; profileNames: string[] };

export const pluralize = (n: number, singular: string, plural = `${singular}s`): string =>
  `${n} ${n === 1 ? singular : plural}`;
export const isStateReadyToApply = (state: HeaderState): boolean =>
  validateHeaderState(state).length === 0;

export const createGroup = (index: number): HeaderGroup => ({
  id: createId('profile'),
  name: `Profile ${index}`,
  enabled: true,
  requestHeaders: [],
  responseHeaders: [],
  filters: [],
  domainFilters: [],
  browserFilters: [],
  requestMethods: [],
  requestCookies: [],
  responseCookies: [],
  cspDirectives: [],
  redirects: [],
  resourceTypes: [...DEFAULT_RESOURCE_TYPES],
});

const cloneList = <T extends { id: string }>(items: T[] | undefined, prefix: string): T[] =>
  (items || []).map((item) => ({ ...item, id: createId(prefix) }));

export const duplicateGroup = (g: HeaderGroup): HeaderGroup => ({
  ...g,
  id: createId('profile'),
  name: `${g.name} Copy`,
  requestHeaders: cloneList(g.requestHeaders, 'header'),
  responseHeaders: cloneList(g.responseHeaders, 'header'),
  filters: cloneList(g.filters, 'filter'),
  domainFilters: cloneList(g.domainFilters, 'domain'),
  browserFilters: cloneList(g.browserFilters, 'scope'),
  requestCookies: cloneList(g.requestCookies, 'cookie'),
  responseCookies: cloneList(g.responseCookies, 'cookie'),
  cspDirectives: cloneList(g.cspDirectives, 'csp'),
  redirects: cloneList(g.redirects, 'redirect'),
  requestMethods: [...(g.requestMethods || [])],
  resourceTypes: [...g.resourceTypes],
});

export const enableOnlyGroup = (s: HeaderState, id: string): HeaderState =>
  s.groups.some((g) => g.id === id)
    ? { ...s, activeGroupId: id, groups: s.groups.map((g) => ({ ...g, enabled: g.id === id })) }
    : s;

export const setAllGroupsEnabled = (s: HeaderState, enabled: boolean): HeaderState => ({
  ...s,
  groups: s.groups.map((g) => ({ ...g, enabled })),
});

export function removeGroup(s: HeaderState, id: string): HeaderState {
  const idx = s.groups.length > 1 ? s.groups.findIndex((g) => g.id === id) : -1;
  if (idx < 0) return s;
  const groups = s.groups.filter((g) => g.id !== id);
  return {
    ...s,
    groups,
    activeGroupId:
      s.activeGroupId === id ? groups[Math.min(idx, groups.length - 1)].id : s.activeGroupId,
  };
}

export const createHeader = (
  name = '',
  operation: HeaderOperation = 'set',
): RequestHeaderEntry => ({ id: createId('header'), enabled: true, name, value: '', operation });
export const createFilter = (pattern = ''): UrlFilter => ({
  id: createId('filter'),
  enabled: true,
  pattern,
  matchType: pattern.startsWith('^') ? 'regex' : 'contains',
});
export const createRedirect = (): UrlRedirect => ({
  id: createId('redirect'),
  enabled: true,
  sourcePattern: '',
  sourceType: 'contains',
  targetUrl: '',
});
export const createCookie = (operation: CookieEntry['operation']): CookieEntry => ({
  id: createId('cookie'),
  enabled: true,
  name: '',
  value: '',
  attributes: '',
  operation,
});
export const createCspDirective = (): CspDirective => ({
  id: createId('csp'),
  enabled: true,
  name: 'default-src',
  value: "'self'",
});

export const patchItem = <T extends { id: string }>(
  items: T[],
  id: string,
  patch: Partial<T>,
): T[] => items.map((i) => (i.id === id ? { ...i, ...patch } : i));
export const compareText = (a: string, b: string): number =>
  a.trim().localeCompare(b.trim(), undefined, { numeric: true, sensitivity: 'base' });
export const sortHeaders = (items: RequestHeaderEntry[]): RequestHeaderEntry[] =>
  [...items].sort(
    (a, b) =>
      compareText(a.name, b.name) ||
      compareText(a.value, b.value) ||
      compareText(a.operation, b.operation),
  );
export const sortBy = <T>(items: T[], sel: (item: T) => string): T[] =>
  [...items].sort((a, b) => compareText(sel(a), sel(b)));

export function toggleOrdered<T>(
  order: readonly T[],
  current: T[],
  item: T,
  enabled: boolean,
): T[] {
  const selected = new Set(current);
  if (enabled) selected.add(item);
  else selected.delete(item);
  return order.filter((entry) => selected.has(entry));
}

export const toggleResourceType = (
  rts: ResourceType[],
  rt: ResourceType,
  enabled: boolean,
): ResourceType[] => toggleOrdered(RESOURCE_TYPES, rts, rt, enabled);
export const sortResourceTypes = (rts: ResourceType[]): ResourceType[] =>
  RESOURCE_TYPES.filter((rt) => rts.includes(rt));
export const isResourceFilterVisible = (rts: ResourceType[]): boolean =>
  rts.length !== DEFAULT_RESOURCE_TYPES.length ||
  DEFAULT_RESOURCE_TYPES.some((rt) => !rts.includes(rt));
export const isNamedHeader = (h: RequestHeaderEntry, name: string): boolean =>
  h.name.trim().toLowerCase() === name.toLowerCase();
export const upsertNamedHeader = (
  headers: RequestHeaderEntry[],
  name: string,
  patch: Partial<RequestHeaderEntry>,
): RequestHeaderEntry[] =>
  headers.some((h) => isNamedHeader(h, name))
    ? headers.map((h) => (isNamedHeader(h, name) ? { ...h, ...patch, name } : h))
    : [...headers, { ...createHeader(name), ...patch, name }];

export function downloadJson(text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  Object.assign(document.createElement('a'), {
    href: url,
    download: `ghc-${new Date().toISOString().slice(0, 10)}.json`,
  }).click();
  URL.revokeObjectURL(url);
}

const hostMatches = (host: string, domain: string): boolean =>
  Boolean(domain) && (host === domain || host.endsWith(`.${domain}`));

export function evaluateTabMatch(
  state: HeaderState,
  tab: ActiveTabInfo | null,
  now = Date.now(),
): TabMatchSummary {
  if (!tab) return { kind: 'unavailable' };
  if (state.groups.length && state.groups.every((g) => !g.enabled)) return { kind: 'paused' };
  const hostname = tab.hostname.trim().toLowerCase();
  const profileNames: string[] = [];
  let hasRules = false;
  for (const g of state.groups) {
    if (!countEnabledGroupRules(g, now)) continue;
    hasRules = true;
    if (groupMatchesTab(g, tab, hostname)) profileNames.push(g.name);
  }
  if (!hasRules) return { kind: 'no-rules' };
  return profileNames.length
    ? { kind: 'matched', hostname, profileNames }
    : { kind: 'unmatched', hostname };
}

function groupMatchesTab(g: HeaderGroup, tab: ActiveTabInfo, host: string): boolean {
  const scopes = (g.browserFilters || []).filter((f) => f.enabled);
  const ids = { tab: tab.tabId, window: tab.windowId, 'tab-group': tab.groupId };
  if (scopes.length && !scopes.some((f) => ids[f.type] !== undefined && ids[f.type] === f.scopeId))
    return false;

  const domains = (g.domainFilters || []).filter((f) => f.enabled && f.domain.trim());
  const inc = domains.filter((f) => !f.excluded).map((f) => normalizeDomain(f.domain));
  const exc = domains.filter((f) => f.excluded).map((f) => normalizeDomain(f.domain));
  if (
    (inc.length && !inc.some((d) => hostMatches(host, d))) ||
    exc.some((d) => hostMatches(host, d))
  )
    return false;

  const filters = g.filters.filter((f) => f.enabled && f.pattern.trim());
  return !filters.length || filters.some((f) => urlFilterMatches(f, tab.url, host));
}

function urlFilterMatches(f: UrlFilter, url: string, host: string): boolean {
  const p = f.pattern.trim();
  if (!p) return true;
  if (isRegexFilterTarget(p, f.matchType)) {
    try {
      return new RegExp(p, 'i').test(url);
    } catch {
      return false;
    }
  }
  const u = url.toLowerCase();
  const lp = p.toLowerCase();
  if (lp.startsWith('||')) {
    const [ph, ...path] = lp.slice(2).replace(/\^/g, '').split('/');
    return hostMatches(host, ph) && (!path.length || u.includes(`/${path.join('/')}`));
  }
  return lp.startsWith('|') ? u.startsWith(lp.slice(1)) : u.includes(lp);
}
