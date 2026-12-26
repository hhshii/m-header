import { isRequestHeaderAppendSupported } from './dnr';
import { isRegexFilterTarget, isValidRedirectTarget } from './regex-filters';
import * as model from './types';
import { CONTROL_CHARS } from './utils';

export type ValidationIssue = { groupId: string; itemId: string; message: string };
const token = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const domainRe = /^(?:\w(?:[\w-]{0,61}\w)?\.)*\w(?:[\w-]{0,61}\w)?$/;
const cspRe = /^[a-z][a-z0-9-]*$/i;
const noCtl = (k: string) => k + ' cannot contain line breaks or NUL characters.';

type GroupCache = WeakMap<model.HeaderGroup, ValidationIssue[]>;
type RowCaches = [WeakMap<object, string>, WeakMap<object, string>];
const rowCaches = new WeakMap<GroupCache, RowCaches>();

export function validateHeaderState(
  state: model.HeaderState,
  now = Date.now(),
  cache?: GroupCache,
) {
  let rows = cache && rowCaches.get(cache);
  if (cache && !rows) rowCaches.set(cache, (rows = [new WeakMap(), new WeakMap()]));
  const issues: ValidationIssue[] = [];
  for (const g of state.groups) {
    if (!model.isProfileEnabled(g, now)) continue;
    const found = cache?.get(g) ?? validate(g, rows);
    cache?.set(g, found);
    for (const issue of found) issues.push(issue);
  }
  return issues;
}

function inspect(v: string, type: model.FilterMatchType | undefined, label: string) {
  if (!v) return 'Enter a URL pattern.';
  if (/[^\x20-\x7e]/.test(v))
    return label + ' must use ASCII. Encode international hosts and URL characters.';
  if (!isRegexFilterTarget(v, type))
    return v.startsWith('||*') ? label + ' cannot start with ||*.' : -1;
  const js = v
    .replace(/\(\?[imsU-]+([:)])/g, (_, e) => (e === ':' ? '(?:' : '(?:)'))
    .replaceAll('(?P<', '(?<');
  try {
    return new RegExp('|' + js).exec('')!.length - 1;
  } catch {
    return label + ' must be a valid regular expression.';
  }
}

function checkHeader(r: model.RequestHeaderEntry, req: boolean) {
  if (!r.enabled) return '';
  const name = r.name.trim();
  if (!token.test(name)) return 'Use a valid HTTP header name.';
  if (req && r.operation === 'append' && !isRequestHeaderAppendSupported(name))
    return `Chrome only supports appending standard multi-value request headers (not "${name}"). Use "set" instead.`;
  if (r.operation === 'remove') return '';
  if (CONTROL_CHARS.test(r.value)) return noCtl('Header values');
  return !r.value.trim() && !r.allowEmptyValue ? 'Enter a value or enable empty value.' : '';
}

function validate(g: model.HeaderGroup, caches?: RowCaches) {
  const issues: ValidationIssue[] = [];
  const add = (itemId: string, message: string) => issues.push({ groupId: g.id, itemId, message });
  for (let t = 0; t < 2; t++) {
    const list = t === 0 ? g.requestHeaders : g.responseHeaders;
    const map = caches?.[t];
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      let msg = map?.get(r);
      if (msg === undefined) {
        msg = checkHeader(r, t === 0);
        map?.set(r, msg);
      }
      if (msg) add(r.id, msg);
    }
  }
  let avail = Infinity;
  for (const r of g.filters) {
    if (!r.enabled) continue;
    const p = r.pattern.trim();
    const res = inspect(p, r.matchType, 'URL filter');
    if (typeof res === 'string') add(r.id, res);
    if (p) avail = Math.min(avail, typeof res === 'number' ? res : -1);
  }
  for (const r of g.domainFilters ?? []) {
    if (!r.enabled) continue;
    const host = r.domain.trim();
    if (host.includes('*'))
      add(r.id, 'Enter a plain hostname without wildcards (subdomains match automatically).');
    else if (!domainRe.test(host)) add(r.id, 'Enter a hostname without a scheme or path.');
  }
  for (const { id, enabled, sourcePattern, sourceType, targetUrl } of g.redirects) {
    if (!enabled) continue;
    const p = sourcePattern?.trim();
    const count = p ? inspect(p, sourceType, 'Redirect source') : avail;
    if (!isValidRedirectTarget(targetUrl)) add(id, 'Enter an absolute HTTP URL.');
    else if (typeof count === 'string') add(id, count);
    else if (count === Infinity) add(id, 'Add a source pattern or an enabled URL filter.');
    else
      for (const [, idx] of targetUrl.matchAll(/\\(\d)/g)) {
        if (Number(idx) > count) {
          add(id, 'Use only capture references available in every matching regex.');
          break;
        }
      }
  }
  for (const list of [g.requestCookies, g.responseCookies, g.cspDirectives]) {
    for (const r of list ?? []) {
      if (!r.enabled) continue;
      const ck = 'attributes' in r;
      if (!(ck ? token : cspRe).test(r.name.trim()))
        add(r.id, `Use a valid ${ck ? 'cookie' : 'CSP directive'} name.`);
      else if (CONTROL_CHARS.test(r.value) || (ck && CONTROL_CHARS.test(String(r.attributes))))
        add(r.id, noCtl(ck ? 'Cookie values and attributes' : 'CSP directive values'));
    }
  }
  if (!g.resourceTypes.length) add(g.id, 'Select at least one resource type.');
  return issues;
}
