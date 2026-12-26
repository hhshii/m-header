export type HeaderOperation = 'set' | 'append' | 'remove';
export type FilterMatchType = 'contains' | 'regex';
export type BrowserScopeType = 'tab' | 'tab-group' | 'window';
export type RequestMethod = `${chrome.declarativeNetRequest.RequestMethod}`;
export const REQUEST_METHODS = 'get post put patch delete options head connect other'.split(
  ' ',
) as RequestMethod[];
export type ResourceType = `${chrome.declarativeNetRequest.ResourceType}`;
export const RESOURCE_TYPES =
  'main_frame sub_frame stylesheet script image font object xmlhttprequest ping csp_report media websocket webtransport webbundle other'.split(
    ' ',
  ) as ResourceType[];
export const DEFAULT_RESOURCE_TYPES = RESOURCE_TYPES;
const labels: Partial<Record<ResourceType, string>> = {
  xmlhttprequest: 'XHR',
  csp_report: 'CSP report',
  websocket: 'WebSocket',
  webtransport: 'WebTransport',
  webbundle: 'WebBundle',
};
export const resourceTypeLabel = (t: ResourceType) =>
  labels[t] ?? t[0].toUpperCase() + t.slice(1).replace('_', ' ');
export const normalizeResourceTypes = (v: unknown) =>
  Array.isArray(v) ? RESOURCE_TYPES.filter((t) => v.includes(t)) : [...RESOURCE_TYPES];

export type Row = { id: string; enabled: boolean };
export type CspDirective = Row & { name: string; value: string };
export type RequestHeaderEntry = CspDirective & {
  operation: HeaderOperation;
  allowEmptyValue?: boolean;
};
export type CookieEntry = CspDirective & { attributes: string; operation: 'append' | 'set' };
export type UrlFilter = Row & { pattern: string; matchType?: FilterMatchType };
export type DomainFilter = Row & { domain: string; excluded: boolean; target: 'request' | 'tab' };
export type BrowserScopeFilter = Row & { type: BrowserScopeType; scopeId: number; label: string };
export type UrlRedirect = Row & {
  targetUrl: string;
  sourcePattern?: string;
  sourceType?: FilterMatchType;
};
export type HeaderGroup = Row & {
  name: string;
  requestHeaders: RequestHeaderEntry[];
  responseHeaders: RequestHeaderEntry[];
  filters: UrlFilter[];
  domainFilters?: DomainFilter[];
  browserFilters?: BrowserScopeFilter[];
  requestMethods?: RequestMethod[];
  requestCookies?: CookieEntry[];
  responseCookies?: CookieEntry[];
  cspDirectives?: CspDirective[];
  redirects: UrlRedirect[];
  resourceTypes: ResourceType[];
  autoOffAt?: number;
};
export type HeaderState = { activeGroupId: string; groups: HeaderGroup[]; syncEnabled?: boolean };
export type SaveResult = { ok: boolean; ruleCount: number; error?: string };
export const isProfileEnabled = (g: HeaderGroup, now = Date.now()) =>
  g.enabled && (g.autoOffAt === undefined || g.autoOffAt > now);

export const rowPrefixes = {
  requestHeaders: 'request-header',
  responseHeaders: 'response-header',
  filters: 'filter',
  domainFilters: 'domain',
  browserFilters: 'scope',
  requestCookies: 'request-cookie',
  responseCookies: 'response-cookie',
  cspDirectives: 'csp',
  redirects: 'redirect',
} satisfies Partial<Record<keyof HeaderGroup, string>>;
export type RuleList = keyof typeof rowPrefixes;
export const RULE_LISTS = Object.keys(rowPrefixes) as RuleList[];

const hdr0 = { id: 'header-debug', enabled: false, name: 'X-Debug-Mode', value: 'true' };
const flt0 = { id: 'filter-example', enabled: false, pattern: 'example.com/' };
export const DEFAULT_STATE: HeaderState = {
  activeGroupId: 'profile-1',
  groups: [
    {
      id: 'profile-1',
      name: 'Profile 1',
      enabled: true,
      requestHeaders: [{ ...hdr0, operation: 'set' }],
      responseHeaders: [],
      filters: [{ ...flt0, matchType: 'contains' }],
      redirects: [],
      resourceTypes: RESOURCE_TYPES,
    },
  ],
};

export function nextExpiry(state: HeaderState, now: number, enabledOnly = false) {
  let first: number | undefined;
  for (const { autoOffAt: t, enabled } of state.groups)
    if (t && t > now && (!enabledOnly || enabled) && (!first || t < first)) first = t;
  return first;
}
