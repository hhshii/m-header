import { isRequestHeaderAppendSupported } from './dnr';
import { isRegexFilterTarget } from './regex-filters';
import type { HeaderState, RequestHeaderEntry } from './types';
import { CONTROL_CHARS } from './utils';

export type ValidationIssue = { groupId: string; itemId: string; message: string };

const TOKEN_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const CSP_DIRECTIVE = /^[a-z][a-z0-9-]*$/i;
const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

export function validateHeaderState(state: HeaderState): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  for (const group of state.groups) {
    if (!group.enabled) continue;
    const push = (itemId: string, message: string) =>
      issues.push({ groupId: group.id, itemId, message });

    const checkHeaders = (headers: RequestHeaderEntry[], target: 'request' | 'response') => {
      for (const h of headers) {
        if (!h.enabled) continue;
        const name = h.name.trim();
        if (!TOKEN_NAME.test(name)) push(h.id, 'Use a valid HTTP header name.');
        else if (
          target === 'request' &&
          h.operation === 'append' &&
          !isRequestHeaderAppendSupported(name)
        ) {
          push(
            h.id,
            `Chrome only supports appending standard multi-value request headers (not "${name}"). Use "set" instead.`,
          );
        } else if (h.operation !== 'remove' && CONTROL_CHARS.test(h.value)) {
          push(h.id, 'Header values cannot contain line breaks or NUL characters.');
        } else if (h.operation !== 'remove' && !h.value.trim() && !h.allowEmptyValue) {
          push(h.id, 'Enter a value or enable empty value.');
        }
      }
    };

    checkHeaders(group.requestHeaders, 'request');
    checkHeaders(group.responseHeaders, 'response');

    for (const f of group.filters) {
      if (!f.enabled) continue;
      if (!f.pattern.trim()) push(f.id, 'Enter a URL pattern.');
      else if (isRegexFilterTarget(f.pattern, f.matchType) && !isValidRegex(f.pattern)) {
        push(f.id, 'Enter a valid regular expression.');
      }
    }

    for (const f of group.domainFilters || []) {
      if (!f.enabled) continue;
      const domain = f.domain.trim();
      if (domain.includes('*')) {
        push(f.id, 'Enter a plain hostname without wildcards (subdomains match automatically).');
      } else if (!DOMAIN.test(domain)) push(f.id, 'Enter a hostname without a scheme or path.');
    }

    for (const r of group.redirects) {
      if (!r.enabled) continue;
      if (!isHttpUrlOrRegexSub(r.targetUrl, r.sourceType))
        push(r.id, 'Enter an absolute HTTP URL.');
      else if (r.sourceType === 'regex' && (!r.sourcePattern || !isValidRegex(r.sourcePattern))) {
        push(r.id, 'Enter a valid source regular expression.');
      } else if (!r.sourcePattern?.trim() && !group.filters.some((f) => f.enabled)) {
        push(r.id, 'Add a source pattern or an enabled URL filter.');
      }
    }

    for (const c of [...(group.requestCookies || []), ...(group.responseCookies || [])]) {
      if (!c.enabled) continue;
      if (!TOKEN_NAME.test(c.name.trim())) push(c.id, 'Use a valid cookie name.');
      else if (CONTROL_CHARS.test(c.value) || CONTROL_CHARS.test(c.attributes)) {
        push(c.id, 'Cookie values and attributes cannot contain line breaks or NUL characters.');
      }
    }

    for (const d of group.cspDirectives || []) {
      if (!d.enabled) continue;
      if (!CSP_DIRECTIVE.test(d.name.trim())) push(d.id, 'Use a valid CSP directive name.');
      else if (CONTROL_CHARS.test(d.value)) {
        push(d.id, 'CSP directive values cannot contain line breaks or NUL characters.');
      }
    }

    if (!group.resourceTypes.length) push(group.id, 'Select at least one resource type.');
  }

  return issues;
}

function isValidRegex(value: string): boolean {
  try {
    new RegExp(value);
    return true;
  } catch {
    return false;
  }
}

function isHttpUrlOrRegexSub(value: string, type?: string): boolean {
  const trimmed = value.trim();
  if (type === 'regex' && /^https?:\/\//i.test(trimmed)) return true;
  try {
    const protocol = new URL(trimmed).protocol;
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}
