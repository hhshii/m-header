export type HeaderOperation = 'set' | 'append' | 'remove';
export type FilterMatchType = 'contains' | 'regex';
export type RequestMethod =
  | 'get'
  | 'post'
  | 'put'
  | 'patch'
  | 'delete'
  | 'options'
  | 'head'
  | 'connect'
  | 'other';
export type BrowserScopeType = 'tab' | 'tab-group' | 'window';

export type RequestHeaderEntry = {
  id: string;
  enabled: boolean;
  name: string;
  value: string;
  operation: HeaderOperation;
  allowEmptyValue?: boolean;
};

export type UrlFilter = {
  id: string;
  enabled: boolean;
  pattern: string;
  matchType?: FilterMatchType;
};

export type DomainFilter = {
  id: string;
  enabled: boolean;
  domain: string;
  excluded: boolean;
  target: 'request' | 'tab';
};

export type BrowserScopeFilter = {
  id: string;
  enabled: boolean;
  type: BrowserScopeType;
  scopeId: number;
  label: string;
};

export type CookieEntry = {
  id: string;
  enabled: boolean;
  name: string;
  value: string;
  attributes: string;
  operation: 'append' | 'set';
};

export type CspDirective = {
  id: string;
  enabled: boolean;
  name: string;
  value: string;
};

export type UrlRedirect = {
  id: string;
  enabled: boolean;
  targetUrl: string;
  sourcePattern?: string;
  sourceType?: FilterMatchType;
};

export type ResourceType =
  | 'main_frame'
  | 'sub_frame'
  | 'stylesheet'
  | 'script'
  | 'image'
  | 'font'
  | 'object'
  | 'xmlhttprequest'
  | 'ping'
  | 'csp_report'
  | 'media'
  | 'websocket'
  | 'webtransport'
  | 'webbundle'
  | 'other';

export type HeaderGroup = {
  id: string;
  name: string;
  enabled: boolean;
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

export type SaveResult = {
  ok: boolean;
  ruleCount: number;
  error?: string;
};
