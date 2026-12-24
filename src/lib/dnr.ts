import { isRegexFilterTarget, toChromeRegex, usesRegexSubstitution } from './regex-filters';
import {
  isProfileEnabled,
  type CookieEntry,
  type HeaderGroup,
  type HeaderState,
  type RequestHeaderEntry,
  type UrlFilter,
  type UrlRedirect,
} from './types';
import { isValidRedirectTarget } from './url-patterns';
import { CONTROL_CHARS } from './utils';

type HeaderTarget = 'request' | 'response';
const MAX_REGEX_RULES = 1000;
type CompiledFilter = { kind: 'url' | 'regex'; pattern: string };
export type DynamicValueContext = { now?: number; uuid?: () => string; random?: () => number };
export type RuleCompilationContext = DynamicValueContext & {
  tabIdsByGroup?: Record<string, number[]>;
  regexFiltersByGroup?: Record<string, string[]>;
  appendRegexes?: Record<string, string>;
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
  return value.replace(/\{\{([a-z0-9_]+)\}\}/gi, (token, name: string) => {
    const key = name.toLowerCase();
    return Object.hasOwn(map, key) ? map[key]() : token;
  });
}

const isGroupActive = (g: HeaderGroup, now: number) =>
  isProfileEnabled(g, now) && g.resourceTypes.length > 0;
const groupEntry = <T>(entries: Record<string, T> | undefined, id: string) =>
  entries && Object.hasOwn(entries, id) ? entries[id] : undefined;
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
const isUsableRedirect = (r: UrlRedirect) => r.enabled && isValidRedirectTarget(r.targetUrl);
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
      ? { ...base, regexFilter: toChromeRegex(f.pattern), isUrlFilterCaseSensitive: true }
      : { ...base, urlFilter: f.pattern };

export function compileDynamicRules(
  state: HeaderState,
  ctx: RuleCompilationContext = {},
): chrome.declarativeNetRequest.Rule[] {
  const rules: chrome.declarativeNetRequest.Rule[] = [];
  const optionalRegexGroups = new Set<string>();
  const now = ctx.now ?? Date.now();
  const resolveHdr = (h: RequestHeaderEntry) =>
    h.operation === 'remove' ? h : { ...h, value: resolveDynamicValues(h.value, ctx) };

  // Assign priorities in profile order, regardless of how many profiles are paused.
  let priority = 10_000_000;
  state.groups.forEach((g) => {
    if (!isGroupActive(g, now)) return;
    const base = buildBaseCondition(g, groupEntry(ctx.tabIdsByGroup, g.id));
    if (!base) return;
    const filters = buildFilterTargets(g.filters, groupEntry(ctx.regexFiltersByGroup, g.id));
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

    const hasAppend = [...reqLayers, ...resLayers].some((layer) =>
      layer.some((header) => header.operation === 'append'),
    );
    const appendRegex = groupEntry(ctx.appendRegexes, g.id);
    if (appendRegex && filters.every((f) => f.kind === 'url')) optionalRegexGroups.add(g.id);
    const headerFilters: CompiledFilter[] =
      hasAppend && appendRegex
        ? [{ kind: 'regex', pattern: appendRegex }]
        : hasAppend
          ? removeContainedFilters(filters)
          : filters;
    const targets = headerFilters.length ? headerFilters : [undefined];
    for (let i = 0; i < Math.max(reqLayers.length, resLayers.length); i += 1) {
      for (const f of targets) {
        rules.push({
          id: rules.length + 1,
          priority: priority--,
          action: {
            type: 'modifyHeaders',
            ...(reqLayers[i]?.length ? { requestHeaders: reqLayers[i] } : {}),
            ...(resLayers[i]?.length ? { responseHeaders: resLayers[i] } : {}),
          },
          condition: withFilter(f, base),
        });
      }
    }

    g.redirects.filter(isUsableRedirect).forEach((r) => {
      const substitute = usesRegexSubstitution(r);
      let rTargets = filters;
      if (r.sourcePattern?.trim()) {
        rTargets = [compileFilter(r.sourcePattern, r.sourceType)];
      } else if (substitute) {
        // Alternation would renumber capture groups in every pattern after the first.
        rTargets = buildFilterTargets(g.filters);
      }
      const url = r.targetUrl.trim();
      for (const f of rTargets) {
        const rxSub = f.kind === 'regex' && substitute;
        rules.push({
          id: rules.length + 1,
          priority: priority--,
          action: { type: 'redirect', redirect: rxSub ? { regexSubstitution: url } : { url } },
          condition: withFilter(f, base),
        });
      }
    });
  });

  // A union of plain URL filters is optional. Preserve the original filters
  // when it would push a dynamic or session rule set above the regex quota.
  if (optionalRegexGroups.size && rules.length > MAX_REGEX_RULES) {
    const regexRules = rules.filter((rule) => rule.condition.regexFilter);
    const sessionCount = regexRules.filter((rule) => rule.condition.tabIds).length;
    if (Math.max(sessionCount, regexRules.length - sessionCount) > MAX_REGEX_RULES) {
      const appendRegexes = { ...ctx.appendRegexes };
      for (const id of optionalRegexGroups) delete appendRegexes[id];
      return compileDynamicRules(state, { ...ctx, appendRegexes });
    }
  }
  return rules;
}

export function countEnabledGroupRules(
  g: HeaderGroup,
  arg: number | Pick<RuleCompilationContext, 'now' | 'tabIdsByGroup'> = Date.now(),
): number {
  const now = typeof arg === 'number' ? arg : (arg.now ?? Date.now());
  const tabs = typeof arg === 'number' ? undefined : arg.tabIdsByGroup;
  if (!isGroupActive(g, now)) return 0;
  if (tabs !== undefined && resolveGroupTabIds(g, groupEntry(tabs, g.id))?.length === 0) return 0;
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
  const targets: CompiledFilter[] = [];
  const seen = new Set<string>();
  for (const filter of filters) {
    if (!isUsableFilter(filter)) continue;
    const target = compileFilter(filter.pattern, filter.matchType);
    const useChunks = target.kind === 'regex' && resolvedRegex?.length;
    const pattern = target.kind === 'url' ? target.pattern.toLowerCase() : target.pattern;
    const key = useChunks ? 'chunks' : target.kind + ':' + pattern;
    if (seen.has(key)) continue;
    seen.add(key);
    if (useChunks) {
      for (const pattern of resolvedRegex) targets.push({ kind: 'regex', pattern });
    } else {
      targets.push(target);
    }
  }
  return targets;
}

// DNR applies every matching append rule, even for alternatives in one profile.
function removeContainedFilters(filters: CompiledFilter[]): CompiledFilter[] {
  if (filters.length < 2) return filters;
  const wildcard = filters.find((filter) => filter.kind === 'url' && /^\*+$/.test(filter.pattern));
  if (wildcard) return [wildcard];
  const literals = filters
    .filter((filter) => filter.kind === 'url' && !/[|*^]/.test(filter.pattern))
    .map((filter) => filter.pattern.toLowerCase());
  return filters.filter((filter) => {
    if (filter.kind !== 'url') return true;
    const pattern = filter.pattern.toLowerCase();
    return !literals.some(
      (literal) => literal.length < pattern.length && pattern.includes(literal),
    );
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
