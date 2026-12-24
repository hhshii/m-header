import {
  DEFAULT_STATE,
  normalizeResourceTypes,
  REQUEST_METHODS,
  type BrowserScopeFilter,
  type CookieEntry,
  type CspDirective,
  type DomainFilter,
  type HeaderOperation,
  type HeaderState,
  type RequestMethod,
  type SaveResult,
  type UrlRedirect,
} from './types';
import { createId, hasChromeStorage, toErrorMessage } from './utils';

export const HEADER_STATE_STORAGE_KEY = 'mHeaderState';
export const HEADER_STATE_SYNC_META_KEY = 'mHeaderState_meta';
export const HEADER_STATE_SYNC_CHUNK_PREFIX = 'mHeaderState_chunk_';
export const HEADER_DRAFT_STORAGE_KEY = 'mHeaderDraft';
export const SYNC_CHUNK_MAX_BYTES = 6_000;
const STORAGE_VERSION = 2;
const PORTABLE_SCHEMA = 'm-header.local-state';
const utf8 = new TextEncoder();

type StoredState = { version: 1 | typeof STORAGE_VERSION; sourceId?: string; state: HeaderState };
type SyncMeta = {
  version: typeof STORAGE_VERSION;
  chunked: true;
  chunkCount: number;
  checksum?: string;
  sourceId?: string;
};
type SyncSnap = {
  stored: unknown;
  complete: boolean;
  meta?: SyncMeta;
  legacy?: unknown;
  chunks: Record<string, string>;
};
export type HeaderDraft = { sourceId?: string; state: HeaderState };

const EMPTY_SYNC: SyncSnap = { stored: undefined, complete: false, chunks: {} };
const hasSyncGet = () =>
  typeof chrome !== 'undefined' && typeof chrome.storage?.sync?.get === 'function';
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isPos = (v: unknown) =>
  (typeof v === 'number' || typeof v === 'string') && Number.isFinite(Number(v)) && Number(v) > 0;
const MAX_CHROME_ID = 0x7fffffff;
const methods = new Set<string>(REQUEST_METHODS);
const rowFields = [
  'headers',
  'requestHeaders',
  'responseHeaders',
  'filters',
  'domainFilters',
  'browserFilters',
  'requestCookies',
  'responseCookies',
  'cspDirectives',
  'redirects',
];

function isProfile(g: unknown): boolean {
  if (!isRecord(g) || !(g.id || g.name || rowFields.some((key) => key in g))) return false;
  if (g.enabled !== undefined && typeof g.enabled !== 'boolean') return false;
  for (const key of rowFields) {
    const rows = g[key];
    if (rows === undefined) continue;
    if (!Array.isArray(rows) || !rows.every(isRecord)) return false;
    for (const row of rows) {
      if (row.enabled !== undefined && typeof row.enabled !== 'boolean') return false;
      if (
        key === 'domainFilters' &&
        row.excluded !== undefined &&
        typeof row.excluded !== 'boolean'
      )
        return false;
      if (
        key === 'redirects' &&
        row.sourcePattern !== undefined &&
        typeof row.sourcePattern !== 'string'
      )
        return false;
    }
  }
  if (
    Array.isArray(g.browserFilters) &&
    !g.browserFilters.every(
      (f) =>
        (f.type === 'tab' || f.type === 'tab-group' || f.type === 'window') &&
        isPos(f.scopeId) &&
        Number.isInteger(Number(f.scopeId)) &&
        Number(f.scopeId) <= MAX_CHROME_ID,
    )
  )
    return false;
  if (
    g.requestMethods !== undefined &&
    (!Array.isArray(g.requestMethods) ||
      (g.requestMethods.length && !g.requestMethods.some((m) => methods.has(m))))
  )
    return false;
  return g.resourceTypes === undefined || Array.isArray(g.resourceTypes);
}

const isStateLike = (
  v: unknown,
): v is { groups: Record<string, unknown>[]; syncEnabled?: unknown } =>
  isRecord(v) && Array.isArray(v.groups) && v.groups.length > 0 && v.groups.every(isProfile);
const chunkKeys = (n: number) => Array.from({ length: n }, (_, i) => getSyncChunkKey(i));
const wrapStored = (state: HeaderState, sourceId?: string): StoredState => ({
  version: STORAGE_VERSION,
  ...(sourceId ? { sourceId } : {}),
  state,
});
const mapArr = <T>(v: unknown, fn: (item: Record<string, unknown>, i: number) => T): T[] =>
  Array.isArray(v) ? v.map((item, i) => fn((item ?? {}) as Record<string, unknown>, i)) : [];
const toText = (v: unknown, fallback = ''): string =>
  typeof v === 'string'
    ? v || fallback
    : typeof v === 'number' || typeof v === 'boolean'
      ? String(v)
      : fallback;

export const getSyncChunkKey = (index: number): string =>
  `${HEADER_STATE_SYNC_CHUNK_PREFIX}${index}`;
export const isSyncStateChangeKey = (key: string): boolean =>
  key === HEADER_STATE_STORAGE_KEY ||
  key === HEADER_STATE_SYNC_META_KEY ||
  key.startsWith(HEADER_STATE_SYNC_CHUNK_PREFIX);
export const hasActiveSyncStateChange = (
  changes: Record<string, chrome.storage.StorageChange>,
): boolean =>
  Object.entries(changes).some(([k, c]) => isSyncStateChangeKey(k) && c.newValue !== undefined);
const hasChunkedSync = (changes: Record<string, chrome.storage.StorageChange>) =>
  Object.entries(changes).some(
    ([k, c]) =>
      c.newValue !== undefined &&
      (k === HEADER_STATE_SYNC_META_KEY || k.startsWith(HEADER_STATE_SYNC_CHUNK_PREFIX)),
  );

async function readLocal(key: string): Promise<unknown> {
  if (!hasChromeStorage()) {
    try {
      const raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : undefined;
    } catch {
      return undefined;
    }
  }
  return chrome.storage.local.get ? (await chrome.storage.local.get(key))[key] : undefined;
}

async function writeLocal(key: string, value: unknown): Promise<void> {
  if (hasChromeStorage()) return chrome.storage.local.set({ [key]: value });
  window.localStorage.setItem(key, JSON.stringify(value));
}

export async function loadHeaderState(): Promise<HeaderState> {
  const [local, synced] = await Promise.all([
    readLocal(HEADER_STATE_STORAGE_KEY),
    hasSyncGet() ? readSyncArea(chrome.storage.sync).catch(() => EMPTY_SYNC) : EMPTY_SYNC,
  ]);
  const syncedVal = synced.complete ? synced.stored : synced.legacy;
  if (isStateLike(unwrapStored(syncedVal).state)) {
    const s = normalizeHeaderState(syncedVal);
    if (s.syncEnabled) return s;
  }
  return normalizeHeaderState(local);
}

export async function loadHeaderDraft(): Promise<HeaderDraft | undefined> {
  const draft = unwrapStored(await readLocal(HEADER_DRAFT_STORAGE_KEY));
  if (!isStateLike(draft.state)) return undefined;
  const state = normalizeHeaderState(draft.state);
  // Preserve unfinished edits and optional fields absent from the editor's draft.
  if (draft.state.syncEnabled === undefined) delete state.syncEnabled;
  for (const [index, group] of state.groups.entries()) {
    const original = draft.state.groups[index];
    if (original.name === '') group.name = '';
    for (const field of [
      'domainFilters',
      'browserFilters',
      'requestMethods',
      'requestCookies',
      'responseCookies',
      'cspDirectives',
    ] as const) {
      if (original[field] === undefined) delete group[field];
    }
  }
  return { state, ...(draft.sourceId ? { sourceId: draft.sourceId } : {}) };
}

export const persistHeaderDraft = (
  state: HeaderState,
  opts: { sourceId?: string } = {},
): Promise<void> => writeLocal(HEADER_DRAFT_STORAGE_KEY, wrapStored(state, opts.sourceId));

export async function persistCommittedHeaderState(
  state: HeaderState,
  opts: { sourceId?: string } = {},
): Promise<void> {
  const norm = normalizeHeaderState(state);
  const stored = wrapStored(norm, opts.sourceId);
  if (!hasChromeStorage()) return writeLocal(HEADER_STATE_STORAGE_KEY, stored);

  const local = chrome.storage.local;
  const sync = chrome.storage.sync;
  const prevLocal = await readLocal(HEADER_STATE_STORAGE_KEY);
  const previous = unwrapStored(prevLocal).state;
  const needsSync = norm.syncEnabled || (isRecord(previous) && previous.syncEnabled === true);
  const prevSynced = hasSyncGet()
    ? await readSyncArea(sync).catch((error) => {
        if (needsSync) throw error;
        return EMPTY_SYNC;
      })
    : EMPTY_SYNC;
  let writtenSync: string[] = [];

  try {
    if (norm.syncEnabled && sync) {
      const { payload, stale } = prepareChunkedSync(stored, prevSynced);
      await sync.set(payload);
      writtenSync = Object.keys(payload);
      if (stale.length && sync.remove) await sync.remove(stale);
    } else if (
      sync?.remove &&
      (!hasSyncGet() || prevSynced.meta || prevSynced.legacy !== undefined)
    ) {
      const rm = prevSynced.meta
        ? [
            HEADER_STATE_STORAGE_KEY,
            HEADER_STATE_SYNC_META_KEY,
            ...chunkKeys(prevSynced.meta.chunkCount),
          ]
        : HEADER_STATE_STORAGE_KEY;
      await sync.remove(rm);
    }
    await local.set({ [HEADER_STATE_STORAGE_KEY]: stored });
  } catch (err) {
    if (prevLocal !== undefined)
      await local.set({ [HEADER_STATE_STORAGE_KEY]: prevLocal }).catch(() => undefined);
    else if (local.remove) await local.remove(HEADER_STATE_STORAGE_KEY).catch(() => undefined);
    if (sync && (writtenSync.length || !norm.syncEnabled))
      await restoreSync(sync, prevSynced, writtenSync);
    throw err;
  }
}

export async function saveHeaderState(
  state: HeaderState,
  opts: { sourceId?: string } = {},
): Promise<SaveResult> {
  if (!hasChromeStorage()) {
    await persistCommittedHeaderState(state, opts);
    await discardMatchingHeaderDraft(state, opts.sourceId);
    return { ok: true, ruleCount: 0 };
  }
  return normalizeSaveResult(
    await chrome.runtime.sendMessage({
      type: 'M_HEADER_SAVE_STATE',
      state,
      sourceId: opts.sourceId,
    }),
  );
}

// Run the entire transaction in the service worker's queue, even if the popup closes.
export async function applyAndPersistHeaderState(
  state: HeaderState,
  opts: { sourceId?: string },
  apply: (state: HeaderState) => Promise<SaveResult>,
): Promise<SaveResult> {
  if (!isStateLike(state)) return { ok: false, ruleCount: 0, error: 'Invalid profile data.' };
  const prev = await loadHeaderState();
  const norm = normalizeHeaderState(state);
  const res = await apply(norm);
  if (!res.ok) return res;
  try {
    await persistCommittedHeaderState(norm, opts);
  } catch (err) {
    const rollback = await apply(prev).catch((error) => ({
      ok: false,
      error: toErrorMessage(error, 'Unknown rollback error'),
    }));
    const reason = toErrorMessage(err, 'Unknown storage error');
    return {
      ok: false,
      ruleCount: 0,
      error: rollback.ok
        ? `Rules were rolled back because storage failed: ${reason}`
        : `Storage failed: ${reason}. Could not restore rules: ${rollback.error}`,
    };
  }
  // The commit succeeded. Recheck draft ownership before retrying a transient cleanup failure.
  const clearDraft = () => discardMatchingHeaderDraft(state, opts.sourceId);
  await clearDraft()
    .catch(clearDraft)
    .catch(() => undefined);
  return res;
}

export function subscribeHeaderState(
  listener: (state: HeaderState, meta: { sourceId?: string }) => void,
): () => void {
  if (!hasChromeStorage() || !chrome.storage.onChanged) return () => undefined;
  let active = true;
  let revision = 0;
  const emit = (raw: unknown) => {
    const s = unwrapStored(raw);
    listener(normalizeHeaderState(s.state), { sourceId: s.sourceId });
  };
  const onChange = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'local') {
      if (HEADER_STATE_STORAGE_KEY in changes) {
        revision++;
        emit(changes[HEADER_STATE_STORAGE_KEY].newValue);
      }
      return;
    }
    if (area !== 'sync' || !hasActiveSyncStateChange(changes)) return;
    const current = ++revision;
    if (!hasChunkedSync(changes)) {
      const legacy = changes[HEADER_STATE_STORAGE_KEY]?.newValue;
      if (isStateLike(unwrapStored(legacy).state)) emit(legacy);
      return;
    }
    void resolveSyncedStateFromChanges(changes).then(
      (res) => {
        if (active && current === revision && res) listener(res.state, { sourceId: res.sourceId });
      },
      () => undefined,
    );
  };
  chrome.storage.onChanged.addListener(onChange);
  return () => {
    active = false;
    chrome.storage.onChanged.removeListener(onChange);
  };
}

export async function resolveSyncedStateFromChanges(
  changes: Record<string, chrome.storage.StorageChange>,
): Promise<{ stored: unknown; state: HeaderState; sourceId?: string } | undefined> {
  if (!hasActiveSyncStateChange(changes)) return undefined;
  if (hasChunkedSync(changes)) {
    const snap = hasSyncGet() ? await readSyncArea(chrome.storage.sync) : readSyncChanges(changes);
    if (!snap.complete || snap.stored === undefined) return undefined;
    const u = unwrapStored(snap.stored);
    if (!isStateLike(u.state)) return undefined;
    return {
      stored: snap.stored,
      state: normalizeHeaderState(u.state),
      sourceId: u.sourceId ?? snap.meta?.sourceId,
    };
  }
  const legacy = changes[HEADER_STATE_STORAGE_KEY]?.newValue;
  if (legacy === undefined) return undefined;
  const u = unwrapStored(legacy);
  if (!isStateLike(u.state)) return undefined;
  return { stored: legacy, state: normalizeHeaderState(u.state), sourceId: u.sourceId };
}

export function splitSyncChunks(serialized: string, maxItemBytes = SYNC_CHUNK_MAX_BYTES): string[] {
  const chunks: string[] = [];
  let cur = '';
  let curBytes = 0;
  for (const ch of serialized) {
    const code = ch.charCodeAt(0);
    const b =
      ch.length === 1 && code >= 0x20 && code < 0x80 && code !== 0x22 && code !== 0x5c
        ? 1
        : utf8.encode(JSON.stringify(ch)).byteLength - 2;
    const overhead = utf8.encode(getSyncChunkKey(chunks.length)).byteLength + 2;
    if (cur.length && overhead + curBytes + b > maxItemBytes) {
      chunks.push(cur);
      cur = ch;
      curBytes = b;
    } else {
      cur += ch;
      curBytes += b;
    }
  }
  if (cur.length || !chunks.length) chunks.push(cur);
  return chunks;
}

export async function discardMatchingHeaderDraft(
  state: HeaderState,
  sourceId?: string,
): Promise<void> {
  const draft = await loadHeaderDraft();
  if (
    !draft ||
    (sourceId && draft.sourceId !== sourceId) ||
    JSON.stringify(normalizeHeaderState(draft.state)) !==
      JSON.stringify(normalizeHeaderState(state))
  )
    return;
  if (!hasChromeStorage()) window.localStorage.removeItem(HEADER_DRAFT_STORAGE_KEY);
  else if (chrome.storage.local.remove) await chrome.storage.local.remove(HEADER_DRAFT_STORAGE_KEY);
}

function prepareChunkedSync(stored: StoredState, prev: SyncSnap) {
  const serialized = JSON.stringify(stored);
  const chunks = splitSyncChunks(serialized);
  const meta: SyncMeta = {
    version: STORAGE_VERSION,
    chunked: true,
    chunkCount: chunks.length,
    checksum: fnv1aHex(serialized),
    ...(stored.sourceId ? { sourceId: stored.sourceId } : {}),
  };
  const entries = chunks.map((c, i) => [getSyncChunkKey(i), c] as const);
  const payload = Object.fromEntries([[HEADER_STATE_SYNC_META_KEY, meta], ...entries]);

  const stale = [
    ...(prev.legacy !== undefined ? [HEADER_STATE_STORAGE_KEY] : []),
    ...(prev.meta && prev.meta.chunkCount > chunks.length
      ? chunkKeys(prev.meta.chunkCount).slice(chunks.length)
      : []),
  ];
  return { payload, stale };
}

async function restoreSync(
  sync: Pick<chrome.storage.StorageArea, 'remove' | 'set'>,
  prev: SyncSnap,
  written: string[],
) {
  const payload: Record<string, unknown> = {
    ...(prev.meta ? { [HEADER_STATE_SYNC_META_KEY]: prev.meta, ...prev.chunks } : {}),
    ...(prev.legacy !== undefined ? { [HEADER_STATE_STORAGE_KEY]: prev.legacy } : {}),
  };
  const rm = written.filter((k) => !(k in payload));
  if (rm.length && sync.remove) await sync.remove(rm).catch(() => undefined);
  if (Object.keys(payload).length) await sync.set(payload).catch(() => undefined);
}

async function readSyncArea(sync: Pick<chrome.storage.StorageArea, 'get'>): Promise<SyncSnap> {
  const h = await sync.get([HEADER_STATE_STORAGE_KEY, HEADER_STATE_SYNC_META_KEY]);
  const meta = h[HEADER_STATE_SYNC_META_KEY];
  const legacy = h[HEADER_STATE_STORAGE_KEY];
  if (!isSyncMeta(meta))
    return { stored: legacy, complete: legacy !== undefined, legacy, chunks: {} };
  const keys = chunkKeys(meta.chunkCount);
  return assembleSync(meta, keys.length ? await sync.get(keys) : {}, legacy);
}

function readSyncChanges(changes: Record<string, chrome.storage.StorageChange>): SyncSnap {
  const meta = changes[HEADER_STATE_SYNC_META_KEY]?.newValue;
  const legacy = changes[HEADER_STATE_STORAGE_KEY]?.newValue;
  if (!isSyncMeta(meta)) return { stored: undefined, complete: false, legacy, chunks: {} };
  return assembleSync(
    meta,
    Object.fromEntries(chunkKeys(meta.chunkCount).map((k) => [k, changes[k]?.newValue])),
    legacy,
  );
}

function assembleSync(meta: SyncMeta, record: Record<string, unknown>, legacy: unknown): SyncSnap {
  const chunks: Record<string, string> = {};
  const parts: string[] = [];
  for (const k of chunkKeys(meta.chunkCount)) {
    const p = record[k];
    if (typeof p !== 'string') return { stored: undefined, complete: false, meta, legacy, chunks };
    parts.push(p);
    chunks[k] = p;
  }
  const raw = parts.join('');
  if (meta.checksum && fnv1aHex(raw) !== meta.checksum)
    return { stored: undefined, complete: false, meta, legacy, chunks };
  try {
    return { stored: JSON.parse(raw), complete: true, meta, legacy, chunks };
  } catch {
    return { stored: undefined, complete: false, meta, legacy, chunks };
  }
}

const isSyncMeta = (v: unknown): v is SyncMeta => {
  const c = v as Partial<SyncMeta> | undefined;
  return Boolean(
    c?.chunked === true &&
    Number.isInteger(c.chunkCount) &&
    c.chunkCount! >= 1 &&
    c.chunkCount! <= 512,
  );
};

function fnv1aHex(value: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) h = Math.imul(h ^ value.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function normalizeHeaderState(value: unknown): HeaderState {
  const cand = unwrapStored(value).state;
  if (!isRecord(cand) || !Array.isArray(cand.groups)) return DEFAULT_STATE;
  const profiles = cand.groups.filter(isRecord);
  if (!profiles.length) return DEFAULT_STATE;

  // Validation and keyed rows share one ID namespace across all profiles.
  const ids = new Set<string>();
  const uniqueId = (id: unknown, fallback: string) => {
    const base = toText(id, fallback);
    let candidate = base;
    let suffix = 2;
    while (ids.has(candidate)) candidate = `${base}-${suffix++}`;
    ids.add(candidate);
    return candidate;
  };
  const profileIds = profiles.map((g, i) => uniqueId(g.id, `profile-${i + 1}`));

  const normHdrs = (v: unknown, gi: number, scope: string) =>
    mapArr(v, (c, i) => ({
      id: uniqueId(c.id, `${scope}-header-${gi + 1}-${i + 1}`),
      enabled: c.enabled !== false,
      name: toText(c.name),
      value: toText(c.value),
      operation: (c.operation === 'append' || c.operation === 'remove'
        ? c.operation
        : 'set') as HeaderOperation,
      ...(c.allowEmptyValue === true ? { allowEmptyValue: true } : {}),
    }));

  const normCookies = (v: unknown, gi: number, target: string): CookieEntry[] =>
    mapArr(v, (c, i) => ({
      id: uniqueId(c.id, `${target}-cookie-${gi + 1}-${i + 1}`),
      enabled: c.enabled !== false,
      name: toText(c.name),
      value: toText(c.value),
      attributes: toText(c.attributes),
      operation: c.operation === 'set' ? 'set' : 'append',
    }));

  const groups = profiles.map((g, gi) => {
    return {
      id: profileIds[gi],
      name: toText(g.name, `Profile ${gi + 1}`),
      enabled: g.enabled !== false && isProfile(g),
      requestHeaders: normHdrs(
        Array.isArray(g.requestHeaders) ? g.requestHeaders : g.headers,
        gi,
        'request',
      ),
      responseHeaders: normHdrs(g.responseHeaders, gi, 'response'),
      filters: mapArr(g.filters, (f, i) => {
        const pattern = toText(f.pattern);
        const isRx = f.matchType === 'regex' || (!f.matchType && pattern.trim().startsWith('^'));
        return {
          id: uniqueId(f.id, `filter-${gi + 1}-${i + 1}`),
          enabled: f.enabled !== false,
          pattern,
          matchType: isRx ? ('regex' as const) : ('contains' as const),
        };
      }),
      domainFilters: mapArr(g.domainFilters, (f, i): DomainFilter => ({
        id: uniqueId(f.id, `domain-${gi + 1}-${i + 1}`),
        enabled: f.enabled !== false,
        domain: toText(f.domain),
        excluded: f.excluded === true,
        target: f.target === 'tab' ? 'tab' : 'request',
      })),
      browserFilters: Array.isArray(g.browserFilters)
        ? g.browserFilters.flatMap((f, i): BrowserScopeFilter[] =>
            isRecord(f) &&
            (f.type === 'tab' || f.type === 'tab-group' || f.type === 'window') &&
            isPos(f.scopeId)
              ? [
                  {
                    id: uniqueId(f.id, `scope-${gi + 1}-${i + 1}`),
                    enabled: f.enabled !== false,
                    type: f.type,
                    scopeId: Number(f.scopeId),
                    label: toText(f.label, f.type),
                  },
                ]
              : [],
          )
        : [],
      requestMethods: Array.isArray(g.requestMethods)
        ? [...new Set(g.requestMethods.filter((m): m is RequestMethod => methods.has(m)))]
        : [],
      requestCookies: normCookies(g.requestCookies, gi, 'request'),
      responseCookies: normCookies(g.responseCookies, gi, 'response'),
      cspDirectives: mapArr(g.cspDirectives, (d, i): CspDirective => ({
        id: uniqueId(d.id, `csp-${gi + 1}-${i + 1}`),
        enabled: d.enabled !== false,
        name: toText(d.name),
        value: toText(d.value),
      })),
      redirects: mapArr(g.redirects, (r, i): UrlRedirect => ({
        id: uniqueId(r.id, `redirect-${gi + 1}-${i + 1}`),
        enabled: r.enabled !== false,
        targetUrl: toText(r.targetUrl),
        ...(typeof r.sourcePattern === 'string' ? { sourcePattern: r.sourcePattern } : {}),
        ...(r.sourceType === 'regex' || r.sourceType === 'contains'
          ? { sourceType: r.sourceType }
          : {}),
      })),
      resourceTypes: normalizeResourceTypes(g.resourceTypes),
      ...(isPos(g.autoOffAt) ? { autoOffAt: Number(g.autoOffAt) } : {}),
    };
  });

  return {
    activeGroupId: groups.find((g) => g.id === cand.activeGroupId)?.id || groups[0].id,
    groups,
    syncEnabled: cand.syncEnabled === true,
  };
}

function unwrapStored(value: unknown): { state: unknown; sourceId?: string } {
  const c = value as Partial<StoredState> | undefined;
  return (c?.version === 1 || c?.version === STORAGE_VERSION) && 'state' in c
    ? { state: c.state, sourceId: c.sourceId }
    : { state: value };
}

function normalizeSaveResult(value: unknown): SaveResult {
  const r = value as SaveResult | undefined;
  const err =
    typeof r?.error === 'string' && r.error.trim()
      ? r.error
      : r
        ? 'The extension background worker could not apply the saved rules.'
        : 'The extension background worker did not return a save result.';
  return {
    ok: Boolean(r?.ok),
    ruleCount: Number(r?.ruleCount || 0),
    error: r?.ok ? undefined : err,
  };
}

export const stringifyPortableState = (
  state: HeaderState,
  exportedAt = new Date().toISOString(),
): string =>
  JSON.stringify(
    {
      schema: PORTABLE_SCHEMA,
      version: STORAGE_VERSION,
      exportedAt,
      state: normalizeHeaderState(state),
    },
    null,
    2,
  );

export function parsePortableState(
  text: string,
): { ok: true; state: HeaderState } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: 'Invalid JSON' };
  }
  const c = isRecord(parsed) ? parsed : undefined;
  if (c?.schema && c.schema !== PORTABLE_SCHEMA)
    return { ok: false, error: 'Unsupported backup schema' };
  if (
    c?.schema === PORTABLE_SCHEMA &&
    c.version !== undefined &&
    c.version !== 1 &&
    c.version !== STORAGE_VERSION
  )
    return { ok: false, error: 'Unsupported backup version' };
  const s = c?.schema === PORTABLE_SCHEMA ? c.state : parsed;
  return isStateLike(s)
    ? { ok: true, state: normalizeHeaderState(s) }
    : { ok: false, error: 'Backup does not contain profiles' };
}

export function mergePortableState(current: HeaderState, incoming: HeaderState): HeaderState {
  const used = new Set(current.groups.map((g) => g.id));
  const imported = normalizeHeaderState(incoming).groups.map((g) => {
    let id = g.id;
    while (used.has(id)) id = createId('profile');
    used.add(id);
    return { ...g, id };
  });
  return normalizeHeaderState({
    ...current,
    activeGroupId: imported.at(-1)?.id || current.activeGroupId,
    groups: [...current.groups, ...imported],
  });
}
