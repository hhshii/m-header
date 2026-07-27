import type { HeaderState } from './types';

export type ValidationIssue = {
  groupId: string;
  itemId: string;
  message: string;
};

const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const COOKIE_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const CSP_DIRECTIVE = /^[a-z][a-z0-9-]*$/i;
const DOMAIN =
  /^(?:\*\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

export function validateHeaderState(state: HeaderState): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  for (const group of state.groups) {
    if (!group.enabled) continue;

    for (const header of [...group.requestHeaders, ...group.responseHeaders]) {
      if (!header.enabled) continue;
      if (!HEADER_NAME.test(header.name.trim())) {
        issues.push(issue(group.id, header.id, 'Use a valid HTTP header name.'));
      } else if (header.operation !== 'remove' && !header.value.length && !header.allowEmptyValue) {
        issues.push(issue(group.id, header.id, 'Enter a value or enable empty value.'));
      }
    }

    for (const filter of group.filters) {
      if (!filter.enabled) continue;
      if (!filter.pattern.trim()) {
        issues.push(issue(group.id, filter.id, 'Enter a URL pattern.'));
      } else if (filter.matchType === 'regex' && !isValidRegex(filter.pattern)) {
        issues.push(issue(group.id, filter.id, 'Enter a valid regular expression.'));
      }
    }

    for (const filter of group.domainFilters || []) {
      if (filter.enabled && !DOMAIN.test(filter.domain.trim())) {
        issues.push(issue(group.id, filter.id, 'Enter a hostname without a scheme or path.'));
      }
    }

    for (const redirect of group.redirects) {
      if (!redirect.enabled) continue;
      if (!isHttpUrlOrRegexSubstitution(redirect.targetUrl, redirect.sourceType)) {
        issues.push(issue(group.id, redirect.id, 'Enter an absolute HTTP URL.'));
      } else if (
        redirect.sourceType === 'regex' &&
        (!redirect.sourcePattern || !isValidRegex(redirect.sourcePattern))
      ) {
        issues.push(issue(group.id, redirect.id, 'Enter a valid source regular expression.'));
      } else if (
        !redirect.sourcePattern?.trim() &&
        !group.filters.some((filter) => filter.enabled)
      ) {
        issues.push(issue(group.id, redirect.id, 'Add a source pattern or an enabled URL filter.'));
      }
    }

    for (const cookie of [...(group.requestCookies || []), ...(group.responseCookies || [])]) {
      if (cookie.enabled && !COOKIE_NAME.test(cookie.name.trim())) {
        issues.push(issue(group.id, cookie.id, 'Use a valid cookie name.'));
      }
    }

    for (const directive of group.cspDirectives || []) {
      if (directive.enabled && !CSP_DIRECTIVE.test(directive.name.trim())) {
        issues.push(issue(group.id, directive.id, 'Use a valid CSP directive name.'));
      }
    }

    if (group.resourceTypes.length === 0) {
      issues.push(issue(group.id, group.id, 'Select at least one resource type.'));
    }
  }

  return issues;
}

function issue(groupId: string, itemId: string, message: string): ValidationIssue {
  return { groupId, itemId, message };
}

function isValidRegex(value: string): boolean {
  try {
    new RegExp(value);
    return true;
  } catch {
    return false;
  }
}

function isHttpUrlOrRegexSubstitution(value: string, type: string | undefined): boolean {
  if (type === 'regex' && /^https?:\/\//i.test(value.trim())) return true;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}
