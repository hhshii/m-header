import { resolveTabIdsByGroup } from './browser-scope';
import * as regex from './regex-filters';
import * as model from './types';
import type { HeaderGroup, HeaderState, RequestHeaderEntry, UrlRedirect } from './types';
import { CONTROL_CHARS } from './utils';

type Condition = chrome.declarativeNetRequest.RuleCondition;
type Action = chrome.declarativeNetRequest.RuleAction;
type Rule = chrome.declarativeNetRequest.Rule;
type Target = 'request' | 'response';
export type DynamicValueContext = { now?: number; uuid?: () => string; random?: () => number };
export type RuleCompilationContext = DynamicValueContext & {
  tabIdsByGroup?: Record<string, number[]>;
  regexFiltersByGroup?: Record<string, string[]>;
  appendRegexes?: Record<string, string>;
};

export async function resolveRuleContext(state: HeaderState): Promise<RuleCompilationContext> {
  if (typeof chrome === 'undefined') return {};
  const dnr = chrome.declarativeNetRequest;
  const check = typeof dnr?.isRegexSupported === 'function' ? regex.checkChromeRegex : undefined;
  const err = check && (await regex.validateChromeRegexes(state, check));
  if (err) throw new Error(err);
  const [tabIdsByGroup, regexFiltersByGroup, appendRegexes] = await Promise.all([
    typeof chrome.tabs?.query === 'function'
      ? resolveTabIdsByGroup(state, (q) => chrome.tabs.query(q))
      : undefined,
    check && regex.resolveRegexFiltersByGroup(state, check),
    check && regex.resolveAppendRegexes(state, check),
  ]);
  return { tabIdsByGroup, regexFiltersByGroup, appendRegexes };
}

const appendable = new Set(
  'accept accept-encoding accept-language access-control-request-headers cache-control connection content-language cookie forwarded if-match if-none-match keep-alive range te trailer transfer-encoding upgrade user-agent via want-digest x-forwarded-for'.split(
    ' ',
  ),
);
const hasText = (s: string) =>
  s.length > 0 &&
  ((s.charCodeAt(0) > 32 && s.charCodeAt(s.length - 1) > 32) || s.trim().length > 0);
export const isRequestHeaderAppendSupported = (n: string) => appendable.has(n.trim().toLowerCase());

export function resolveDynamicValues(value: string, ctx: DynamicValueContext = {}) {
  if (!value.includes('{{')) return value;
  const d = new Date(ctx.now ?? Date.now());
  const rnd = ctx.random ?? Math.random;
  const oct = () => (rnd() * 256) | 0;
  const tokens: Record<string, () => string> = {
    uuid: ctx.uuid ?? (() => crypto.randomUUID()),
    timestamp: () => String(Math.floor(d.getTime() / 1000)),
    utc_date: () => d.toUTCString(),
    iso_date: () => d.toISOString(),
    ip_v4: () => `${oct()}.${oct()}.${oct()}.${oct()}`,
  };
  return value.replace(/\{\{([a-z0-9_]+)\}\}/gi, (t, n: string) => {
    const k = n.toLowerCase();
    return Object.hasOwn(tokens, k) ? tokens[k]() : t;
  });
}

const lookup = <T>(m: Record<string, T> | undefined, id: string) =>
  m && Object.hasOwn(m, id) ? m[id] : undefined;
function tabs(g: HeaderGroup, ctx: RuleCompilationContext) {
  const scopes = g.browserFilters?.filter((r) => r.enabled);
  if (!scopes?.length) return;
  return (
    lookup(ctx.tabIdsByGroup, g.id) ?? scopes.filter((r) => r.type === 'tab').map((r) => r.scopeId)
  );
}
const domKeys = [
  ['initiatorDomains', 'excludedInitiatorDomains'],
  ['requestDomains', 'excludedRequestDomains'],
];
export function domainsFor(g: HeaderGroup) {
  const lists: Record<string, Set<string>> = {};
  for (const r of g.domainFilters ?? []) {
    if (!r.enabled) continue;
    const d = r.domain
      .trim()
      .replace(/^https?:\/\//i, '')
      .split('/')[0]
      .replace(/^(?:\*\.)+/, '')
      .replace(/^\.+|\.+$/g, '')
      .toLowerCase();
    const k = domKeys[Number(r.target === 'request')][Number(r.excluded)];
    if (d) (lists[k] ??= new Set()).add(d);
  }
  const out: Record<string, string[]> = {};
  for (const k in lists) out[k] = [...lists[k]];
  return out;
}

const usableHeader = (r: RequestHeaderEntry, t: Target) => {
  if (!r.enabled || !hasText(r.name)) return false;
  if (r.operation === 'remove') return true;
  if (t === 'request' && r.operation === 'append' && !isRequestHeaderAppendSupported(r.name))
    return false;
  return !CONTROL_CHARS.test(r.value) && (r.allowEmptyValue || hasText(r.value));
};
const usableDir = (r: model.CspDirective) =>
  r.enabled && hasText(r.name) && !CONTROL_CHARS.test(r.value);
const usableCookie = (r: model.CookieEntry) => usableDir(r) && !CONTROL_CHARS.test(r.attributes);
const usableRedir = (r: UrlRedirect) => r.enabled && regex.isValidRedirectTarget(r.targetUrl);
export function countEnabledHeaderEntries(items: RequestHeaderEntry[], target: Target) {
  let n = 0;
  for (let i = 0; i < items.length; i++) if (usableHeader(items[i], target)) n++;
  return n;
}

export function countEnabledGroupRules(
  g: HeaderGroup,
  opts: number | RuleCompilationContext = Date.now(),
) {
  const ctx = typeof opts === 'number' ? { now: opts } : opts;
  if (!model.isProfileEnabled(g, ctx.now) || !g.resourceTypes.length) return 0;
  if (ctx.tabIdsByGroup && tabs(g, ctx)?.length === 0) return 0;
  const scoped = g.filters.some((r) => r.enabled && hasText(r.pattern));
  return (
    countEnabledHeaderEntries(g.requestHeaders, 'request') +
    countEnabledHeaderEntries(g.responseHeaders, 'response') +
    (g.requestCookies?.filter(usableCookie).length ?? 0) +
    (g.responseCookies?.filter(usableCookie).length ?? 0) +
    Number(!!g.cspDirectives?.some(usableDir)) +
    g.redirects.filter((r) => usableRedir(r) && (scoped || r.sourcePattern?.trim())).length
  );
}
export const countEnabledRules = (s: HeaderState, ctx: RuleCompilationContext = {}) =>
  s.groups.reduce((sum, g) => sum + countEnabledGroupRules(g, ctx), 0);

// Duplicate names need separate priorities. Different names and directions share one layer.
function headerActions(g: HeaderGroup, ctx: RuleCompilationContext) {
  const actions: Action[] = [];
  const res = (v: string) => resolveDynamicValues(v, ctx);
  for (const target of ['request', 'response'] as const) {
    const counts = new Map<string, number>();
    const key = `${target}Headers` as const;
    const add = (name: string, op: model.HeaderOperation, value: string) => {
      const lower = name.toLowerCase();
      const idx = counts.get(lower) ?? 0;
      counts.set(lower, idx + 1);
      const header = target === 'request' && op === 'append' ? lower : name;
      const list = ((actions[idx] ??= { type: 'modifyHeaders' })[key] ??= []);
      list.push(op === 'remove' ? { header, operation: op } : { header, operation: op, value });
    };
    for (const h of g[key])
      if (usableHeader(h, target))
        add(h.name.trim(), h.operation, h.operation === 'remove' ? '' : res(h.value));
    for (const c of g[`${target}Cookies` as const] ?? []) {
      if (!usableCookie(c)) continue;
      const attrs = target === 'response' ? c.attributes.trim() : '';
      const val = `${c.name.trim()}=${res(c.value)}`;
      add(
        target === 'request' ? 'Cookie' : 'Set-Cookie',
        c.operation,
        attrs ? `${val}; ${res(attrs)}` : val,
      );
    }
    const csp = target === 'response' ? g.cspDirectives?.filter(usableDir) : undefined;
    if (csp?.length)
      add(
        'Content-Security-Policy',
        'set',
        csp.map((d) => `${d.name.trim()} ${res(d.value.trim())}`.trimEnd()).join('; '),
      );
  }
  return actions;
}

const regexCond = (v: string): Condition => ({
  regexFilter: regex.toChromeRegex(v),
  isUrlFilterCaseSensitive: true,
});
const makeCond = (v: string, t?: model.FilterMatchType): Condition =>
  regex.isRegexFilterTarget(v, t) ? regexCond(v) : { urlFilter: v };

function targets(rows: model.UrlFilter[], chunks?: string[]) {
  const out: Condition[] = [];
  const seen = new Set<string>();
  const push = (k: string, c: Condition) => !seen.has(k) && (seen.add(k), out.push(c));
  let combined = false;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const v = r.enabled ? r.pattern.trim() : '';
    if (!v) continue;
    if (r.matchType !== 'regex' && (r.matchType || !v.startsWith('^')))
      push(v.toLowerCase(), { urlFilter: v });
    else if (!chunks?.length) {
      const c = regexCond(v);
      push('r:' + c.regexFilter!, c);
    } else if (!combined) {
      combined = true;
      for (const ch of chunks) push('r:' + ch, regexCond(ch));
    }
  }
  return out;
}

// Chrome applies all matching append actions. A shorter literal may already cover a URL.
function distinct(filters: Condition[]) {
  if (filters.length < 2) return filters;
  let minLit = Infinity;
  let maxUrl = 0;
  for (let i = 0; i < filters.length; i++) {
    const u = filters[i].urlFilter;
    if (!u) continue;
    if (u.charCodeAt(0) === 42 && /^\*+$/.test(u)) return [filters[i]];
    if (u.length > maxUrl) maxUrl = u.length;
    if (!/[|*^]/.test(u) && u.length < minLit) minLit = u.length;
  }
  if (minLit >= maxUrl) return filters;
  const lits = filters
    .flatMap((f) => (f.urlFilter && !/[|*^]/.test(f.urlFilter) ? [f.urlFilter.toLowerCase()] : []))
    .sort((a, b) => a.length - b.length);
  return filters.filter(({ urlFilter }) => {
    if (!urlFilter || urlFilter.length <= minLit) return true;
    const url = urlFilter.toLowerCase();
    for (const lit of lits) {
      if (lit.length >= url.length) break;
      if (url.includes(lit)) return false;
    }
    return true;
  });
}

const appending = (h: chrome.declarativeNetRequest.ModifyHeaderInfo) => h.operation === 'append';

export function compileDynamicRules(state: HeaderState, ctx: RuleCompilationContext = {}): Rule[] {
  const rules: Rule[] = [];
  const optional = new Set<string>();
  const now = ctx.now ?? Date.now();
  const totals = { dynamic: 0, session: 0 };
  const regexes = { dynamic: 0, session: 0 };
  for (const g of state.groups) {
    if (!model.isProfileEnabled(g, now) || !g.resourceTypes.length) continue;
    const ids = tabs(g, ctx);
    if (ids?.length === 0) continue;
    const base: Condition = { resourceTypes: g.resourceTypes, ...domainsFor(g) };
    if (ids) base.tabIds = [...new Set(ids)];
    if (g.requestMethods?.length) base.requestMethods = g.requestMethods;
    const kind = base.tabIds ? 'session' : 'dynamic';
    const add = (action: Action, filter: Condition) => {
      if (++totals[kind] > 5000)
        throw new Error(`Chrome allows up to 5000 ${kind} header and redirect rules.`);
      if (filter.regexFilter) regexes[kind]++;
      const id = rules.length + 1;
      rules.push({ id, priority: 10_000_001 - id, action, condition: { ...base, ...filter } });
    };
    const filters = targets(g.filters, lookup(ctx.regexFiltersByGroup, g.id));
    const actions = headerActions(g, ctx);
    const append = lookup(ctx.appendRegexes, g.id);
    let matches = filters.length ? filters : [{}];
    if (
      actions.some((a) => a.requestHeaders?.some(appending) || a.responseHeaders?.some(appending))
    ) {
      if (append && filters.every((f) => f.urlFilter)) optional.add(g.id);
      matches = append ? [regexCond(append)] : distinct(matches);
    }
    for (const action of actions) for (const filter of matches) add(action, filter);
    let individual: Condition[] | undefined;
    for (const r of g.redirects) {
      if (!usableRedir(r)) continue;
      const src = r.sourcePattern?.trim();
      const url = r.targetUrl.trim();
      const sub = regex.usesRegexSubstitution(r);
      const sources = src
        ? [makeCond(src, r.sourceType)]
        : sub
          ? (individual ??= targets(g.filters))
          : filters;
      for (const f of sources)
        add(
          {
            type: 'redirect',
            redirect: f.regexFilter && sub ? { regexSubstitution: url } : { url },
          },
          f,
        );
    }
  }
  if (Math.max(regexes.dynamic, regexes.session) <= 1000) return rules;
  if (!optional.size) throw new Error('Chrome allows up to 1000 regex rules per rule set.');
  const appendRegexes = { ...ctx.appendRegexes };
  for (const id of optional) delete appendRegexes[id];
  return compileDynamicRules(state, { ...ctx, appendRegexes });
}
