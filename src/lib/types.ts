export type HeaderOperation = 'set' | 'append' | 'remove';
export type FilterMatchType = 'contains' | 'regex';
export type BrowserScopeType = 'tab' | 'tab-group' | 'window';

export const REQUEST_METHODS = [
  'get',
  'post',
  'put',
  'patch',
  'delete',
  'options',
  'head',
  'connect',
  'other',
] as const;
export type RequestMethod = (typeof REQUEST_METHODS)[number];
export const requestMethodLabel = (method: RequestMethod): string => method.toUpperCase();

const RESOURCE_TYPE_LABELS = {
  main_frame: 'Main frame',
  sub_frame: 'Sub frame',
  stylesheet: 'Stylesheet',
  script: 'Script',
  image: 'Image',
  font: 'Font',
  object: 'Object',
  xmlhttprequest: 'XHR',
  ping: 'Ping',
  csp_report: 'CSP report',
  media: 'Media',
  websocket: 'WebSocket',
  webtransport: 'WebTransport',
  webbundle: 'WebBundle',
  other: 'Other',
} as const;
export type ResourceType = keyof typeof RESOURCE_TYPE_LABELS;
export const RESOURCE_TYPES = Object.keys(RESOURCE_TYPE_LABELS) as ResourceType[];
export const DEFAULT_RESOURCE_TYPES = RESOURCE_TYPES;
export const resourceTypeLabel = (rt: ResourceType): string => RESOURCE_TYPE_LABELS[rt];
export function normalizeResourceTypes(value: unknown): ResourceType[] {
  if (!Array.isArray(value)) return [...DEFAULT_RESOURCE_TYPES];
  const selected = new Set(value);
  return RESOURCE_TYPES.filter((rt) => selected.has(rt));
}

type BaseRow = { id: string; enabled: boolean };

export type RequestHeaderEntry = BaseRow & {
  name: string;
  value: string;
  operation: HeaderOperation;
  allowEmptyValue?: boolean;
};

export type UrlFilter = BaseRow & { pattern: string; matchType?: FilterMatchType };
export type DomainFilter = BaseRow & {
  domain: string;
  excluded: boolean;
  target: 'request' | 'tab';
};
export type BrowserScopeFilter = BaseRow & {
  type: BrowserScopeType;
  scopeId: number;
  label: string;
};
export type CookieEntry = BaseRow & {
  name: string;
  value: string;
  attributes: string;
  operation: 'append' | 'set';
};
export type CspDirective = BaseRow & { name: string; value: string };
export type UrlRedirect = BaseRow & {
  targetUrl: string;
  sourcePattern?: string;
  sourceType?: FilterMatchType;
};

export type HeaderGroup = BaseRow & {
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

export type HeaderState = {
  activeGroupId: string;
  groups: HeaderGroup[];
  syncEnabled?: boolean;
};

export const isProfileEnabled = (group: HeaderGroup, now: number): boolean =>
  group.enabled && (group.autoOffAt === undefined || group.autoOffAt > now);

export type SaveResult = { ok: boolean; ruleCount: number; error?: string };

export const DEFAULT_STATE: HeaderState = {
  activeGroupId: 'profile-1',
  groups: [
    {
      id: 'profile-1',
      name: 'Profile 1',
      enabled: true,
      requestHeaders: [
        {
          id: 'header-debug',
          enabled: false,
          name: 'X-Debug-Mode',
          value: 'true',
          operation: 'set',
        },
      ],
      responseHeaders: [],
      filters: [
        { id: 'filter-example', enabled: false, pattern: 'example.com/', matchType: 'contains' },
      ],
      redirects: [],
      resourceTypes: DEFAULT_RESOURCE_TYPES,
    },
  ],
};
