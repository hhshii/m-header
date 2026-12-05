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
const isPos = (v: unknown) => Number.isFinite(Number(v)) && Number(v) > 0;
const isStateLike = (v: unknown): v is HeaderState =>
  Boolean(
    v && Array.isArray((v as Partial<HeaderState>).groups) && (v as HeaderState).groups.length,
  );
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

const writeLocal = (key: string, value: unknown): Promise<void> =>
  hasChromeStorage()
    ? chrome.storage.local.set({ [key]: value })
    : Promise.resolve(window.localStorage.setItem(key, JSON.stringify(value)));

export async function loadHeaderState(): Promise<HeaderState> {
  if (!hasChromeStorage()) {
    const local = await readLocal(HEADER_STATE_STORAGE_KEY);
    return local !== undefined ? normalizeHeaderState(local) : DEFAULT_STATE;
  }
  const [local, synced] = await Promise.all([
    chrome.storage.local.get(HEADER_STATE_STORAGE_KEY),
    hasSyncGet() ? readSyncArea(chrome.storage.sync) : Promise.resolve(EMPTY_SYNC),
  ]);
  const syncedVal = synced.complete ? synced.stored : synced.legacy;
  if (syncedVal !== undefined) {
    const s = normalizeHeaderState(syncedVal);
    if (s.syncEnabled) return s;
  }
  return local[HEADER_STATE_STORAGE_KEY]
    ? normalizeHeaderState(local[HEADER_STATE_STORAGE_KEY])
    : DEFAULT_STATE;
}

export async function loadHeaderDraft(): Promise<HeaderDraft | undefined> {
  const draft = unwrapStored(await readLocal(HEADER_DRAFT_STORAGE_KEY));
  return isStateLike(draft.state)
    ? { state: draft.state, ...(draft.sourceId ? { sourceId: draft.sourceId } : {}) }
    : undefined;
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
  const [prevLocal, prevSynced] = await Promise.all([
    local.get
      ? local.get(HEADER_STATE_STORAGE_KEY).then((v) => v[HEADER_STATE_STORAGE_KEY])
      : undefined,
    hasSyncGet() ? readSyncArea(sync) : EMPTY_SYNC,
  ]);
  let writtenSync: string[] = [];

  try {
    if (norm.syncEnabled && sync) {
      writtenSync = await writeChunkedSync(sync, stored, prevSynced, opts.sourceId);
    } else if (sync?.remove) {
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
    if (sync) await restoreSync(sync, prevSynced, writtenSync);
    throw err;
  }
}

export async function saveHeaderState(
  state: HeaderState,
  opts: { sourceId?: string } = {},
): Promise<SaveResult> {
  const norm = normalizeHeaderState(state);
  if (!hasChromeStorage()) {
    await persistCommittedHeaderState(norm, opts);
    await discardMatchingHeaderDraft(state, opts.sourceId);
    return { ok: true, ruleCount: 0 };
  }
  const prev = await loadHeaderState().catch(() => DEFAULT_STATE);
  const res = normalizeSaveResult(
    await chrome.runtime.sendMessage({ type: 'M_HEADER_APPLY_STATE', state: norm }),
  );
  if (!res.ok) return res;
  try {
    await persistCommittedHeaderState(norm, opts);
  } catch (err) {
    await chrome.runtime
      .sendMessage({ type: 'M_HEADER_APPLY_STATE', state: prev })
      .catch(() => undefined);
    return {
      ok: false,
      ruleCount: 0,
      error: `Rules were rolled back because storage failed: ${toErrorMessage(err, 'Unknown storage error')}`,
    };
  }
  await discardMatchingHeaderDraft(state, opts.sourceId);
  return res;
}

export function subscribeHeaderState(
  listener: (state: HeaderState, meta: { sourceId?: string }) => void,
): () => void {
  if (!hasChromeStorage() || !chrome.storage.onChanged) return () => undefined;
  let active = true;
  const emit = (raw: unknown) => {
    const s = unwrapStored(raw);
    listener(normalizeHeaderState(s.state), { sourceId: s.sourceId });
  };
  const onChange = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'local') {
      if (HEADER_STATE_STORAGE_KEY in changes) emit(changes[HEADER_STATE_STORAGE_KEY].newValue);
      return;
    }
    if (area !== 'sync' || !hasActiveSyncStateChange(changes)) return;
    if (!hasChunkedSync(changes)) {
      const legacy = changes[HEADER_STATE_STORAGE_KEY]?.newValue;
      if (legacy !== undefined) emit(legacy);
      return;
    }
    void resolveSyncedStateFromChanges(changes).then(
      (res) => active && res && listener(res.state, { sourceId: res.sourceId }),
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
    return {
      stored: snap.stored,
      state: normalizeHeaderState(u.state),
      sourceId: u.sourceId ?? snap.meta?.sourceId,
    };
  }
  const legacy = changes[HEADER_STATE_STORAGE_KEY]?.newValue;
  if (legacy === undefined) return undefined;
  const u = unwrapStored(legacy);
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
    JSON.stringify(draft.state) !== JSON.stringify(state)
  )
    return;
  if (!hasChromeStorage()) window.localStorage.removeItem(HEADER_DRAFT_STORAGE_KEY);
  else if (chrome.storage.local.remove) await chrome.storage.local.remove(HEADER_DRAFT_STORAGE_KEY);
}

async function writeChunkedSync(
  sync: Pick<chrome.storage.StorageArea, 'remove' | 'set'>,
  stored: StoredState,
  prev: SyncSnap,
  sourceId?: string,
): Promise<string[]> {
  const serialized = JSON.stringify(stored);
  const chunks = splitSyncChunks(serialized);
  const meta: SyncMeta = {
    version: STORAGE_VERSION,
    chunked: true,
    chunkCount: chunks.length,
    checksum: fnv1aHex(serialized),
    ...(sourceId ? { sourceId } : {}),
  };
  const entries = chunks.map((c, i) => [getSyncChunkKey(i), c] as const);
  const payload = Object.fromEntries([[HEADER_STATE_SYNC_META_KEY, meta], ...entries]);
  await sync.set(payload);

  const stale = [
    ...(prev.legacy !== undefined ? [HEADER_STATE_STORAGE_KEY] : []),
    ...(prev.meta && prev.meta.chunkCount > chunks.length
      ? chunkKeys(prev.meta.chunkCount).slice(chunks.length)
      : []),
  ];
  if (stale.length && sync.remove) await sync.remove(stale);
  return Object.keys(payload);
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
  const cand = unwrapStored(value).state as Partial<HeaderState> | undefined;
  if (!cand?.groups?.length) return DEFAULT_STATE;
  const methods = new Set<string>(REQUEST_METHODS);

  const normHdrs = (v: unknown, gi: number, scope: string) =>
    mapArr(v, (c, i) => ({
      id: toText(c.id, `${scope}-header-${gi + 1}-${i + 1}`),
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
      id: toText(c.id, `${target}-cookie-${gi + 1}-${i + 1}`),
      enabled: c.enabled !== false,
      name: toText(c.name),
      value: toText(c.value),
      attributes: toText(c.attributes),
      operation: c.operation === 'set' ? 'set' : 'append',
    }));

  const groups = cand.groups.map((g, gi) => {
    const legacy = g as typeof g & { headers?: unknown[] };
    return {
      id: toText(g.id, `profile-${gi + 1}`),
      name: toText(g.name, `Profile ${gi + 1}`),
      enabled: g.enabled !== false,
      requestHeaders: normHdrs(
        Array.isArray(g.requestHeaders) ? g.requestHeaders : legacy.headers,
        gi,
        'request',
      ),
      responseHeaders: normHdrs(g.responseHeaders, gi, 'response'),
      filters: mapArr(g.filters, (f, i) => {
        const pattern = toText(f.pattern);
        const isRx = f.matchType === 'regex' || (!f.matchType && pattern.trim().startsWith('^'));
        return {
          id: toText(f.id, `filter-${gi + 1}-${i + 1}`),
          enabled: f.enabled !== false,
          pattern,
          matchType: isRx ? ('regex' as const) : ('contains' as const),
        };
      }),
      domainFilters: mapArr(g.domainFilters, (f, i): DomainFilter => ({
        id: toText(f.id, `domain-${gi + 1}-${i + 1}`),
        enabled: f.enabled !== false,
        domain: toText(f.domain),
        excluded: f.excluded === true,
        target: f.target === 'tab' ? 'tab' : 'request',
      })),
      browserFilters: Array.isArray(g.browserFilters)
        ? g.browserFilters.flatMap((f, i): BrowserScopeFilter[] =>
            (f.type === 'tab' || f.type === 'tab-group' || f.type === 'window') && isPos(f.scopeId)
              ? [
                  {
                    id: toText(f.id, `scope-${gi + 1}-${i + 1}`),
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
        id: toText(d.id, `csp-${gi + 1}-${i + 1}`),
        enabled: d.enabled !== false,
        name: toText(d.name),
        value: toText(d.value),
      })),
      redirects: mapArr(g.redirects, (r, i): UrlRedirect => ({
        id: toText(r.id, `redirect-${gi + 1}-${i + 1}`),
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
  const c = parsed as { schema?: string; state?: unknown } | undefined;
  if (c?.schema && c.schema !== PORTABLE_SCHEMA)
    return { ok: false, error: 'Unsupported backup schema' };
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
