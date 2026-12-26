import { isProfileEnabled, type HeaderState, type UrlFilter, type UrlRedirect } from './types';
import { CONTROL_CHARS } from './utils';

export function splitUrlFilter(pattern: string) {
  const prefix = pattern.startsWith('||')
    ? '^[a-z][a-z0-9+.-]*://(?:[^/?#:]+?\\.)??'
    : pattern.startsWith('|')
      ? '^'
      : '';
  const body = pattern.replace(/^\|\|?/, '');
  const esc = (p: string) =>
    p.replace(/[.*+?${}()|[\]\\]/g, '\\$&').replace(/\^/g, '(?:[^a-z0-9_.%-]|$)');
  return {
    prefix,
    parts: body.replace(/\|$/, '').split('*').map(esc),
    suffix: body.endsWith('|') ? '$' : '',
  };
}

export function isValidRedirectTarget(value: string) {
  const preview = value
    .trim()
    .replace(/\\[0-9]/g, (_, i: number, u: string) => (u[i - 1] === ':' ? '1' : 'example'));
  return (
    !CONTROL_CHARS.test(value) &&
    !preview.includes('\\') &&
    /^https?:\/\/[^/?#\s]/i.test(preview) &&
    URL.canParse(preview)
  );
}

export const usesRegexSubstitution = (r: UrlRedirect) =>
  r.sourceType === 'regex' || /\\\d/.test(r.targetUrl);
export function isRegexFilterTarget(pattern: string, type?: UrlFilter['matchType']) {
  const v = pattern.trim();
  return !!v && (type === 'regex' || (!type && v.startsWith('^')));
}

type Options = chrome.declarativeNetRequest.RegexOptions;
type Result = chrome.declarativeNetRequest.IsRegexSupportedResult;
export type RegexSupportChecker = (options: Options) => Promise<Result>;
const cache = new Map<string, Promise<Result>>();
export const checkChromeRegex: RegexSupportChecker = (options) => {
  const k = (options.requireCapturing ? '1' : '0') + options.regex;
  const hit = cache.get(k);
  if (hit) return hit;
  const req = chrome.declarativeNetRequest.isRegexSupported(options);
  if (cache.size >= 2048) cache.delete(cache.keys().next().value!);
  cache.set(k, req);
  void req.catch(() => cache.get(k) === req && cache.delete(k));
  return req;
};

// Let RE2 handle case folding so Chrome cannot turn \S into \s.
export const toChromeRegex = (v: string) => '(?i)' + v;
const check = (test: RegexSupportChecker, v: string, capture = false) =>
  test({
    regex: toChromeRegex(v),
    isCaseSensitive: true,
    ...(capture && { requireCapturing: true }),
  });
export const combineRegexPatterns = (v: string[]) =>
  v.length > 1 ? v.map((p) => `(?:${p})`).join('|') : (v[0] ?? '');
export function collectGroupRegexPatterns(rows: UrlFilter[]) {
  const set = new Set<string>();
  for (const { enabled, pattern, matchType } of rows)
    if (enabled && isRegexFilterTarget(pattern, matchType)) set.add(pattern.trim());
  return [...set];
}

export async function resolveRegexFilterChunks(patterns: string[], test: RegexSupportChecker) {
  const unique = [...new Set(patterns.map((p) => p.trim()).filter(Boolean))];
  const chunks: string[] = [];
  for (let start = 0, probe = unique.length; start < unique.length;) {
    let accepted = 1;
    let rejected = unique.length - start + 1;
    let best = unique[start];
    probe = Math.min(probe, rejected - 1);
    while (probe > accepted) {
      const candidate = combineRegexPatterns(unique.slice(start, start + probe));
      if ((await check(test, candidate)).isSupported) {
        best = candidate;
        accepted = probe;
      } else rejected = probe;
      probe = Math.min(accepted * 2, (accepted + rejected) >> 1);
    }
    chunks.push(best);
    start += accepted;
    probe = accepted + 1;
  }
  return chunks;
}

export async function resolveRegexFiltersByGroup(state: HeaderState, test: RegexSupportChecker) {
  const jobs: Promise<readonly [string, string[]]>[] = [];
  for (const g of state.groups) {
    if (!isProfileEnabled(g) || g.filters.length < 2) continue;
    const vals = collectGroupRegexPatterns(g.filters);
    if (vals.length > 1)
      jobs.push(resolveRegexFilterChunks(vals, test).then((p) => [g.id, p] as const));
  }
  return Object.fromEntries(await Promise.all(jobs));
}

function asRegex({ pattern, matchType }: UrlFilter) {
  const v = pattern.trim();
  if (isRegexFilterTarget(v, matchType)) return v;
  const { prefix, parts, suffix } = splitUrlFilter(v);
  return prefix + parts.join('.*') + suffix;
}
export async function resolveAppendRegexes(state: HeaderState, test: RegexSupportChecker) {
  const out: Record<string, string> = Object.create(null);
  const jobs: Promise<void>[] = [];
  for (const g of state.groups) {
    if (!isProfileEnabled(g) || g.filters.length < 2) continue;
    const edits = [g.requestHeaders, g.responseHeaders, g.requestCookies, g.responseCookies];
    if (!edits.some((l) => l?.some((r) => r.enabled && r.operation === 'append'))) continue;
    const active = g.filters.filter((r) => r.enabled && r.pattern.trim());
    if (active.length < 2 || active.every((f) => isRegexFilterTarget(f.pattern, f.matchType)))
      continue;
    const val = combineRegexPatterns([...new Set(active.map(asRegex))]);
    jobs.push(
      check(test, val).then((r) => {
        if (r.isSupported) out[g.id] = val;
      }),
    );
  }
  await Promise.all(jobs);
  return out;
}

export async function validateChromeRegexes(state: HeaderState, test: RegexSupportChecker) {
  const jobs = new Map<string, Promise<string | undefined>>();
  const add = (p: string, label: string, cap: boolean) => {
    const k = Number(cap) + p;
    if (jobs.has(k)) return;
    jobs.set(
      k,
      check(test, p, cap).then(({ isSupported, reason }) => {
        if (isSupported) return;
        if (reason === 'memoryLimitExceeded')
          return `${label} regex exceeds Chrome's 2KB complexity limit. Simplify the pattern or split it into smaller filters.`;
        return `${label} regex is not supported by Chrome: ${reason || 'unsupported RE2 syntax'}`;
      }),
    );
  };
  for (const g of state.groups) {
    if (!isProfileEnabled(g)) continue;
    const redirects = g.redirects.filter((r) => r.enabled);
    const inherited = redirects.some((r) => !r.sourcePattern?.trim() && usesRegexSubstitution(r));
    for (const v of collectGroupRegexPatterns(g.filters)) add(v, 'URL filter', inherited);
    for (const r of redirects) {
      const s = r.sourcePattern?.trim();
      if (s && isRegexFilterTarget(s, r.sourceType)) add(s, 'redirect', usesRegexSubstitution(r));
    }
  }
  return (await Promise.all(jobs.values())).find(Boolean);
}
