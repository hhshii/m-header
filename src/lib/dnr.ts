import type {
  HeaderState,
  RequestHeaderEntry,
  ResourceType,
  UrlFilter,
  UrlRedirect,
} from './types';

export function compileDynamicRules(state: HeaderState): chrome.declarativeNetRequest.Rule[] {
  const rules: chrome.declarativeNetRequest.Rule[] = [];
  let ruleId = 1;

  state.groups.forEach((group, groupIndex) => {
    if (!group.enabled) return;
    if (group.resourceTypes.length === 0) return;

    const filters = group.filters.filter(isUsableFilter);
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
  targets: UrlFilter[];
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

export function countEnabledHeaders(state: HeaderState): number {
  return state.groups.reduce((count, group) => {
    if (!group.enabled) return count;
    return (
      count +
      group.requestHeaders.filter(isUsableHeader).length +
      group.responseHeaders.filter(isUsableHeader).length
    );
  }, 0);
}

type AppendHeaderRulesOptions = {
  rules: chrome.declarativeNetRequest.Rule[];
  targets: Array<UrlFilter | undefined>;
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
  headers.filter(isUsableHeader).forEach((header, headerIndex) => {
    targets.forEach((filter) => {
      rules.push({
        id: ruleId,
        priority: 10000 - groupIndex * 100 - headerIndex,
        action: {
          type: 'modifyHeaders',
          ...(target === 'request'
            ? { requestHeaders: [toHeaderModification(header)] }
            : { responseHeaders: [toHeaderModification(header)] }),
        },
        condition: toRuleCondition(filter, resourceTypes),
      });
      ruleId += 1;
    });
  });
}

function isUsableHeader(header: RequestHeaderEntry): boolean {
  if (!header.enabled) return false;
  if (!header.name.trim()) return false;
  if (header.operation !== 'remove' && !header.value.trim()) return false;
  return true;
}

function isUsableFilter(filter: UrlFilter): boolean {
  return filter.enabled && filter.pattern.trim().length > 0;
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
): chrome.declarativeNetRequest.ModifyHeaderInfo {
  if (header.operation === 'remove') {
    return {
      header: header.name.trim(),
      operation: 'remove',
    };
  }

  return {
    header: header.name.trim(),
    operation: header.operation,
    value: header.value,
  };
}

function toRuleCondition(
  filter: UrlFilter | undefined,
  resourceTypes: ResourceType[],
): chrome.declarativeNetRequest.RuleCondition {
  const condition: chrome.declarativeNetRequest.RuleCondition = {
    resourceTypes,
  };

  if (filter) {
    applyFilterCondition(condition, filter.pattern.trim());
  }

  return condition;
}

function applyFilterCondition(
  condition: chrome.declarativeNetRequest.RuleCondition,
  pattern: string,
) {
  if (isRegexPattern(pattern)) {
    condition.regexFilter = pattern;
    return;
  }

  condition.urlFilter = pattern;
}

function isRegexPattern(pattern: string): boolean {
  return pattern.startsWith('^') || pattern.startsWith('.*');
}
