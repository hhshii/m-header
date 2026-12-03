import { DEFAULT_STATE } from './sample-state';
import { REQUEST_METHODS } from './request-methods';
import { normalizeResourceTypes } from './resource-types';
import type {
  BrowserScopeFilter,
  CookieEntry,
  CspDirective,
  DomainFilter,
  HeaderOperation,
  HeaderState,
  RequestMethod,
  SaveResult,
  UrlRedirect,
} from './types';

export const HEADER_STATE_STORAGE_KEY = 'mHeaderState';
export const HEADER_STATE_SYNC_META_KEY = 'mHeaderState_meta';
export const HEADER_STATE_SYNC_CHUNK_PREFIX = 'mHeaderState_chunk_';
export const HEADER_DRAFT_STORAGE_KEY = 'mHeaderDraft';
export const SYNC_CHUNK_MAX_BYTES = 6_000;
const STORAGE_VERSION = 2;
const utf8Encoder = new TextEncoder();

type StoredHeaderState = {
  version: 1 | typeof STORAGE_VERSION;
  sourceId?: string;
  state: HeaderState;
};

type SyncStateMeta = {
  version: typeof STORAGE_VERSION;
  chunked: true;
  chunkCount: number;
  checksum?: string;
  sourceId?: string;
};

type SyncStorageSnapshot = {
  stored: unknown;
  complete: boolean;
  meta?: SyncStateMeta;
  legacy?: unknown;
  chunks: Record<string, string>;
};

type SaveHeaderStateOptions = {
  sourceId?: string;
};

type HeaderStateChangeMetadata = {
  sourceId?: string;
};

export type HeaderDraft = {
  sourceId?: string;
  state: HeaderState;
};

export async function loadHeaderState(): Promise<HeaderState> {
  if (!hasChromeStorage()) {
    return loadFromLocalStorage();
  }

  const [local, synced] = await Promise.all([
    chrome.storage.local.get(HEADER_STATE_STORAGE_KEY),
    hasSyncGet()
      ? readSyncStateFromArea(chrome.storage.sync)
      : Promise.resolve<SyncStorageSnapshot>({ stored: undefined, complete: false, chunks: {} }),
  ]);
  const syncedCandidate = synced.complete ? synced.stored : synced.legacy;
  if (syncedCandidate !== undefined) {
    const syncState = normalizeHeaderState(syncedCandidate);
    if (syncState.syncEnabled) return syncState;
  }
  if (local[HEADER_STATE_STORAGE_KEY]) {
    return normalizeHeaderState(local[HEADER_STATE_STORAGE_KEY]);
  }
  return DEFAULT_STATE;
}

export async function loadHeaderDraft(): Promise<HeaderDraft | undefined> {
  let value: unknown;

  if (!hasChromeStorage()) {
    const raw = window.localStorage.getItem(HEADER_DRAFT_STORAGE_KEY);
    if (!raw) return undefined;
    try {
      value = JSON.parse(raw);
    } catch {
      return undefined;
    }
  } else {
    if (!chrome.storage.local.get) return undefined;
    value = (await chrome.storage.local.get(HEADER_DRAFT_STORAGE_KEY))[HEADER_DRAFT_STORAGE_KEY];
  }

  const draft = unwrapStoredHeaderState(value);
  return isDraftState(draft.state)
    ? { state: draft.state, ...(draft.sourceId ? { sourceId: draft.sourceId } : {}) }
    : undefined;
}

export async function persistHeaderDraft(
  state: HeaderState,
  options: SaveHeaderStateOptions = {},
): Promise<void> {
  const stored = createStoredHeaderState(state, options.sourceId);

  if (!hasChromeStorage()) {
    window.localStorage.setItem(HEADER_DRAFT_STORAGE_KEY, JSON.stringify(stored));
    return;
  }

  await chrome.storage.local.set({ [HEADER_DRAFT_STORAGE_KEY]: stored });
}

export async function persistCommittedHeaderState(
  state: HeaderState,
  options: SaveHeaderStateOptions = {},
): Promise<void> {
  const normalized = normalizeHeaderState(state);
  const stored = createStoredHeaderState(normalized, options.sourceId);

  if (!hasChromeStorage()) {
    window.localStorage.setItem(HEADER_STATE_STORAGE_KEY, JSON.stringify(stored));
    return;
  }

  const [previousStored, previousSynced] = await Promise.all([
    chrome.storage.local.get
      ? chrome.storage.local
          .get(HEADER_STATE_STORAGE_KEY)
          .then((value) => value[HEADER_STATE_STORAGE_KEY])
      : Promise.resolve(undefined),
    hasSyncGet()
      ? readSyncStateFromArea(chrome.storage.sync)
      : Promise.resolve<SyncStorageSnapshot>({ stored: undefined, complete: false, chunks: {} }),
  ]);

  let writtenSyncKeys: string[] = [];

  try {
    if (normalized.syncEnabled && chrome.storage.sync) {
      writtenSyncKeys = await writeChunkedSyncState(
        chrome.storage.sync,
        stored,
        previousSynced,
        options.sourceId,
      );
    } else if (chrome.storage.sync?.remove) {
      const chunkKeys = previousSynced.meta
        ? [HEADER_STATE_SYNC_META_KEY, ...getSyncChunkKeys(previousSynced.meta.chunkCount)]
        : [];
      if (chunkKeys.length > 0) {
        await chrome.storage.sync.remove([HEADER_STATE_STORAGE_KEY, ...chunkKeys]);
      } else {
        await chrome.storage.sync.remove(HEADER_STATE_STORAGE_KEY);
      }
    }
    await chrome.storage.local.set({ [HEADER_STATE_STORAGE_KEY]: stored });
  } catch (error) {
    await restoreStorageValue(chrome.storage.local, previousStored);
    if (chrome.storage.sync) {
      await restoreSyncStorageSnapshot(chrome.storage.sync, previousSynced, writtenSyncKeys);
    }
    throw error;
  }
}

export async function saveHeaderState(
  state: HeaderState,
  options: SaveHeaderStateOptions = {},
): Promise<SaveResult> {
  const normalized = normalizeHeaderState(state);

  if (!hasChromeStorage()) {
    await persistCommittedHeaderState(normalized, options);
    await discardMatchingHeaderDraft(state, options.sourceId);
    return { ok: true, ruleCount: 0 };
  }

  const previousState = await loadHeaderState().catch(() => DEFAULT_STATE);
  const response = normalizeSaveResult(
    await chrome.runtime.sendMessage({ type: 'M_HEADER_APPLY_STATE', state: normalized }),
  );
  if (!response.ok) return response;

  try {
    await persistCommittedHeaderState(normalized, options);
  } catch (error) {
    await chrome.runtime
      .sendMessage({
        type: 'M_HEADER_APPLY_STATE',
        state: previousState,
      })
      .catch(() => undefined);
    return {
      ok: false,
      ruleCount: 0,
      error: `Rules were rolled back because storage failed: ${toErrorMessage(error)}`,
    };
  }
  await discardMatchingHeaderDraft(state, options.sourceId);
  return response;
}

export function subscribeHeaderState(
  listener: (state: HeaderState, metadata: HeaderStateChangeMetadata) => void,
): () => void {
  if (!hasChromeStorage() || !chrome.storage.onChanged) return () => undefined;
  let active = true;

  function handleStorageChange(
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ) {
    if (areaName === 'local') {
      if (!(HEADER_STATE_STORAGE_KEY in changes)) return;
      const stored = unwrapStoredHeaderState(changes[HEADER_STATE_STORAGE_KEY].newValue);
      listener(normalizeHeaderState(stored.state), { sourceId: stored.sourceId });
      return;
    }

    if (areaName !== 'sync') return;
    if (!hasActiveSyncStateChange(changes)) return;

    if (!hasChunkedSyncChange(changes)) {
      const legacy = changes[HEADER_STATE_STORAGE_KEY]?.newValue;
      if (legacy === undefined) return;
      const stored = unwrapStoredHeaderState(legacy);
      listener(normalizeHeaderState(stored.state), { sourceId: stored.sourceId });
      return;
    }

    void resolveSyncedStateFromChanges(changes).then((resolved) => {
      if (!active || !resolved) return;
      listener(resolved.state, { sourceId: resolved.sourceId });
    });
  }

  chrome.storage.onChanged.addListener(handleStorageChange);
  return () => {
    active = false;
    chrome.storage.onChanged.removeListener(handleStorageChange);
  };
}

export function isSyncStateChangeKey(key: string): boolean {
  return (
    key === HEADER_STATE_STORAGE_KEY ||
    key === HEADER_STATE_SYNC_META_KEY ||
    key.startsWith(HEADER_STATE_SYNC_CHUNK_PREFIX)
  );
}

export function hasActiveSyncStateChange(
  changes: Record<string, chrome.storage.StorageChange>,
): boolean {
  return Object.entries(changes).some(
    ([key, change]) => isSyncStateChangeKey(key) && change.newValue !== undefined,
  );
}

export async function resolveSyncedStateFromChanges(
  changes: Record<string, chrome.storage.StorageChange>,
): Promise<{ stored: unknown; state: HeaderState; sourceId?: string } | undefined> {
  if (!hasActiveSyncStateChange(changes)) return undefined;

  if (hasChunkedSyncChange(changes)) {
    const snapshot = hasSyncGet()
      ? await readSyncStateFromArea(chrome.storage.sync)
      : readSyncStateFromChanges(changes);
    if (!snapshot.complete || snapshot.stored === undefined) return undefined;
    const unwrapped = unwrapStoredHeaderState(snapshot.stored);
    return {
      stored: snapshot.stored,
      state: normalizeHeaderState(unwrapped.state),
      sourceId: unwrapped.sourceId ?? snapshot.meta?.sourceId,
    };
  }

  const legacy = changes[HEADER_STATE_STORAGE_KEY]?.newValue;
  if (legacy === undefined) return undefined;
  const unwrapped = unwrapStoredHeaderState(legacy);
  return {
    stored: legacy,
    state: normalizeHeaderState(unwrapped.state),
    sourceId: unwrapped.sourceId,
  };
}

export function getSyncChunkKey(index: number): string {
  return `${HEADER_STATE_SYNC_CHUNK_PREFIX}${index}`;
}

export function splitSyncChunks(serialized: string, maxItemBytes = SYNC_CHUNK_MAX_BYTES): string[] {
  const chunks: string[] = [];
  let current = '';
  let currentBytes = 0;

  for (const char of serialized) {
    const charBytes = jsonStringCharBytes(char);
    const overhead = utf8ByteLength(getSyncChunkKey(chunks.length)) + 2;
    if (current.length > 0 && overhead + currentBytes + charBytes > maxItemBytes) {
      chunks.push(current);
      current = char;
      currentBytes = charBytes;
    } else {
      current += char;
      currentBytes += charBytes;
    }
  }

  if (current.length > 0 || chunks.length === 0) {
    chunks.push(current);
  }

  return chunks;
}

export async function ensureHeaderState(): Promise<HeaderState> {
  const state = await loadHeaderState();
  await saveHeaderState(state);
  return state;
}

export async function discardHeaderDraft(sourceId?: string): Promise<void> {
  const draft = await loadHeaderDraft();
  if (!draft || (sourceId && draft.sourceId !== sourceId)) return;
  await removeHeaderDraft();
}

function hasChromeStorage(): boolean {
  return typeof chrome !== 'undefined' && Boolean(chrome.storage?.local);
}

function hasSyncGet(): boolean {
  return typeof chrome !== 'undefined' && typeof chrome.storage?.sync?.get === 'function';
}

function loadFromLocalStorage(): HeaderState {
  const raw = window.localStorage.getItem(HEADER_STATE_STORAGE_KEY);
  if (!raw) return DEFAULT_STATE;

  try {
    return normalizeHeaderState(JSON.parse(raw));
  } catch {
    return DEFAULT_STATE;
  }
}

export async function discardMatchingHeaderDraft(
  state: HeaderState,
  sourceId?: string,
): Promise<void> {
  const draft = await loadHeaderDraft();
  if (!draft) return;
  if (sourceId && draft.sourceId !== sourceId) return;
  if (JSON.stringify(draft.state) !== JSON.stringify(state)) return;
  await removeHeaderDraft();
}

async function removeHeaderDraft(): Promise<void> {
  if (!hasChromeStorage()) {
    window.localStorage.removeItem(HEADER_DRAFT_STORAGE_KEY);
    return;
  }
  if (chrome.storage.local.remove) {
    await chrome.storage.local.remove(HEADER_DRAFT_STORAGE_KEY);
  }
}

async function restoreStorageValue(
  area: Pick<chrome.storage.StorageArea, 'remove' | 'set'>,
  value: unknown,
): Promise<void> {
  if (value !== undefined) {
    await area.set({ [HEADER_STATE_STORAGE_KEY]: value }).catch(() => undefined);
  } else if (area.remove) {
    await area.remove(HEADER_STATE_STORAGE_KEY).catch(() => undefined);
  }
}

async function writeChunkedSyncState(
  syncArea: Pick<chrome.storage.StorageArea, 'remove' | 'set'>,
  stored: StoredHeaderState,
  previousSynced: SyncStorageSnapshot,
  sourceId?: string,
): Promise<string[]> {
  const serialized = JSON.stringify(stored);
  const chunks = splitSyncChunks(serialized);
  const meta: SyncStateMeta = {
    version: STORAGE_VERSION,
    chunked: true,
    chunkCount: chunks.length,
    checksum: fnv1aHex(serialized),
    ...(sourceId ? { sourceId } : {}),
  };
  const payload: Record<string, unknown> = {
    [HEADER_STATE_SYNC_META_KEY]: meta,
  };
  const writtenKeys = [HEADER_STATE_SYNC_META_KEY];

  chunks.forEach((chunk, index) => {
    const key = getSyncChunkKey(index);
    payload[key] = chunk;
    writtenKeys.push(key);
  });

  await syncArea.set(payload);

  const staleKeys: string[] = [];
  if (previousSynced.legacy !== undefined) {
    staleKeys.push(HEADER_STATE_STORAGE_KEY);
  }
  if (previousSynced.meta && previousSynced.meta.chunkCount > chunks.length) {
    for (let index = chunks.length; index < previousSynced.meta.chunkCount; index += 1) {
      staleKeys.push(getSyncChunkKey(index));
    }
  }
  if (staleKeys.length > 0 && syncArea.remove) {
    await syncArea.remove(staleKeys);
  }

  return writtenKeys;
}

async function restoreSyncStorageSnapshot(
  syncArea: Pick<chrome.storage.StorageArea, 'remove' | 'set'>,
  previous: SyncStorageSnapshot,
  writtenKeys: string[],
): Promise<void> {
  const previousPayload: Record<string, unknown> = {};
  if (previous.meta) {
    previousPayload[HEADER_STATE_SYNC_META_KEY] = previous.meta;
    Object.assign(previousPayload, previous.chunks);
  }
  if (previous.legacy !== undefined) {
    previousPayload[HEADER_STATE_STORAGE_KEY] = previous.legacy;
  }

  const keysToRemove = writtenKeys.filter((key) => !(key in previousPayload));
  if (keysToRemove.length > 0 && syncArea.remove) {
    await syncArea.remove(keysToRemove).catch(() => undefined);
  }
  if (Object.keys(previousPayload).length > 0) {
    await syncArea.set(previousPayload).catch(() => undefined);
  }
}

async function readSyncStateFromArea(
  syncArea: Pick<chrome.storage.StorageArea, 'get'>,
): Promise<SyncStorageSnapshot> {
  const header = await syncArea.get([HEADER_STATE_STORAGE_KEY, HEADER_STATE_SYNC_META_KEY]);
  const rawMeta = header[HEADER_STATE_SYNC_META_KEY];
  const legacy = header[HEADER_STATE_STORAGE_KEY];

  if (isSyncStateMeta(rawMeta)) {
    const chunkKeys = getSyncChunkKeys(rawMeta.chunkCount);
    const chunkRecord = chunkKeys.length ? await syncArea.get(chunkKeys) : {};
    return assembleChunkedSyncSnapshot(rawMeta, chunkRecord, legacy);
  }

  return {
    stored: legacy,
    complete: legacy !== undefined,
    legacy,
    chunks: {},
  };
}

function readSyncStateFromChanges(
  changes: Record<string, chrome.storage.StorageChange>,
): SyncStorageSnapshot {
  const rawMeta = changes[HEADER_STATE_SYNC_META_KEY]?.newValue;
  const legacy = changes[HEADER_STATE_STORAGE_KEY]?.newValue;
  if (!isSyncStateMeta(rawMeta)) {
    return { stored: undefined, complete: false, legacy, chunks: {} };
  }

  const chunkRecord: Record<string, unknown> = {};
  for (const key of getSyncChunkKeys(rawMeta.chunkCount)) {
    chunkRecord[key] = changes[key]?.newValue;
  }
  return assembleChunkedSyncSnapshot(rawMeta, chunkRecord, legacy);
}

function assembleChunkedSyncSnapshot(
  meta: SyncStateMeta,
  chunkRecord: Record<string, unknown>,
  legacy: unknown,
): SyncStorageSnapshot {
  const chunkKeys = getSyncChunkKeys(meta.chunkCount);
  const parts: string[] = [];
  const chunks: Record<string, string> = {};

  for (const key of chunkKeys) {
    const part = chunkRecord[key];
    if (typeof part !== 'string') {
      return { stored: undefined, complete: false, meta, legacy, chunks };
    }
    parts.push(part);
    chunks[key] = part;
  }

  const serialized = parts.join('');
  if (meta.checksum && fnv1aHex(serialized) !== meta.checksum) {
    return { stored: undefined, complete: false, meta, legacy, chunks };
  }

  try {
    return {
      stored: JSON.parse(serialized),
      complete: true,
      meta,
      legacy,
      chunks,
    };
  } catch {
    return { stored: undefined, complete: false, meta, legacy, chunks };
  }
}

function hasChunkedSyncChange(changes: Record<string, chrome.storage.StorageChange>): boolean {
  return Object.entries(changes).some(
    ([key, change]) =>
      change.newValue !== undefined &&
      (key === HEADER_STATE_SYNC_META_KEY || key.startsWith(HEADER_STATE_SYNC_CHUNK_PREFIX)),
  );
}

function isSyncStateMeta(value: unknown): value is SyncStateMeta {
  const candidate = value as Partial<SyncStateMeta> | undefined;
  return Boolean(
    candidate &&
    candidate.chunked === true &&
    typeof candidate.chunkCount === 'number' &&
    Number.isInteger(candidate.chunkCount) &&
    candidate.chunkCount >= 1 &&
    candidate.chunkCount <= 512,
  );
}

function getSyncChunkKeys(chunkCount: number): string[] {
  return Array.from({ length: chunkCount }, (_, index) => getSyncChunkKey(index));
}

function utf8ByteLength(value: string): number {
  return utf8Encoder.encode(value).byteLength;
}

function jsonStringCharBytes(char: string): number {
  const code = char.charCodeAt(0);
  if (char.length === 1 && code >= 0x20 && code < 0x80 && code !== 0x22 && code !== 0x5c) {
    return 1;
  }
  return utf8ByteLength(JSON.stringify(char)) - 2;
}

function fnv1aHex(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function isDraftState(value: unknown): value is HeaderState {
  const candidate = value as Partial<HeaderState> | undefined;
  return Boolean(candidate && Array.isArray(candidate.groups) && candidate.groups.length > 0);
}

export function normalizeHeaderState(value: unknown): HeaderState {
  const candidate = unwrapStoredHeaderState(value).state as Partial<HeaderState> | undefined;
  if (!candidate?.groups?.length) return DEFAULT_STATE;

  const groups = candidate.groups.map((group, index) => {
    const legacyGroup = group as typeof group & {
      headers?: unknown[];
    };
    const requestSource = Array.isArray(group.requestHeaders)
      ? group.requestHeaders
      : legacyGroup.headers;

    return {
      id: String(group.id || `profile-${index + 1}`),
      name: String(group.name || `Profile ${index + 1}`),
      enabled: group.enabled !== false,
      requestHeaders: normalizeHeaders(requestSource, index, 'request'),
      responseHeaders: normalizeHeaders(group.responseHeaders, index, 'response'),
      filters: Array.isArray(group.filters)
        ? group.filters.map((filter, filterIndex) => ({
            id: String(filter.id || `filter-${index + 1}-${filterIndex + 1}`),
            enabled: filter.enabled !== false,
            pattern: String(filter.pattern || ''),
            matchType:
              filter.matchType === 'regex' ||
              (!filter.matchType &&
                String(filter.pattern || '')
                  .trim()
                  .startsWith('^'))
                ? ('regex' as const)
                : ('contains' as const),
          }))
        : [],
      domainFilters: normalizeDomainFilters(group.domainFilters, index),
      browserFilters: normalizeBrowserFilters(group.browserFilters, index),
      requestMethods: normalizeRequestMethods(group.requestMethods),
      requestCookies: normalizeCookies(group.requestCookies, index, 'request'),
      responseCookies: normalizeCookies(group.responseCookies, index, 'response'),
      cspDirectives: normalizeCspDirectives(group.cspDirectives, index),
      redirects: normalizeRedirects(group.redirects, index),
      resourceTypes: normalizeResourceTypes(group.resourceTypes),
      ...(isPositiveNumber(group.autoOffAt) ? { autoOffAt: Number(group.autoOffAt) } : {}),
    };
  });

  return {
    activeGroupId: groups.find((group) => group.id === candidate.activeGroupId)?.id || groups[0].id,
    groups,
    syncEnabled: candidate.syncEnabled === true,
  };
}

function createStoredHeaderState(state: HeaderState, sourceId?: string): StoredHeaderState {
  return {
    version: STORAGE_VERSION,
    ...(sourceId ? { sourceId } : {}),
    state,
  };
}

function unwrapStoredHeaderState(value: unknown): { state: unknown; sourceId?: string } {
  const candidate = value as Partial<StoredHeaderState> | undefined;
  if (
    (candidate?.version === 1 || candidate?.version === STORAGE_VERSION) &&
    'state' in candidate
  ) {
    return { state: candidate.state, sourceId: candidate.sourceId };
  }

  return { state: value };
}

function normalizeHeaders(value: unknown, groupIndex: number, scope: 'request' | 'response') {
  if (!Array.isArray(value)) return [];

  return value.map((header, headerIndex) => {
    const candidate = header as {
      id?: unknown;
      enabled?: unknown;
      name?: unknown;
      value?: unknown;
      operation?: unknown;
      allowEmptyValue?: unknown;
    };
    const operation: HeaderOperation =
      candidate.operation === 'append' || candidate.operation === 'remove'
        ? candidate.operation
        : 'set';

    return {
      id: toText(candidate.id, `${scope}-header-${groupIndex + 1}-${headerIndex + 1}`),
      enabled: candidate.enabled !== false,
      name: toText(candidate.name),
      value: toText(candidate.value),
      operation,
      ...(candidate.allowEmptyValue === true ? { allowEmptyValue: true } : {}),
    };
  });
}

function normalizeDomainFilters(value: unknown, groupIndex: number): DomainFilter[] {
  if (!Array.isArray(value)) return [];

  return value.map((filter, filterIndex) => {
    const candidate = filter as Partial<DomainFilter>;
    const target = candidate.target === 'tab' ? 'tab' : 'request';
    return {
      id: String(candidate.id || `domain-${groupIndex + 1}-${filterIndex + 1}`),
      enabled: candidate.enabled !== false,
      domain: String(candidate.domain || ''),
      excluded: candidate.excluded === true,
      target,
    } satisfies DomainFilter;
  });
}

function normalizeBrowserFilters(value: unknown, groupIndex: number): BrowserScopeFilter[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((filter, filterIndex) => {
    const candidate = filter as Partial<BrowserScopeFilter>;
    if (candidate.type !== 'tab' && candidate.type !== 'tab-group' && candidate.type !== 'window') {
      return [];
    }
    if (!isPositiveNumber(candidate.scopeId)) return [];

    return [
      {
        id: String(candidate.id || `scope-${groupIndex + 1}-${filterIndex + 1}`),
        enabled: candidate.enabled !== false,
        type: candidate.type,
        scopeId: Number(candidate.scopeId),
        label: String(candidate.label || candidate.type),
      },
    ];
  });
}

function normalizeRequestMethods(value: unknown): RequestMethod[] {
  if (!Array.isArray(value)) return [];
  const allowed = new Set<string>(REQUEST_METHODS);
  return [...new Set(value.filter((method): method is RequestMethod => allowed.has(method)))];
}

function normalizeCookies(
  value: unknown,
  groupIndex: number,
  target: 'request' | 'response',
): CookieEntry[] {
  if (!Array.isArray(value)) return [];

  return value.map((cookie, cookieIndex) => {
    const candidate = cookie as Partial<CookieEntry>;
    return {
      id: String(candidate.id || `${target}-cookie-${groupIndex + 1}-${cookieIndex + 1}`),
      enabled: candidate.enabled !== false,
      name: String(candidate.name || ''),
      value: String(candidate.value || ''),
      attributes: String(candidate.attributes || ''),
      operation: candidate.operation === 'set' ? 'set' : 'append',
    };
  });
}

function normalizeCspDirectives(value: unknown, groupIndex: number): CspDirective[] {
  if (!Array.isArray(value)) return [];

  return value.map((directive, directiveIndex) => {
    const candidate = directive as Partial<CspDirective>;
    return {
      id: String(candidate.id || `csp-${groupIndex + 1}-${directiveIndex + 1}`),
      enabled: candidate.enabled !== false,
      name: String(candidate.name || ''),
      value: String(candidate.value || ''),
    };
  });
}

function normalizeRedirects(value: unknown, groupIndex: number): UrlRedirect[] {
  if (!Array.isArray(value)) return [];

  return value.map((redirect, redirectIndex) => {
    const candidate = redirect as Partial<UrlRedirect>;
    const sourcePattern =
      typeof candidate.sourcePattern === 'string' ? candidate.sourcePattern : undefined;
    return {
      id: String(candidate.id || `redirect-${groupIndex + 1}-${redirectIndex + 1}`),
      enabled: candidate.enabled !== false,
      targetUrl: String(candidate.targetUrl || ''),
      ...(sourcePattern !== undefined ? { sourcePattern } : {}),
      ...(candidate.sourceType === 'regex' || candidate.sourceType === 'contains'
        ? { sourceType: candidate.sourceType }
        : {}),
    };
  });
}

function isPositiveNumber(value: unknown): boolean {
  return Number.isFinite(Number(value)) && Number(value) > 0;
}

function normalizeSaveResult(value: unknown): SaveResult {
  const result = value as SaveResult | undefined;
  const error =
    typeof result?.error === 'string' && result.error.trim()
      ? result.error
      : result
        ? 'The extension background worker could not apply the saved rules.'
        : 'The extension background worker did not return a save result.';

  return {
    ok: Boolean(result?.ok),
    ruleCount: Number(result?.ruleCount || 0),
    error: result?.ok ? undefined : error,
  };
}

function toText(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value || fallback;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return fallback;
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  if (typeof error === 'string' && error.trim()) return error;
  if (typeof error === 'number' || typeof error === 'boolean') return String(error);
  return 'Unknown storage error';
}
