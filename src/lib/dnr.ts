import type {
  HeaderGroup,
  HeaderState,
  RequestHeaderEntry,
  ResourceType,
  UrlFilter,
  UrlRedirect,
} from './types';

type HeaderTarget = 'request' | 'response';

type CompiledFilterTarget = {
  kind: 'url' | 'regex';
  pattern: string;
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

export function compileDynamicRules(state: HeaderState): chrome.declarativeNetRequest.Rule[] {
  const rules: chrome.declarativeNetRequest.Rule[] = [];
  let ruleId = 1;

  state.groups.forEach((group, groupIndex) => {
    if (!group.enabled) return;
    if (group.resourceTypes.length === 0) return;

    const filters = buildFilterTargets(group.filters);
    const targets = filters.length > 0 ? filters : [undefined];

    appendHeaderRules({
      rules,
      targets,
      ruleId,
      groupIndex,
      headers: group.requestHeaders,
      target: 'request',
      resourceTypes: group.resourceTypes,
    });
    ruleId = rules.length + 1;

    appendHeaderRules({
      rules,
      targets,
      ruleId,
      groupIndex,
      headers: group.responseHeaders,
      target: 'response',
      resourceTypes: group.resourceTypes,
    });
    ruleId = rules.length + 1;

    appendRedirectRules({
      rules,
      targets: filters,
      ruleId,
      groupIndex,
      redirects: group.redirects,
      resourceTypes: group.resourceTypes,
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
  resourceTypes: ResourceType[];
};

function appendRedirectRules({
  rules,
  targets,
  ruleId,
  groupIndex,
  redirects,
  resourceTypes,
}: AppendRedirectRulesOptions) {
  if (targets.length === 0) return;

  redirects.filter(isUsableRedirect).forEach((redirect, redirectIndex) => {
    targets.forEach((filter) => {
      rules.push({
        id: ruleId,
        priority: 9000 - groupIndex * 100 - redirectIndex,
        action: {
          type: 'redirect',
          redirect: {
            url: redirect.targetUrl.trim(),
          },
        },
        condition: toRuleCondition(filter, resourceTypes),
      });
      ruleId += 1;
    });
  });
}

export function countEnabledGroupRules(group: HeaderGroup): number {
  if (!group.enabled || group.resourceTypes.length === 0) return 0;

  const headerCount =
    countEnabledHeaderEntries(group.requestHeaders, 'request') +
    countEnabledHeaderEntries(group.responseHeaders, 'response');
  const redirectCount = group.filters.some(isUsableFilter)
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
  resourceTypes: ResourceType[];
};

function appendHeaderRules({
  rules,
  targets,
  ruleId,
  groupIndex,
  headers,
  target,
  resourceTypes,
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
          condition: toRuleCondition(filter, resourceTypes),
        });
        ruleId += 1;
      });
    });
}

function isUsableHeader(header: RequestHeaderEntry, target: HeaderTarget): boolean {
  if (!header.enabled) return false;
  if (!header.name.trim()) return false;
  if (header.operation !== 'remove' && !header.value.trim()) return false;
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

function buildFilterTargets(filters: UrlFilter[]): CompiledFilterTarget[] {
  const usableFilters = filters.filter(isUsableFilter).map((filter) => ({
    kind: isRegexPattern(filter.pattern.trim()) ? ('regex' as const) : ('url' as const),
    pattern: filter.pattern.trim(),
  }));
  const regexPatterns = [
    ...new Set(
      usableFilters.filter((filter) => filter.kind === 'regex').map((filter) => filter.pattern),
    ),
  ];
  const combinedRegex =
    regexPatterns.length === 1
      ? regexPatterns[0]
      : regexPatterns.map((pattern) => `(${pattern})`).join('|');
  const seenUrlFilters = new Set<string>();
  let addedRegex = false;

  return usableFilters.flatMap((filter) => {
    if (filter.kind === 'regex') {
      if (addedRegex) return [];
      addedRegex = true;
      return [{ kind: 'regex', pattern: combinedRegex }];
    }

    if (seenUrlFilters.has(filter.pattern)) return [];
    seenUrlFilters.add(filter.pattern);
    return [filter];
  });
}

function isUsableRedirect(redirect: UrlRedirect): boolean {
  return redirect.enabled && isAbsoluteHttpUrl(redirect.targetUrl);
}

function isAbsoluteHttpUrl(value: string): boolean {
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
  resourceTypes: ResourceType[],
): chrome.declarativeNetRequest.RuleCondition {
  const condition: chrome.declarativeNetRequest.RuleCondition = {
    resourceTypes,
  };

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

function isRegexPattern(pattern: string): boolean {
  return pattern.startsWith('^');
}
