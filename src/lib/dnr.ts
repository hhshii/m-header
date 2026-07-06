import type { HeaderState, RequestHeaderEntry, UrlFilter } from './types';

const RESOURCE_TYPES: NonNullable<chrome.declarativeNetRequest.RuleCondition['resourceTypes']> = [
  'main_frame',
  'sub_frame',
  'stylesheet',
  'script',
  'image',
  'font',
  'object',
  'xmlhttprequest',
  'ping',
  'csp_report',
  'media',
  'websocket',
  'webtransport',
  'webbundle',
  'other',
];

export function compileDynamicRules(state: HeaderState): chrome.declarativeNetRequest.Rule[] {
  const rules: chrome.declarativeNetRequest.Rule[] = [];
  let ruleId = 1;

  state.groups.forEach((group, groupIndex) => {
    if (!group.enabled) return;

    const filters = group.filters.filter(isUsableFilter);
    const targets = filters.length > 0 ? filters : [undefined];

    group.headers.filter(isUsableHeader).forEach((header, headerIndex) => {
      targets.forEach((filter) => {
        rules.push({
          id: ruleId,
          priority: 10000 - groupIndex * 100 - headerIndex,
          action: {
            type: 'modifyHeaders',
            requestHeaders: [toHeaderModification(header)],
          },
          condition: toRuleCondition(filter),
        });
        ruleId += 1;
      });
    });
  });

  return rules;
}

export function countEnabledHeaders(state: HeaderState): number {
  return state.groups.reduce((count, group) => {
    if (!group.enabled) return count;
    return count + group.headers.filter(isUsableHeader).length;
  }, 0);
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
): chrome.declarativeNetRequest.RuleCondition {
  const condition: chrome.declarativeNetRequest.RuleCondition = {
    resourceTypes: RESOURCE_TYPES,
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
