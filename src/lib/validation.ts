import { isRequestHeaderAppendSupported } from './dnr';
import { isRegexFilterTarget } from './regex-filters';
import {
  isProfileEnabled,
  type FilterMatchType,
  type HeaderState,
  type RequestHeaderEntry,
} from './types';
import { isValidRedirectTarget } from './url-patterns';
import { CONTROL_CHARS } from './utils';

export type ValidationIssue = { groupId: string; itemId: string; message: string };

const TOKEN_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const CSP_DIRECTIVE = /^[a-z][a-z0-9-]*$/i;
// Underscores are not valid in registered names, but internal hosts use them and Chrome matches them.
const DOMAIN = /^(?:\w(?:[\w-]{0,61}\w)?\.)*\w(?:[\w-]{0,61}\w)?$/;

export function validateHeaderState(state: HeaderState, now = Date.now()): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  for (const group of state.groups) {
    if (!isProfileEnabled(group, now)) continue;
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

    const enabledFilters = group.filters.filter((f) => f.enabled && f.pattern.trim());
    for (const f of group.filters) {
      if (!f.enabled) continue;
      const error = patternError(f.pattern.trim(), f.matchType, 'URL filter');
      if (error) push(f.id, error);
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
      const source = r.sourcePattern?.trim();
      const error = source && patternError(source, r.sourceType, 'Redirect source');
      if (!isValidRedirectTarget(r.targetUrl)) {
        push(r.id, 'Enter an absolute HTTP URL.');
      } else if (error) {
        push(r.id, error);
      } else if (!source && !enabledFilters.length) {
        push(r.id, 'Add a source pattern or an enabled URL filter.');
      } else if (r.targetUrl.includes('\\')) {
        let required = 0;
        for (const match of r.targetUrl.matchAll(/\\([0-9])/g)) {
          required = Math.max(required, Number(match[1]));
        }
        const patterns = source ? [{ pattern: source, matchType: r.sourceType }] : enabledFilters;
        if (
          patterns.some(
            (f) =>
              !isRegexFilterTarget(f.pattern, f.matchType) || captureCount(f.pattern) < required,
          )
        ) {
          push(r.id, 'Use only capture references available in every matching regex.');
        }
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

function patternError(pattern: string, type: FilterMatchType | undefined, label: string) {
  if (!pattern) return 'Enter a URL pattern.';
  if (/[^\x20-\x7e]/.test(pattern))
    return label + ' must use ASCII. Encode international hosts and URL characters.';
  if (!isRegexFilterTarget(pattern, type)) {
    if (pattern.startsWith('||*')) return label + ' cannot start with ||*.';
    return;
  }
  if (captureCount(pattern) < 0) {
    return label + ' must be a valid regular expression.';
  }
}

function captureCount(pattern: string): number {
  // Check grouping locally. Chrome's isRegexSupported makes the final RE2 decision.
  const compatible = pattern
    .replace(/\(\?[imsU-]+([:)])/g, (_, end) => (end === ':' ? '(?:' : '(?:)'))
    .replaceAll('(?P<', '(?<');
  try {
    // Match the empty alternative immediately, retaining every capture slot.
    return (new RegExp('|' + compatible).exec('')?.length ?? 1) - 1;
  } catch {
    return -1;
  }
}
