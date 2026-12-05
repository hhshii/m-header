import { combineRegexPatterns, isRegexFilterTarget } from './regex-filters';
import type {
  CookieEntry,
  HeaderGroup,
  HeaderState,
  RequestHeaderEntry,
  UrlFilter,
  UrlRedirect,
} from './types';
import { CONTROL_CHARS } from './utils';

type HeaderTarget = 'request' | 'response';
type CompiledFilter = { kind: 'url' | 'regex'; pattern: string };
export type DynamicValueContext = { now?: number; uuid?: () => string; random?: () => number };
export type RuleCompilationContext = DynamicValueContext & {
  tabIdsByGroup?: Record<string, number[]>;
  regexFiltersByGroup?: Record<string, string[]>;
};

const REQUEST_APPEND_HEADERS = new Set(
  'accept accept-encoding accept-language access-control-request-headers cache-control connection content-language cookie forwarded if-match if-none-match keep-alive range te trailer transfer-encoding upgrade user-agent via want-digest x-forwarded-for'.split(
    ' ',
  ),
);

export const isRequestHeaderAppendSupported = (name: string): boolean =>
  REQUEST_APPEND_HEADERS.has(name.trim().toLowerCase());
export const normalizeDomain = (v: string): string =>
  v
    .trim()
    .replace(/^https?:\/\//i, '')
    .split('/')[0]
    .replace(/^(?:\*\.)+/, '')
    .replace(/^\.+|\.+$/g, '')
    .toLowerCase();

export function resolveDynamicValues(value: string, ctx: DynamicValueContext = {}): string {
  const now = new Date(ctx.now ?? Date.now());
  const rnd = ctx.random ?? Math.random;
  const map: Record<string, () => string> = {
    uuid: ctx.uuid ?? (() => crypto.randomUUID()),
    timestamp: () => String(Math.floor(now.getTime() / 1000)),
    iso_date: () => now.toISOString(),
    utc_date: () => now.toUTCString(),
    ip_v4: () => Array.from({ length: 4 }, () => Math.floor(rnd() * 256)).join('.'),
  };
  return value.replace(/\{\{([a-z0-9_]+)\}\}/gi, (t, n: string) => map[n.toLowerCase()]?.() ?? t);
}

const isGroupActive = (g: HeaderGroup, now: number) =>
  g.enabled && g.resourceTypes.length > 0 && !(g.autoOffAt && g.autoOffAt <= now);
const priority = (gi: number, off: number) => Math.max(1, 10_000_000 - gi * 10_000 - off);
const isUsableHeader = (h: RequestHeaderEntry, t: HeaderTarget) =>
  h.enabled &&
  Boolean(h.name.trim()) &&
  (h.operation === 'remove' ||
    (!CONTROL_CHARS.test(h.value) && (Boolean(h.value.trim()) || Boolean(h.allowEmptyValue)))) &&
  !(t === 'request' && h.operation === 'append' && !isRequestHeaderAppendSupported(h.name));
const isUsableFilter = (f: UrlFilter) => f.enabled && f.pattern.trim().length > 0;
const isUsableCookie = (c: CookieEntry) =>
  c.enabled &&
  Boolean(c.name.trim()) &&
  !CONTROL_CHARS.test(c.value) &&
  !CONTROL_CHARS.test(c.attributes);
const isUsableRedirect = (r: UrlRedirect) => {
  if (!r.enabled) return false;
  const t = r.targetUrl.trim();
  if (/^https?:\/\//i.test(t) && r.targetUrl.includes('\\')) return true;
  try {
    const p = new URL(t).protocol;
    return p === 'http:' || p === 'https:';
  } catch {
    return false;
  }
};
const compileFilter = (pattern: string, matchType?: UrlFilter['matchType']): CompiledFilter => {
  const p = pattern.trim();
  return { kind: isRegexFilterTarget(p, matchType) ? 'regex' : 'url', pattern: p };
};
const withFilter = (
  f: CompiledFilter | undefined,
  base: chrome.declarativeNetRequest.RuleCondition,
): chrome.declarativeNetRequest.RuleCondition =>
  !f
    ? { ...base }
    : f.kind === 'regex'
      ? { ...base, regexFilter: f.pattern }
      : { ...base, urlFilter: f.pattern };

export function compileDynamicRules(
  state: HeaderState,
  ctx: RuleCompilationContext = {},
): chrome.declarativeNetRequest.Rule[] {
  const rules: chrome.declarativeNetRequest.Rule[] = [];
  const now = ctx.now ?? Date.now();
  const resolveHdr = (h: RequestHeaderEntry) =>
    h.operation === 'remove' ? h : { ...h, value: resolveDynamicValues(h.value, ctx) };

  state.groups.forEach((g, gi) => {
    if (!isGroupActive(g, now)) return;
    const base = buildBaseCondition(g, ctx.tabIdsByGroup?.[g.id]);
    if (!base) return;
    const filters = buildFilterTargets(g.filters, ctx.regexFiltersByGroup?.[g.id]);
    const targets = filters.length ? filters : [undefined];
    const reqLayers = partitionLayers(
      [
        ...g.requestHeaders.map(resolveHdr),
        ...(g.requestCookies || []).map((c) => toCookieHeader(c, 'request', ctx)),
      ],
      'request',
    );
    const resLayers = partitionLayers(
      [
        ...g.responseHeaders.map(resolveHdr),
        ...(g.responseCookies || []).map((c) => toCookieHeader(c, 'response', ctx)),
        ...toCspHeaders(g, ctx),
      ],
      'response',
    );

    for (let i = 0; i < Math.max(reqLayers.length, resLayers.length); i += 1) {
      for (const f of targets) {
        rules.push({
          id: rules.length + 1,
          priority: priority(gi, i),
          action: {
            type: 'modifyHeaders',
            ...(reqLayers[i]?.length ? { requestHeaders: reqLayers[i] } : {}),
            ...(resLayers[i]?.length ? { responseHeaders: resLayers[i] } : {}),
          },
          condition: withFilter(f, base),
        });
      }
    }

    g.redirects.filter(isUsableRedirect).forEach((r, ri) => {
      const rTargets = r.sourcePattern?.trim()
        ? [compileFilter(r.sourcePattern, r.sourceType)]
        : filters;
      const url = r.targetUrl.trim();
      for (const f of rTargets) {
        const rxSub = f.kind === 'regex' && (r.sourceType === 'regex' || /\\[0-9]/.test(url));
        rules.push({
          id: rules.length + 1,
          priority: priority(gi, 5_000 + ri),
          action: { type: 'redirect', redirect: rxSub ? { regexSubstitution: url } : { url } },
          condition: withFilter(f, base),
        });
      }
    });
  });

  return rules;
}

export function countEnabledGroupRules(
  g: HeaderGroup,
  arg: number | Pick<RuleCompilationContext, 'now' | 'tabIdsByGroup'> = Date.now(),
): number {
  const now = typeof arg === 'number' ? arg : (arg.now ?? Date.now());
  const tabs = typeof arg === 'number' ? undefined : arg.tabIdsByGroup;
  if (!isGroupActive(g, now)) return 0;
  if (tabs !== undefined && resolveGroupTabIds(g, tabs[g.id])?.length === 0) return 0;
  const hasFilters = g.filters.some(isUsableFilter);
  return (
    countEnabledHeaderEntries(g.requestHeaders, 'request') +
    countEnabledHeaderEntries(g.responseHeaders, 'response') +
    (g.requestCookies || []).filter(isUsableCookie).length +
    (g.responseCookies || []).filter(isUsableCookie).length +
    (toCspHeaders(g).length ? 1 : 0) +
    g.redirects.filter(
      (r) => isUsableRedirect(r) && (Boolean(r.sourcePattern?.trim()) || hasFilters),
    ).length
  );
}

export const countEnabledRules = (
  s: HeaderState,
  ctx: Pick<RuleCompilationContext, 'now' | 'tabIdsByGroup'> = {},
): number => s.groups.reduce((n, g) => n + countEnabledGroupRules(g, ctx), 0);
export const countEnabledHeaderEntries = (
  headers: RequestHeaderEntry[],
  target: HeaderTarget,
): number => headers.filter((h) => isUsableHeader(h, target)).length;
export const countEnabledRedirectEntries = (redirects: UrlRedirect[]): number =>
  redirects.filter(isUsableRedirect).length;

function partitionLayers(
  headers: RequestHeaderEntry[],
  target: HeaderTarget,
): chrome.declarativeNetRequest.ModifyHeaderInfo[][] {
  const layers: chrome.declarativeNetRequest.ModifyHeaderInfo[][] = [];
  const counts = new Map<string, number>();
  for (const h of headers) {
    if (!isUsableHeader(h, target)) continue;
    const key = h.name.trim().toLowerCase();
    const idx = counts.get(key) ?? 0;
    counts.set(key, idx + 1);
    const header = target === 'request' && h.operation === 'append' ? key : h.name.trim();
    (layers[idx] ??= []).push(
      h.operation === 'remove'
        ? { header, operation: 'remove' }
        : { header, operation: h.operation, value: h.value },
    );
  }
  return layers;
}

function buildFilterTargets(filters: UrlFilter[], resolvedRegex?: string[]): CompiledFilter[] {
  const usable = filters.filter(isUsableFilter).map((f) => compileFilter(f.pattern, f.matchType));
  const rxUnique = [...new Set(usable.filter((f) => f.kind === 'regex').map((f) => f.pattern))];
  const rxList = resolvedRegex?.length
    ? resolvedRegex
    : rxUnique.length
      ? [combineRegexPatterns(rxUnique)]
      : [];
  const seen = new Set<string>();
  let addedRx = false;
  return usable.flatMap((f) => {
    if (f.kind === 'regex')
      return addedRx
        ? []
        : ((addedRx = true), rxList.map((pattern) => ({ kind: 'regex' as const, pattern })));
    return seen.has(f.pattern) ? [] : (seen.add(f.pattern), [f]);
  });
}

function resolveGroupTabIds(g: HeaderGroup, resolved: number[] | undefined): number[] | undefined {
  const scopes = (g.browserFilters || []).filter((f) => f.enabled);
  return scopes.length
    ? (resolved ?? scopes.filter((f) => f.type === 'tab').map((f) => f.scopeId))
    : undefined;
}

function buildBaseCondition(
  g: HeaderGroup,
  resolvedTabs: number[] | undefined,
): chrome.declarativeNetRequest.RuleCondition | undefined {
  const cond: chrome.declarativeNetRequest.RuleCondition = { resourceTypes: g.resourceTypes };
  const domains = (g.domainFilters || []).filter((f) => f.enabled && f.domain.trim());
  const buckets = [
    ['requestDomains', 'request', false],
    ['excludedRequestDomains', 'request', true],
    ['initiatorDomains', 'tab', false],
    ['excludedInitiatorDomains', 'tab', true],
  ] as const;
  for (const [key, target, excluded] of buckets) {
    const list = [
      ...new Set(
        domains
          .filter((f) => f.target === target && f.excluded === excluded)
          .map((f) => normalizeDomain(f.domain))
          .filter(Boolean),
      ),
    ];
    if (list.length) cond[key] = list;
  }
  if (g.requestMethods?.length) cond.requestMethods = g.requestMethods;
  const tabIds = resolveGroupTabIds(g, resolvedTabs);
  if (tabIds !== undefined) {
    if (!tabIds.length) return undefined;
    cond.tabIds = [...new Set(tabIds)];
  }
  return cond;
}

function toCookieHeader(
  c: CookieEntry,
  t: HeaderTarget,
  ctx: RuleCompilationContext,
): RequestHeaderEntry {
  const attrs = t === 'response' ? c.attributes.trim() : '';
  return {
    id: c.id,
    enabled: isUsableCookie(c),
    name: t === 'request' ? 'Cookie' : 'Set-Cookie',
    value: `${c.name.trim()}=${resolveDynamicValues(c.value, ctx)}${attrs ? `; ${resolveDynamicValues(attrs, ctx)}` : ''}`,
    operation: c.operation,
  };
}

function toCspHeaders(g: HeaderGroup, ctx: RuleCompilationContext = {}): RequestHeaderEntry[] {
  const value = (g.cspDirectives || [])
    .filter((d) => d.enabled && Boolean(d.name.trim()) && !CONTROL_CHARS.test(d.value))
    .map(
      (d) =>
        `${d.name.trim()}${d.value.trim() ? ` ${resolveDynamicValues(d.value.trim(), ctx)}` : ''}`,
    )
    .join('; ');
  return value
    ? [
        {
          id: `csp-${g.id}`,
          enabled: true,
          name: 'Content-Security-Policy',
          value,
          operation: 'set',
        },
      ]
    : [];
}
