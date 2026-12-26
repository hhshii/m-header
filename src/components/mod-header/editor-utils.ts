import { countEnabledGroupRules, domainsFor } from '@/lib/dnr';
import { isRegexFilterTarget, isValidRedirectTarget, splitUrlFilter } from '@/lib/regex-filters';
import { normalizeHeaderState } from '@/lib/storage';
import * as model from '@/lib/types';
import type {
  HeaderGroup as Group,
  HeaderState as State,
  RequestHeaderEntry as Header,
} from '@/lib/types';
import { createId } from '@/lib/utils';
import { validateHeaderState } from '@/lib/validation';

export const pluralize = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
export const isStateReadyToApply = (s: State) => !validateHeaderState(s).length;
export const isResourceFilterVisible = (sel: Group['resourceTypes']) =>
  sel.length !== model.RESOURCE_TYPES.length || new Set(sel).size !== sel.length;
export const createGroup = (i: number) =>
  normalizeHeaderState({ groups: [{ id: createId('profile'), name: 'Profile ' + i }] }).groups[0];

export function duplicateGroup(group: Group) {
  const copy = structuredClone(group);
  copy.id = createId('profile');
  copy.name += ' Copy';
  for (const key of model.RULE_LISTS) for (const row of copy[key] ?? []) row.id = createId('rule');
  return copy;
}
export const setProfileTimer = (g: Group, autoOffAt?: number) => ({
  ...g,
  enabled: model.isProfileEnabled(g),
  autoOffAt,
});
export function setProfileEnabled(g: Group, enabled: boolean) {
  const copy = { ...g, enabled };
  if (enabled && (copy.autoOffAt ?? Infinity) <= Date.now()) delete copy.autoOffAt;
  return copy;
}
export const setAllGroupsEnabled = (s: State, on: boolean) => ({
  ...s,
  groups: s.groups.map((g) => setProfileEnabled(g, on)),
});
export const enableOnlyGroup = (s: State, id: string) =>
  s.groups.some((g) => g.id === id)
    ? { ...s, activeGroupId: id, groups: s.groups.map((g) => setProfileEnabled(g, g.id === id)) }
    : s;
export function removeGroup(s: State, id: string) {
  const groups = s.groups.slice();
  const i = groups.findIndex((g) => g.id === id);
  if (i < 0 || groups.length === 1) return s;
  groups.splice(i, 1);
  const next = groups[i] ?? groups.at(-1)!;
  return { ...s, groups, activeGroupId: id === s.activeGroupId ? next.id : s.activeGroupId };
}

export const createFilter = (pattern = ''): model.UrlFilter => ({
  id: createId('filter'),
  enabled: true,
  pattern,
  matchType: pattern.startsWith('^') ? 'regex' : 'contains',
});
export function isNamedHeader(h: Header, name: string) {
  const s = h.name;
  if (s.length < name.length) return false;
  const c = s.charCodeAt(0);
  if (c > 32 && (c | 32) !== (name.charCodeAt(0) | 32)) return false;
  return s.trim().toLowerCase() === name.toLowerCase();
}
export function upsertNamedHeader(headers: Header[], name: string, patch: Partial<Header>) {
  const first = headers.find((h) => isNamedHeader(h, name));
  if (first) return headers.map((h) => (h === first ? { ...h, ...patch, name } : h));
  return [
    ...headers,
    { id: createId('header'), enabled: true, value: '', operation: 'set', ...patch, name },
  ];
}

const order = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const cmp = (a: string, b: string) => order.compare(a.trim(), b.trim());
export const sortHeaders = (items: Header[]) =>
  [...items].sort(
    (a, b) => cmp(a.name, b.name) || cmp(a.value, b.value) || cmp(a.operation, b.operation),
  );
export const sortBy = <T>(items: T[], key: (item: T) => string) =>
  [...items].sort((a, b) => cmp(key(a), key(b)));
export const toggleOrdered = <T>(all: readonly T[], cur: T[], item: T, on: boolean) =>
  all.filter((v) => (v === item ? on : cur.includes(v)));

export function downloadJson(text: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = `ghc-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

export type ActiveTabInfo = {
  url: string;
  hostname: string;
  tabId?: number;
  windowId?: number;
  groupId?: number;
};
type Match =
  | { kind: 'paused' | 'no-rules' | 'unavailable' }
  | { kind: 'unmatched'; hostname: string }
  | { kind: 'matched'; hostname: string; profileNames: string[] };

export function evaluateTabMatch(state: State, tab: ActiveTabInfo | null, now = Date.now()): Match {
  if (!tab) return { kind: 'unavailable' };
  const hostname = tab.hostname.trim().toLowerCase();
  const url = tab.url.split('#', 1)[0];
  const ids = { tab: tab.tabId, window: tab.windowId, 'tab-group': tab.groupId };
  const names: string[] = [];
  const hostMatch = (h: string) => h === hostname || hostname.endsWith('.' + h);
  let enabled = false;
  let hasRules = false;
  for (const g of state.groups) {
    if (!model.isProfileEnabled(g, now)) continue;
    enabled = true;
    let count = countEnabledGroupRules(g, now);
    if (!count) continue;
    hasRules = true;
    const scopes = g.browserFilters?.filter((r) => r.enabled);
    if (scopes?.length && !scopes.some((r) => ids[r.type] === r.scopeId)) continue;
    const doms = Object.entries(domainsFor(g));
    if (doms.some(([k, hs]) => hs.some(hostMatch) === k.startsWith('excluded'))) continue;
    let hit = false;
    for (const r of g.redirects) {
      const src = r.sourcePattern?.trim();
      if (!src || !r.enabled || !isValidRedirectTarget(r.targetUrl)) continue;
      if (matches(src, r.sourceType, url)) {
        hit = true;
        break;
      }
      count--;
    }
    if (!hit && count > 0) {
      const fs = g.filters.filter((f) => f.enabled && f.pattern.trim());
      hit = !fs.length || fs.some((f) => matches(f.pattern.trim(), f.matchType, url));
    }
    if (hit) names.push(g.name);
  }
  if (!hasRules) return { kind: enabled || !state.groups.length ? 'no-rules' : 'paused' };
  return names.length
    ? { kind: 'matched', hostname, profileNames: names }
    : { kind: 'unmatched', hostname };
}

function matches(pattern: string, type: model.UrlFilter['matchType'], url: string) {
  if (isRegexFilterTarget(pattern, type)) {
    try {
      const f = /^\(\?[imsU]*(?:-([imsU]+))?\)/.exec(pattern);
      const js = pattern.slice(f?.[0].length ?? 0).replaceAll('(?P<', '(?<');
      return new RegExp(js, f?.[1]?.includes('i') ? '' : 'i').test(url);
    } catch {
      return false;
    }
  }
  if (!/[*^|]/.test(pattern)) return url.toLowerCase().includes(pattern.toLowerCase());
  const { prefix, parts, suffix } = splitUrlFilter(pattern);
  parts[0] = prefix + parts[0];
  parts[parts.length - 1] += suffix;
  for (const part of parts) {
    const hit = new RegExp(part, 'i').exec(url);
    if (!hit) return false;
    url = url.slice(hit.index + hit[0].length);
  }
  return true;
}
