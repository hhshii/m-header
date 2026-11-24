import type {
  CookieEntry,
  HeaderGroup,
  HeaderState,
  RequestHeaderEntry,
  UrlFilter,
  UrlRedirect,
} from './types';
import { resolveDynamicValues, type DynamicValueContext } from './dynamic-values';
import { combineRegexPatterns, isRegexFilterTarget } from './regex-filters';

type HeaderTarget = 'request' | 'response';

type CompiledFilterTarget = {
  kind: 'url' | 'regex';
  pattern: string;
};

export type RuleCompilationContext = DynamicValueContext & {
  now?: number;
  tabIdsByGroup?: Record<string, number[]>;
  regexFiltersByGroup?: Record<string, string[]>;
};

const REQUEST_APPEND_HEADERS = new Set([
  'accept',
  'accept-encoding',
  'accept-language',
  'access-control-request-headers',
  'cache-control',
  'connection',
  'content-language',
  'cookie',
  'forwarded',
  'if-match',
  'if-none-match',
  'keep-alive',
  'range',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'user-agent',
  'via',
  'want-digest',
  'x-forwarded-for',
]);

export function compileDynamicRules(
  state: HeaderState,
  context: RuleCompilationContext = {},
): chrome.declarativeNetRequest.Rule[] {
  const rules: chrome.declarativeNetRequest.Rule[] = [];
  let ruleId = 1;
  const now = context.now ?? Date.now();

  state.groups.forEach((group, groupIndex) => {
    if (!group.enabled) return;
    if (group.resourceTypes.length === 0) return;
    if (group.autoOffAt && group.autoOffAt <= now) return;

    const baseCondition = buildBaseCondition(group, context.tabIdsByGroup?.[group.id]);
    if (!baseCondition) return;

    const filters = buildFilterTargets(group.filters, context.regexFiltersByGroup?.[group.id]);
    const targets = filters.length > 0 ? filters : [undefined];
    const requestHeaders = [
      ...group.requestHeaders.map((header) => resolveHeaderValues(header, context)),
      ...(group.requestCookies || []).map((cookie) => toRequestCookieHeader(cookie, context)),
    ];
    const responseHeaders = [
      ...group.responseHeaders.map((header) => resolveHeaderValues(header, context)),
      ...(group.responseCookies || []).map((cookie) => toResponseCookieHeader(cookie, context)),
      ...toCspHeaders(group, context),
    ];

    appendHeaderRules({
      rules,
      targets,
      ruleId,
      groupIndex,
      headers: requestHeaders,
      target: 'request',
      baseCondition,
    });
    ruleId = rules.length + 1;

    appendHeaderRules({
      rules,
      targets,
      ruleId,
      groupIndex,
      headers: responseHeaders,
      target: 'response',
      baseCondition,
    });
    ruleId = rules.length + 1;

    appendRedirectRules({
      rules,
      targets: filters,
      ruleId,
      groupIndex,
      redirects: group.redirects,
      baseCondition,
    });
    ruleId = rules.length + 1;
  });

  return rules;
}

type AppendRedirectRulesOptions = {
  rules: chrome.declarativeNetRequest.Rule[];
  targets: CompiledFilterTarget[];
  ruleId: number;
  groupIndex: number;
  redirects: UrlRedirect[];
  baseCondition: chrome.declarativeNetRequest.RuleCondition;
};

function appendRedirectRules({
  rules,
  targets,
  ruleId,
  groupIndex,
  redirects,
  baseCondition,
}: AppendRedirectRulesOptions) {
  redirects.filter(isUsableRedirect).forEach((redirect, redirectIndex) => {
    const redirectTargets = redirect.sourcePattern?.trim()
      ? [compileFilterTarget(redirect.sourcePattern, redirect.sourceType)]
      : targets;

    redirectTargets.forEach((filter) => {
      rules.push({
        id: ruleId,
        priority: 9000 - groupIndex * 100 - redirectIndex,
        action: {
          type: 'redirect',
          redirect:
            redirect.sourceType === 'regex'
              ? { regexSubstitution: redirect.targetUrl.trim() }
              : { url: redirect.targetUrl.trim() },
        },
        condition: toRuleCondition(filter, baseCondition),
      });
      ruleId += 1;
    });
  });
}

export function countEnabledGroupRules(group: HeaderGroup, now = Date.now()): number {
  if (!group.enabled || group.resourceTypes.length === 0) return 0;
  if (group.autoOffAt && group.autoOffAt <= now) return 0;

  const headerCount =
    countEnabledHeaderEntries(group.requestHeaders, 'request') +
    countEnabledHeaderEntries(group.responseHeaders, 'response') +
    (group.requestCookies || []).filter(isUsableCookie).length +
    (group.responseCookies || []).filter(isUsableCookie).length +
    (toCspHeaders(group).length ? 1 : 0);
  const redirectCount =
    group.filters.some(isUsableFilter) ||
    group.redirects.some((redirect) => redirect.sourcePattern?.trim())
      ? countEnabledRedirectEntries(group.redirects)
      : 0;

  return headerCount + redirectCount;
}

export function countEnabledRules(state: HeaderState): number {
  return state.groups.reduce((count, group) => count + countEnabledGroupRules(group), 0);
}

export function countEnabledHeaderEntries(
  headers: RequestHeaderEntry[],
  target: HeaderTarget,
): number {
  return headers.filter((header) => isUsableHeader(header, target)).length;
}

export function countEnabledRedirectEntries(redirects: UrlRedirect[]): number {
  return redirects.filter(isUsableRedirect).length;
}

type AppendHeaderRulesOptions = {
  rules: chrome.declarativeNetRequest.Rule[];
  targets: Array<CompiledFilterTarget | undefined>;
  ruleId: number;
  groupIndex: number;
  headers: RequestHeaderEntry[];
  target: 'request' | 'response';
  baseCondition: chrome.declarativeNetRequest.RuleCondition;
};

function appendHeaderRules({
  rules,
  targets,
  ruleId,
  groupIndex,
  headers,
  target,
  baseCondition,
}: AppendHeaderRulesOptions) {
  headers
    .filter((header) => isUsableHeader(header, target))
    .forEach((header, headerIndex) => {
      targets.forEach((filter) => {
        rules.push({
          id: ruleId,
          priority: 10000 - groupIndex * 100 - headerIndex,
          action: {
            type: 'modifyHeaders',
            ...(target === 'request'
              ? { requestHeaders: [toHeaderModification(header, target)] }
              : { responseHeaders: [toHeaderModification(header, target)] }),
          },
          condition: toRuleCondition(filter, baseCondition),
        });
        ruleId += 1;
      });
    });
}

function isUsableHeader(header: RequestHeaderEntry, target: HeaderTarget): boolean {
  if (!header.enabled) return false;
  if (!header.name.trim()) return false;
  if (header.operation !== 'remove' && !header.value.trim() && !header.allowEmptyValue) {
    return false;
  }
  if (
    target === 'request' &&
    header.operation === 'append' &&
    !isRequestHeaderAppendSupported(header.name)
  ) {
    return false;
  }
  return true;
}

export function isRequestHeaderAppendSupported(name: string): boolean {
  return REQUEST_APPEND_HEADERS.has(name.trim().toLowerCase());
}

function isUsableFilter(filter: UrlFilter): boolean {
  return filter.enabled && filter.pattern.trim().length > 0;
}

function buildFilterTargets(
  filters: UrlFilter[],
  resolvedRegexPatterns?: string[],
): CompiledFilterTarget[] {
  const usableFilters = filters
    .filter(isUsableFilter)
    .map((filter) => compileFilterTarget(filter.pattern, filter.matchType));
  const regexPatterns =
    resolvedRegexPatterns && resolvedRegexPatterns.length > 0
      ? resolvedRegexPatterns
      : (() => {
          const unique = [
            ...new Set(
              usableFilters
                .filter((filter) => filter.kind === 'regex')
                .map((filter) => filter.pattern),
            ),
          ];
          return unique.length > 0 ? [combineRegexPatterns(unique)] : [];
        })();
  const seenUrlFilters = new Set<string>();
  let addedRegex = false;

  return usableFilters.flatMap((filter) => {
    if (filter.kind === 'regex') {
      if (addedRegex) return [];
      addedRegex = true;
      return regexPatterns.map((pattern) => ({ kind: 'regex' as const, pattern }));
    }

    if (seenUrlFilters.has(filter.pattern)) return [];
    seenUrlFilters.add(filter.pattern);
    return [filter];
  });
}

function isUsableRedirect(redirect: UrlRedirect): boolean {
  if (!redirect.enabled || !isAbsoluteHttpTarget(redirect.targetUrl)) return false;
  return true;
}

function isAbsoluteHttpTarget(value: string): boolean {
  if (/^https?:\/\//i.test(value.trim()) && value.includes('\\')) return true;

  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function toHeaderModification(
  header: RequestHeaderEntry,
  target: HeaderTarget,
): chrome.declarativeNetRequest.ModifyHeaderInfo {
  const name =
    target === 'request' && header.operation === 'append'
      ? header.name.trim().toLowerCase()
      : header.name.trim();

  if (header.operation === 'remove') {
    return {
      header: name,
      operation: 'remove',
    };
  }

  return {
    header: name,
    operation: header.operation,
    value: header.value,
  };
}

function toRuleCondition(
  filter: CompiledFilterTarget | undefined,
  baseCondition: chrome.declarativeNetRequest.RuleCondition,
): chrome.declarativeNetRequest.RuleCondition {
  const condition: chrome.declarativeNetRequest.RuleCondition = { ...baseCondition };

  if (filter) {
    applyFilterCondition(condition, filter);
  }

  return condition;
}

function applyFilterCondition(
  condition: chrome.declarativeNetRequest.RuleCondition,
  filter: CompiledFilterTarget,
) {
  if (filter.kind === 'regex') {
    condition.regexFilter = filter.pattern;
    return;
  }

  condition.urlFilter = filter.pattern;
}

function compileFilterTarget(
  pattern: string,
  matchType?: UrlFilter['matchType'],
): CompiledFilterTarget {
  const normalized = pattern.trim();
  return {
    kind: isRegexFilterTarget(normalized, matchType) ? 'regex' : 'url',
    pattern: normalized,
  };
}

function buildBaseCondition(
  group: HeaderGroup,
  resolvedTabIds: number[] | undefined,
): chrome.declarativeNetRequest.RuleCondition | undefined {
  const condition: chrome.declarativeNetRequest.RuleCondition = {
    resourceTypes: group.resourceTypes,
  };
  const domainFilters = (group.domainFilters || []).filter(
    (filter) => filter.enabled && filter.domain.trim(),
  );
  const requestDomains = domainFilters
    .filter((filter) => filter.target === 'request' && !filter.excluded)
    .map((filter) => normalizeDomain(filter.domain));
  const excludedRequestDomains = domainFilters
    .filter((filter) => filter.target === 'request' && filter.excluded)
    .map((filter) => normalizeDomain(filter.domain));
  const initiatorDomains = domainFilters
    .filter((filter) => filter.target === 'tab' && !filter.excluded)
    .map((filter) => normalizeDomain(filter.domain));
  const excludedInitiatorDomains = domainFilters
    .filter((filter) => filter.target === 'tab' && filter.excluded)
    .map((filter) => normalizeDomain(filter.domain));
  const browserFilters = (group.browserFilters || []).filter((filter) => filter.enabled);

  if (requestDomains.length) condition.requestDomains = [...new Set(requestDomains)];
  if (excludedRequestDomains.length) {
    condition.excludedRequestDomains = [...new Set(excludedRequestDomains)];
  }
  if (initiatorDomains.length) condition.initiatorDomains = [...new Set(initiatorDomains)];
  if (excludedInitiatorDomains.length) {
    condition.excludedInitiatorDomains = [...new Set(excludedInitiatorDomains)];
  }
  if (group.requestMethods?.length) condition.requestMethods = group.requestMethods;

  if (browserFilters.length) {
    const fallbackTabIds = browserFilters
      .filter((filter) => filter.type === 'tab')
      .map((filter) => filter.scopeId);
    const tabIds = resolvedTabIds ?? fallbackTabIds;
    if (!tabIds.length) return undefined;
    condition.tabIds = [...new Set(tabIds)];
  }

  return condition;
}

function normalizeDomain(value: string): string {
  return value
    .trim()
    .replace(/^https?:\/\//i, '')
    .split('/')[0]
    .replace(/^\.+|\.+$/g, '')
    .toLowerCase();
}

function toRequestCookieHeader(
  cookie: CookieEntry,
  context: RuleCompilationContext = {},
): RequestHeaderEntry {
  return {
    id: cookie.id,
    enabled: isUsableCookie(cookie),
    name: 'Cookie',
    value: `${cookie.name.trim()}=${resolveDynamicValues(cookie.value, context)}`,
    operation: cookie.operation,
  };
}

function toResponseCookieHeader(
  cookie: CookieEntry,
  context: RuleCompilationContext = {},
): RequestHeaderEntry {
  const attributes = cookie.attributes.trim();
  return {
    id: cookie.id,
    enabled: isUsableCookie(cookie),
    name: 'Set-Cookie',
    value: `${cookie.name.trim()}=${resolveDynamicValues(cookie.value, context)}${attributes ? `; ${resolveDynamicValues(attributes, context)}` : ''}`,
    operation: cookie.operation,
  };
}

function isUsableCookie(cookie: CookieEntry): boolean {
  return cookie.enabled && Boolean(cookie.name.trim());
}

function toCspHeaders(
  group: HeaderGroup,
  context: RuleCompilationContext = {},
): RequestHeaderEntry[] {
  const value = (group.cspDirectives || [])
    .filter((directive) => directive.enabled && directive.name.trim())
    .map(
      (directive) =>
        `${directive.name.trim()}${directive.value.trim() ? ` ${resolveDynamicValues(directive.value.trim(), context)}` : ''}`,
    )
    .join('; ');

  if (!value) return [];

  return [
    {
      id: `csp-${group.id}`,
      enabled: true,
      name: 'Content-Security-Policy',
      value,
      operation: 'set',
    },
  ];
}

function resolveHeaderValues(
  header: RequestHeaderEntry,
  context: RuleCompilationContext,
): RequestHeaderEntry {
  return header.operation === 'remove'
    ? header
    : { ...header, value: resolveDynamicValues(header.value, context) };
}
