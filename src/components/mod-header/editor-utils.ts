import { createId } from '@/lib/ids';
import { DEFAULT_RESOURCE_TYPES, RESOURCE_TYPES } from '@/lib/resource-types';
import type {
  CookieEntry,
  CspDirective,
  HeaderGroup,
  HeaderOperation,
  HeaderState,
  RequestHeaderEntry,
  ResourceType,
  UrlFilter,
  UrlRedirect,
} from '@/lib/types';
import { validateHeaderState } from '@/lib/validation';

export function isStateReadyToApply(state: HeaderState): boolean {
  return validateHeaderState(state).length === 0;
}

export function createGroup(index: number): HeaderGroup {
  return {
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
  };
}

export function duplicateGroup(group: HeaderGroup): HeaderGroup {
  return {
    ...group,
    id: createId('profile'),
    name: `${group.name} Copy`,
    requestHeaders: group.requestHeaders.map((item) => ({ ...item, id: createId('header') })),
    responseHeaders: group.responseHeaders.map((item) => ({ ...item, id: createId('header') })),
    filters: group.filters.map((item) => ({ ...item, id: createId('filter') })),
    domainFilters: (group.domainFilters || []).map((item) => ({
      ...item,
      id: createId('domain'),
    })),
    browserFilters: (group.browserFilters || []).map((item) => ({
      ...item,
      id: createId('scope'),
    })),
    requestCookies: (group.requestCookies || []).map((item) => ({
      ...item,
      id: createId('cookie'),
    })),
    responseCookies: (group.responseCookies || []).map((item) => ({
      ...item,
      id: createId('cookie'),
    })),
    cspDirectives: (group.cspDirectives || []).map((item) => ({
      ...item,
      id: createId('csp'),
    })),
    redirects: group.redirects.map((item) => ({ ...item, id: createId('redirect') })),
    requestMethods: [...(group.requestMethods || [])],
    resourceTypes: [...group.resourceTypes],
  };
}

export function enableOnlyGroup(state: HeaderState, groupId: string): HeaderState {
  if (!state.groups.some((group) => group.id === groupId)) return state;

  return {
    ...state,
    activeGroupId: groupId,
    groups: state.groups.map((group) => ({ ...group, enabled: group.id === groupId })),
  };
}

export function setAllGroupsEnabled(state: HeaderState, enabled: boolean): HeaderState {
  return {
    ...state,
    groups: state.groups.map((group) => ({ ...group, enabled })),
  };
}

export function removeGroup(state: HeaderState, groupId: string): HeaderState {
  if (state.groups.length === 1) return state;

  const removedIndex = state.groups.findIndex((group) => group.id === groupId);
  if (removedIndex < 0) return state;

  const groups = state.groups.filter((group) => group.id !== groupId);
  const activeGroupId =
    state.activeGroupId === groupId
      ? groups[Math.min(removedIndex, groups.length - 1)].id
      : state.activeGroupId;

  return { ...state, groups, activeGroupId };
}

export function createHeader(name = '', operation: HeaderOperation = 'set'): RequestHeaderEntry {
  return { id: createId('header'), enabled: true, name, value: '', operation };
}

export function createFilter(pattern = ''): UrlFilter {
  return {
    id: createId('filter'),
    enabled: true,
    pattern,
    matchType: pattern.startsWith('^') ? 'regex' : 'contains',
  };
}

export function createRedirect(): UrlRedirect {
  return {
    id: createId('redirect'),
    enabled: true,
    sourcePattern: '',
    sourceType: 'contains',
    targetUrl: '',
  };
}

export function createCookie(operation: CookieEntry['operation']): CookieEntry {
  return { id: createId('cookie'), enabled: true, name: '', value: '', attributes: '', operation };
}

export function createCspDirective(): CspDirective {
  return {
    id: createId('csp'),
    enabled: true,
    name: 'default-src',
    value: "'self'",
  };
}

export function patchItem<T extends { id: string }>(
  items: T[],
  id: string,
  patch: Partial<T>,
): T[] {
  return items.map((item) => (item.id === id ? { ...item, ...patch } : item));
}

export function compareText(left: string, right: string): number {
  return left.trim().localeCompare(right.trim(), undefined, { numeric: true, sensitivity: 'base' });
}

export function sortHeaders(items: RequestHeaderEntry[]): RequestHeaderEntry[] {
  return [...items].sort((left, right) => {
    return (
      compareText(left.name, right.name) ||
      compareText(left.value, right.value) ||
      compareText(left.operation, right.operation)
    );
  });
}

export function sortBy<T>(items: T[], selector: (item: T) => string): T[] {
  return [...items].sort((left, right) => compareText(selector(left), selector(right)));
}

export function toggleResourceType(
  resourceTypes: ResourceType[],
  resourceType: ResourceType,
  enabled: boolean,
): ResourceType[] {
  const selected = new Set(resourceTypes);
  if (enabled) selected.add(resourceType);
  else selected.delete(resourceType);
  return RESOURCE_TYPES.filter((item) => selected.has(item));
}

export function sortResourceTypes(resourceTypes: ResourceType[]): ResourceType[] {
  const selected = new Set(resourceTypes);
  return RESOURCE_TYPES.filter((item) => selected.has(item));
}

export function isResourceFilterVisible(resourceTypes: ResourceType[]): boolean {
  if (resourceTypes.length !== DEFAULT_RESOURCE_TYPES.length) return true;
  const selected = new Set(resourceTypes);
  return DEFAULT_RESOURCE_TYPES.some((item) => !selected.has(item));
}

export function isNamedHeader(header: RequestHeaderEntry, name: string): boolean {
  return header.name.trim().toLowerCase() === name.toLowerCase();
}

export function upsertNamedHeader(
  headers: RequestHeaderEntry[],
  name: string,
  patch: Partial<RequestHeaderEntry>,
): RequestHeaderEntry[] {
  if (headers.some((header) => isNamedHeader(header, name))) {
    return headers.map((header) =>
      isNamedHeader(header, name) ? { ...header, ...patch, name } : header,
    );
  }
  return [...headers, { ...createHeader(name), ...patch, name }];
}

export function downloadJson(text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `ghc-${new Date().toISOString().slice(0, 10)}.json`;
  anchor.click();
  URL.revokeObjectURL(url);
}
