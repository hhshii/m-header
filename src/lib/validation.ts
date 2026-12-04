import { isRequestHeaderAppendSupported } from './dnr';
import { isRegexFilterTarget } from './regex-filters';
import type { HeaderState, RequestHeaderEntry, UrlFilter } from './types';

export type ValidationIssue = {
  groupId: string;
  itemId: string;
  message: string;
};

const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const COOKIE_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const CSP_DIRECTIVE = /^[a-z][a-z0-9-]*$/i;
const CONTROL_CHARS = /[\r\n\0]/;
const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

export function validateHeaderState(state: HeaderState): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  for (const group of state.groups) {
    if (!group.enabled) continue;

    validateHeaders(group.id, group.requestHeaders, 'request', issues);
    validateHeaders(group.id, group.responseHeaders, 'response', issues);

    validateUrlFilters(group.id, group.filters, issues);

    for (const filter of group.domainFilters || []) {
      if (!filter.enabled) continue;
      const domain = filter.domain.trim();
      if (domain.includes('*')) {
        issues.push(
          issue(
            group.id,
            filter.id,
            'Enter a plain hostname without wildcards (subdomains match automatically).',
          ),
        );
      } else if (!DOMAIN.test(domain)) {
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
      if (!cookie.enabled) continue;
      if (!COOKIE_NAME.test(cookie.name.trim())) {
        issues.push(issue(group.id, cookie.id, 'Use a valid cookie name.'));
      } else if (CONTROL_CHARS.test(cookie.value) || CONTROL_CHARS.test(cookie.attributes)) {
        issues.push(
          issue(
            group.id,
            cookie.id,
            'Cookie values and attributes cannot contain line breaks or NUL characters.',
          ),
        );
      }
    }

    for (const directive of group.cspDirectives || []) {
      if (!directive.enabled) continue;
      if (!CSP_DIRECTIVE.test(directive.name.trim())) {
        issues.push(issue(group.id, directive.id, 'Use a valid CSP directive name.'));
      } else if (CONTROL_CHARS.test(directive.value)) {
        issues.push(
          issue(
            group.id,
            directive.id,
            'CSP directive values cannot contain line breaks or NUL characters.',
          ),
        );
      }
    }

    if (group.resourceTypes.length === 0) {
      issues.push(issue(group.id, group.id, 'Select at least one resource type.'));
    }
  }

  return issues;
}

function validateUrlFilters(groupId: string, filters: UrlFilter[], issues: ValidationIssue[]) {
  for (const filter of filters) {
    if (!filter.enabled) continue;
    if (!filter.pattern.trim()) {
      issues.push(issue(groupId, filter.id, 'Enter a URL pattern.'));
    } else if (
      isRegexFilterTarget(filter.pattern, filter.matchType) &&
      !isValidRegex(filter.pattern)
    ) {
      issues.push(issue(groupId, filter.id, 'Enter a valid regular expression.'));
    }
  }
}

function validateHeaders(
  groupId: string,
  headers: RequestHeaderEntry[],
  target: 'request' | 'response',
  issues: ValidationIssue[],
) {
  for (const header of headers) {
    if (!header.enabled) continue;
    const trimmedName = header.name.trim();
    if (!HEADER_NAME.test(trimmedName)) {
      issues.push(issue(groupId, header.id, 'Use a valid HTTP header name.'));
    } else if (
      target === 'request' &&
      header.operation === 'append' &&
      !isRequestHeaderAppendSupported(trimmedName)
    ) {
      issues.push(
        issue(
          groupId,
          header.id,
          `Chrome only supports appending standard multi-value request headers (not "${trimmedName}"). Use "set" instead.`,
        ),
      );
    } else if (header.operation !== 'remove' && CONTROL_CHARS.test(header.value)) {
      issues.push(
        issue(groupId, header.id, 'Header values cannot contain line breaks or NUL characters.'),
      );
    } else if (header.operation !== 'remove' && !header.value.trim() && !header.allowEmptyValue) {
      issues.push(issue(groupId, header.id, 'Enter a value or enable empty value.'));
    }
  }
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
