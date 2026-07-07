export type HeaderOperation = 'set' | 'append' | 'remove';

export type RequestHeaderEntry = {
  id: string;
  enabled: boolean;
  name: string;
  value: string;
  operation: HeaderOperation;
};

export type UrlFilter = {
  id: string;
  enabled: boolean;
  pattern: string;
};

export type UrlRedirect = {
  id: string;
  enabled: boolean;
  targetUrl: string;
};

export type HeaderGroup = {
  id: string;
  name: string;
  enabled: boolean;
  requestHeaders: RequestHeaderEntry[];
  responseHeaders: RequestHeaderEntry[];
  filters: UrlFilter[];
  redirects: UrlRedirect[];
};

export type HeaderState = {
  activeGroupId: string;
  groups: HeaderGroup[];
};

export type SaveResult = {
  ok: boolean;
  ruleCount: number;
  error?: string;
};
