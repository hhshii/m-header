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

const CONTROL_CHARS = /[\r\n\0]/;
const REGEX_BACKREFERENCE = /\\[0-9]/;
const PRIORITY_BASE = 10_000_000;
const PRIORITY_GROUP_STRIDE = 10_000;
const PRIORITY_REDIRECT_OFFSET = 5_000;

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
      requestHeaders,
      responseHeaders,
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
    const targetUrl = redirect.targetUrl.trim();

    redirectTargets.forEach((filter) => {
      const useRegexSubstitution =
        filter.kind === 'regex' &&
        (redirect.sourceType === 'regex' || REGEX_BACKREFERENCE.test(targetUrl));

      rules.push({
        id: ruleId,
        priority: computeRulePriority(groupIndex, PRIORITY_REDIRECT_OFFSET + redirectIndex),
        action: {
          type: 'redirect',
          redirect: useRegexSubstitution ? { regexSubstitution: targetUrl } : { url: targetUrl },
        },
        condition: toRuleCondition(filter, baseCondition),
      });
      ruleId += 1;
    });
  });
}

export function countEnabledGroupRules(
  group: HeaderGroup,
  nowOrContext: number | Pick<RuleCompilationContext, 'now' | 'tabIdsByGroup'> = Date.now(),
): number {
  const now = typeof nowOrContext === 'number' ? nowOrContext : (nowOrContext.now ?? Date.now());
  const tabIdsByGroup = typeof nowOrContext === 'number' ? undefined : nowOrContext.tabIdsByGroup;

  if (!group.enabled || group.resourceTypes.length === 0) return 0;
  if (group.autoOffAt && group.autoOffAt <= now) return 0;

  if (tabIdsByGroup !== undefined) {
    const browserFilters = (group.browserFilters || []).filter((filter) => filter.enabled);
    if (browserFilters.length > 0) {
      const fallbackTabIds = browserFilters
        .filter((filter) => filter.type === 'tab')
        .map((filter) => filter.scopeId);
      const tabIds = tabIdsByGroup[group.id] ?? fallbackTabIds;
      if (!tabIds.length) return 0;
    }
  }

  const headerCount =
    countEnabledHeaderEntries(group.requestHeaders, 'request') +
    countEnabledHeaderEntries(group.responseHeaders, 'response') +
    (group.requestCookies || []).filter(isUsableCookie).length +
    (group.responseCookies || []).filter(isUsableCookie).length +
    (toCspHeaders(group).length ? 1 : 0);
  const hasUsableGroupFilters = group.filters.some(isUsableFilter);
  const redirectCount = group.redirects.filter(
    (redirect) =>
      isUsableRedirect(redirect) &&
      (Boolean(redirect.sourcePattern?.trim()) || hasUsableGroupFilters),
  ).length;

  return headerCount + redirectCount;
}

export function countEnabledRules(
  state: HeaderState,
  context: Pick<RuleCompilationContext, 'now' | 'tabIdsByGroup'> = {},
): number {
  return state.groups.reduce((count, group) => count + countEnabledGroupRules(group, context), 0);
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
  requestHeaders: RequestHeaderEntry[];
  responseHeaders: RequestHeaderEntry[];
  baseCondition: chrome.declarativeNetRequest.RuleCondition;
};

function appendHeaderRules({
  rules,
  targets,
  ruleId,
  groupIndex,
  requestHeaders,
  responseHeaders,
  baseCondition,
}: AppendHeaderRulesOptions) {
  const requestLayers = partitionHeaderLayers(requestHeaders, 'request');
  const responseLayers = partitionHeaderLayers(responseHeaders, 'response');
  const layerCount = Math.max(requestLayers.length, responseLayers.length);

  for (let layerIndex = 0; layerIndex < layerCount; layerIndex += 1) {
    const reqHeaders = requestLayers[layerIndex];
    const respHeaders = responseLayers[layerIndex];
    const priority = computeRulePriority(groupIndex, layerIndex);

    targets.forEach((filter) => {
      const action: chrome.declarativeNetRequest.RuleAction = {
        type: 'modifyHeaders',
        ...(reqHeaders?.length ? { requestHeaders: reqHeaders } : {}),
        ...(respHeaders?.length ? { responseHeaders: respHeaders } : {}),
      };
      rules.push({
        id: ruleId,
        priority,
        action,
        condition: toRuleCondition(filter, baseCondition),
      });
      ruleId += 1;
    });
  }
}

function partitionHeaderLayers(
  headers: RequestHeaderEntry[],
  target: HeaderTarget,
): chrome.declarativeNetRequest.ModifyHeaderInfo[][] {
  const layers: chrome.declarativeNetRequest.ModifyHeaderInfo[][] = [];
  const occurrencesByName = new Map<string, number>();

  for (const header of headers) {
    if (!isUsableHeader(header, target)) continue;
    const normalizedName = header.name.trim().toLowerCase();
    const layerIndex = occurrencesByName.get(normalizedName) ?? 0;
    occurrencesByName.set(normalizedName, layerIndex + 1);

    if (!layers[layerIndex]) layers[layerIndex] = [];
    layers[layerIndex].push(toHeaderModification(header, target));
  }

  return layers;
}

function computeRulePriority(groupIndex: number, ruleOffset: number): number {
  return Math.max(1, PRIORITY_BASE - groupIndex * PRIORITY_GROUP_STRIDE - ruleOffset);
}

function isUsableHeader(header: RequestHeaderEntry, target: HeaderTarget): boolean {
  if (!header.enabled) return false;
  if (!header.name.trim()) return false;
  if (header.operation !== 'remove' && CONTROL_CHARS.test(header.value)) return false;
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
    .map((filter) => normalizeDomain(filter.domain))
    .filter(Boolean);
  const excludedRequestDomains = domainFilters
    .filter((filter) => filter.target === 'request' && filter.excluded)
    .map((filter) => normalizeDomain(filter.domain))
    .filter(Boolean);
  const initiatorDomains = domainFilters
    .filter((filter) => filter.target === 'tab' && !filter.excluded)
    .map((filter) => normalizeDomain(filter.domain))
    .filter(Boolean);
  const excludedInitiatorDomains = domainFilters
    .filter((filter) => filter.target === 'tab' && filter.excluded)
    .map((filter) => normalizeDomain(filter.domain))
    .filter(Boolean);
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
    .replace(/^(?:\*\.)+/, '')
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
  return (
    cookie.enabled &&
    Boolean(cookie.name.trim()) &&
    !CONTROL_CHARS.test(cookie.value) &&
    !CONTROL_CHARS.test(cookie.attributes)
  );
}

function toCspHeaders(
  group: HeaderGroup,
  context: RuleCompilationContext = {},
): RequestHeaderEntry[] {
  const value = (group.cspDirectives || [])
    .filter(
      (directive) =>
        directive.enabled && Boolean(directive.name.trim()) && !CONTROL_CHARS.test(directive.value),
    )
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
