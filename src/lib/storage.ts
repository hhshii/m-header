import * as model from './types';
import type { HeaderGroup, HeaderState, RequestMethod, SaveResult } from './types';
import { hasChromeStorage, sameValue, toErrorMessage } from './utils';

export const HEADER_STATE_STORAGE_KEY = 'mHeaderState';
export const HEADER_DRAFT_STORAGE_KEY = 'mHeaderDraft';
export const HEADER_STATE_SYNC_META_KEY = 'mHeaderState_meta';
export const SYNC_CHUNK_MAX_BYTES = 6000;
const chunkPrefix = 'mHeaderState_chunk_';
export const getSyncChunkKey = (i: number) => chunkPrefix + i;
const schema = 'm-header.local-state';
const localKey = HEADER_STATE_STORAGE_KEY;
const draftKey = HEADER_DRAFT_STORAGE_KEY;
const metaKey = HEADER_STATE_SYNC_META_KEY;
type Data = Record<string, unknown>;
type Origin = { sourceId?: string };
type Changes = Record<string, chrome.storage.StorageChange>;
export type HeaderDraft = Origin & { state: HeaderState };

const isObj = (v: unknown): v is Data => !!v && typeof v === 'object' && !Array.isArray(v);
const pos = (v: unknown) =>
  (typeof v === 'number' || typeof v === 'string') && Number.isFinite(+v) && +v > 0;
function str(v: unknown, fb = '') {
  if (typeof v === 'string') return v || fb;
  return typeof v === 'number' || typeof v === 'boolean' ? String(v) : fb;
}
const isMode = (v: unknown) => v === undefined || v === 'regex' || v === 'contains';
const isBool = (v: unknown) => v === undefined || typeof v === 'boolean';
const isMethod = (v: unknown): v is RequestMethod =>
  model.REQUEST_METHODS.includes(v as RequestMethod);
const fields = ['headers', ...model.RULE_LISTS];
const reqLists = new Set(['requestHeaders', 'responseHeaders', 'filters', 'redirects']);

export function unwrapStored(v: unknown): Origin & { state: unknown } {
  if (!isObj(v) || !('state' in v) || (v.version !== 1 && v.version !== 2)) return { state: v };
  return { state: v.state, sourceId: typeof v.sourceId === 'string' ? v.sourceId : undefined };
}

function makeRow(key: model.RuleList, r: Data, enabled: boolean): model.Row | undefined {
  if (key === 'filters') {
    if (!isMode(r.matchType)) return;
    const pattern = str(r.pattern);
    const matchType = r.matchType ?? (pattern.trimStart().startsWith('^') ? 'regex' : 'contains');
    return { id: '', enabled, pattern, matchType } as model.UrlFilter;
  }
  if (key === 'domainFilters') {
    const { target = 'request', excluded = false } = r;
    if (!isBool(excluded) || (target !== 'request' && target !== 'tab')) return;
    return { id: '', enabled, domain: str(r.domain), target, excluded } as model.DomainFilter;
  }
  if (key === 'browserFilters') {
    const { type, scopeId } = r;
    const n = Number(scopeId);
    if ((type !== 'window' && type !== 'tab' && type !== 'tab-group') || !pos(scopeId)) return;
    if (!Number.isInteger(n) || n > 0x7fffffff) return;
    return {
      id: '',
      enabled,
      type,
      scopeId: n,
      label: str(r.label, type),
    } as model.BrowserScopeFilter;
  }
  if (key === 'redirects') {
    const { sourcePattern: sp, sourceType: st } = r;
    if (!isMode(st) || (sp !== undefined && typeof sp !== 'string')) return;
    const out: Data = { id: '', enabled, targetUrl: str(r.targetUrl) };
    if (st) out.sourceType = st;
    if (sp !== undefined) out.sourcePattern = sp;
    return out as model.UrlRedirect;
  }
  const op = r.operation;
  const out: Data = { id: '', enabled, name: str(r.name), value: str(r.value) };
  if (key === 'requestHeaders' || key === 'responseHeaders') {
    out.operation = op === 'append' || op === 'remove' ? op : 'set';
    if (r.allowEmptyValue === true) out.allowEmptyValue = true;
  } else if (key !== 'cspDirectives') {
    out.operation = op === 'set' ? 'set' : 'append';
    out.attributes = str(r.attributes);
  }
  return out as model.Row;
}

// Reject malformed imports. Recover local data with unsafe profiles disabled and keep unfinished drafts.
function decode(
  raw: unknown,
  policy: 'local' | 'draft' | 'import' = 'import',
): HeaderState | undefined {
  if (!isObj(raw) || !Array.isArray(raw.groups)) return;
  const profiles = raw.groups.filter(isObj);
  if (!profiles.length || (policy !== 'local' && profiles.length !== raw.groups.length)) return;
  const ids = new Map<string, number>();
  function unique(val: unknown, fb: string) {
    const base = str(val, fb);
    let n = ids.get(base);
    if (n === undefined) {
      ids.set(base, 1);
      return base;
    }
    let id = `${base}-${++n}`;
    while (ids.has(id)) id = `${base}-${++n}`;
    ids.set(base, n);
    ids.set(id, 1);
    return id;
  }
  const groupIds = profiles.map((g, i) => unique(g.id, `profile-${i + 1}`));
  const groups: HeaderGroup[] = [];
  const draft = policy === 'draft';
  for (let i = 0; i < profiles.length; i++) {
    const src = profiles[i];
    const { enabled, resourceTypes: rt, autoOffAt, requestMethods: rm } = src;
    const selected = Array.isArray(rm) ? [...new Set(rm.filter(isMethod))] : [];
    let valid = isBool(enabled) && !!(src.id || src.name || fields.some((k) => k in src));
    if (rt !== undefined && !Array.isArray(rt)) valid = false;
    if (rm !== undefined && (!Array.isArray(rm) || (rm.length && !selected.length))) valid = false;
    const lists: Partial<Record<model.RuleList, model.Row[]>> = {};
    for (const key of model.RULE_LISTS) {
      const rows = src[key] === undefined && key === 'requestHeaders' ? src.headers : src[key];
      if (draft && rows === undefined && !reqLists.has(key)) continue;
      const items: model.Row[] = (lists[key] = []);
      if (rows === undefined) continue;
      if (!Array.isArray(rows)) {
        valid = false;
        continue;
      }
      const pre = `${model.rowPrefixes[key]}-${i + 1}-`;
      for (let j = 0; j < rows.length; j++) {
        const row = rows[j];
        const item = isObj(row) && isBool(row.enabled) && makeRow(key, row, row.enabled !== false);
        if (item) {
          item.id = unique(row.id, pre + (j + 1));
          items.push(item);
        } else valid = false;
      }
    }
    if (!valid && policy !== 'local') return;
    groups.push({
      ...lists,
      id: groupIds[i],
      enabled: valid && enabled !== false,
      name: draft && src.name === '' ? '' : str(src.name, `Profile ${i + 1}`),
      resourceTypes: model.normalizeResourceTypes(rt),
      ...((!draft || rm !== undefined) && { requestMethods: selected }),
      ...(pos(autoOffAt) && { autoOffAt: Number(autoOffAt) }),
    } as HeaderGroup);
  }
  const activeGroupId = groupIds.find((id) => id === raw.activeGroupId) ?? groupIds[0];
  if (draft && raw.syncEnabled === undefined) return { activeGroupId, groups };
  return { activeGroupId, groups, syncEnabled: raw.syncEnabled === true };
}

export const normalizeHeaderState = (raw: unknown) =>
  decode(unwrapStored(raw).state, 'local') ?? model.DEFAULT_STATE;
export const stringifyPortableState = (state: HeaderState, exportedAt = new Date().toISOString()) =>
  JSON.stringify({ schema, version: 2, exportedAt, state: normalizeHeaderState(state) }, null, 2);

export function parsePortableState(input: string) {
  const err = (error: string) => ({ ok: false as const, error });
  let raw: unknown;
  try {
    raw = JSON.parse(input);
  } catch {
    return err('Invalid JSON');
  }
  if (isObj(raw) && raw.schema) {
    if (raw.schema !== schema) return err('Unsupported backup schema');
    if (raw.version !== undefined && raw.version !== 1 && raw.version !== 2)
      return err('Unsupported backup version');
    raw = raw.state;
  }
  const state = decode(raw);
  return state ? { ok: true as const, state } : err('Backup does not contain profiles');
}

export function mergePortableState(cur: HeaderState, inc: HeaderState) {
  const next = normalizeHeaderState({ ...cur, groups: cur.groups.concat(inc.groups) });
  next.activeGroupId = next.groups.at(-1)!.id;
  return next;
}

const wrap = (state: HeaderState, sourceId?: string) => ({ version: 2, state, sourceId });
const syncArea = () => (hasChromeStorage() ? chrome.storage.sync : undefined);
async function readLocal(keys: string | string[]): Promise<Data> {
  if (hasChromeStorage()) return (await chrome.storage.local.get?.(keys)) ?? {};
  const out: Data = {};
  for (const k of Array.isArray(keys) ? keys : [keys]) {
    try {
      out[k] = JSON.parse(window.localStorage.getItem(k) ?? 'null');
    } catch {}
  }
  return out;
}
async function write(key: string, data: unknown) {
  if (hasChromeStorage()) return chrome.storage.local.set({ [key]: data });
  window.localStorage.setItem(key, JSON.stringify(data));
}
const getLocal = async (k: string) => unwrapStored((await readLocal(k))[k]);
export async function readLocalProfiles() {
  const { state } = await getLocal(localKey);
  return isObj(state) ? state : undefined;
}
export async function loadHeaderState(preferLocal = false) {
  const local = await readLocalProfiles();
  if (!local || (!preferLocal && local.syncEnabled !== false)) {
    const synced = await loadSyncedProfiles();
    if (synced) return synced.state;
  }
  return normalizeHeaderState(local);
}
function parseDraft({ state, sourceId }: Origin & { state: unknown }): HeaderDraft | undefined {
  const valid = decode(state, 'draft');
  return valid ? { state: valid, sourceId } : undefined;
}
export async function loadEditorStorage() {
  const raw = await readLocal([localKey, draftKey]);
  const local = unwrapStored(raw[localKey]).state;
  const state = isObj(local)
    ? normalizeHeaderState(local)
    : ((await loadSyncedProfiles())?.state ?? model.DEFAULT_STATE);
  return { state, draft: parseDraft(unwrapStored(raw[draftKey])) };
}
export const loadHeaderDraft = async () => parseDraft(await getLocal(draftKey));
export const persistHeaderDraft = (s: HeaderState, { sourceId }: Origin = {}) =>
  write(draftKey, wrap(s, sourceId));
export async function discardMatchingHeaderDraft(state: HeaderState, sourceId?: string) {
  const d = await getLocal(draftKey);
  if (!d.state || (sourceId && d.sourceId !== sourceId)) return;
  if (!sameValue(state, d.state) && !sameValue(decode(state, 'draft'), decode(d.state, 'draft')))
    return;
  if (hasChromeStorage()) await chrome.storage.local.remove?.(draftKey);
  else window.localStorage.removeItem(draftKey);
}

export const failure = (r: unknown): SaveResult => ({
  ok: false,
  ruleCount: 0,
  error: toErrorMessage(r),
});
export async function saveHeaderState(state: HeaderState, opts: Origin = {}): Promise<SaveResult> {
  if (!hasChromeStorage()) {
    await persistCommittedHeaderState(state, opts);
    await discardMatchingHeaderDraft(state, opts.sourceId);
    return { ok: true, ruleCount: 0 };
  }
  const msg = { type: 'M_HEADER_SAVE_STATE', state, sourceId: opts.sourceId };
  const res: SaveResult | undefined = await chrome.runtime.sendMessage(msg);
  if (!res) return failure('The extension background worker did not return a save result.');
  if (!res.ok)
    return failure(res.error || 'The background worker could not apply the saved rules.');
  return { ok: true, ruleCount: Number(res.ruleCount || 0), error: undefined };
}

export async function applyAndPersistHeaderState(
  raw: HeaderState,
  { sourceId }: Origin,
  apply: (state: HeaderState) => Promise<SaveResult>,
) {
  const state = decode(raw);
  if (!state) return failure('Invalid profile data.');
  const prevLocal = await readLocalProfiles();
  const result = await apply(state);
  if (!result.ok) return result;
  try {
    const wasSyncing = prevLocal
      ? prevLocal.syncEnabled === true
      : Boolean((await loadSyncedProfiles())?.state.syncEnabled);
    await persist(state, sourceId, wasSyncing);
  } catch (e) {
    const prev = prevLocal
      ? normalizeHeaderState(prevLocal)
      : ((await loadSyncedProfiles())?.state ?? model.DEFAULT_STATE);
    const rb = await apply(prev).catch(failure);
    const msg = toErrorMessage(e);
    if (rb.ok) return failure('Rules were rolled back because storage failed: ' + msg);
    return failure(`Storage failed: ${msg}. Could not restore rules: ${rb.error}`);
  }
  const clear = () => discardMatchingHeaderDraft(raw, sourceId);
  await clear()
    .catch(clear)
    .catch(() => undefined);
  return result;
}

export const persistCommittedHeaderState = async (s: HeaderState, o: Origin = {}) =>
  persist(normalizeHeaderState(s), o.sourceId, (await readLocalProfiles())?.syncEnabled === true);
async function persist(state: HeaderState, sourceId?: string, wasSyncing = false) {
  const stored = wrap(state, sourceId);
  const commit = () => write(localKey, stored);
  const sync = syncArea();
  if (!hasChromeStorage()) return commit();
  if (!sync?.get) {
    if (state.syncEnabled || wasSyncing) throw new Error('Browser sync is unavailable.');
    await sync?.remove?.(localKey);
    return commit();
  }
  if (!state.syncEnabled && !wasSyncing) return commit();
  const data = await sync.get(null);
  const prev: Data = {};
  const next: Data = state.syncEnabled ? syncPayload(stored) : {};
  const stale: string[] = [];
  for (const k in data) {
    if (!isSyncKey(k)) continue;
    prev[k] = data[k];
    if (!(k in next)) stale.push(k);
  }
  const diff: Data = {};
  const added: string[] = [];
  for (const k in next) {
    if (!(k in prev)) added.push(k);
    if (!sameValue(prev[k], next[k])) diff[k] = next[k];
  }
  if (Object.keys(diff).length) await sync.set(diff);
  try {
    if (stale.length) await sync.remove(stale);
    await commit();
  } catch (e) {
    if (added.length) await sync.remove(added);
    if (Object.keys(prev).length) await sync.set(prev);
    throw e;
  }
}

// Each item is billed for its ASCII key and its quoted, escaped UTF-8 value.
function byteSize(c: number, pair: boolean) {
  if (c >= 32 && c < 128) return c === 34 || c === 92 ? 2 : 1;
  if (c < 32) return c === 8 || c === 9 || c === 10 || c === 12 || c === 13 ? 2 : 6;
  return c < 2048 ? 2 : (c & 0xf800) !== 0xd800 ? 3 : pair ? 4 : 6;
}
export function splitSyncChunks(raw: string, limit = SYNC_CHUNK_MAX_BYTES) {
  const chunks: string[] = [];
  let start = 0;
  let left = limit - getSyncChunkKey(0).length - 2;
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i);
    const pair = c >= 0xd800 && c <= 0xdbff && (raw.charCodeAt(i + 1) & 0xfc00) === 0xdc00;
    const size = byteSize(c, pair);
    if (left < size) {
      if (i > start) chunks.push(raw.slice(start, i));
      start = i;
      left = limit - getSyncChunkKey(chunks.length).length - 2;
      if (left < size) throw new RangeError('Sync item is too small for one character.');
    }
    left -= size;
    if (pair) i++;
  }
  chunks.push(raw.slice(start));
  return chunks;
}

function checksum(raw: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < raw.length; i++) h = Math.imul(h ^ raw.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}
function syncPayload(stored: HeaderDraft) {
  const raw = JSON.stringify(stored);
  const chunks = splitSyncChunks(raw);
  const data: Data = {
    [metaKey]: {
      version: 2,
      chunked: true,
      chunkCount: chunks.length,
      checksum: checksum(raw),
      sourceId: stored.sourceId,
    },
  };
  for (let i = 0; i < chunks.length; i++) data[getSyncChunkKey(i)] = chunks[i];
  return data;
}
function synced(data: Data) {
  const info = data[metaKey];
  let stored = data[localKey];
  if (isObj(info) && info.chunked === true) {
    const n = info.chunkCount;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 512) return;
    let raw = '';
    for (let i = 0; i < n; i++) {
      const part = data[getSyncChunkKey(i)];
      if (typeof part !== 'string') return;
      raw += part;
    }
    if (info.checksum && checksum(raw) !== info.checksum) return;
    try {
      stored = JSON.parse(raw);
    } catch {
      return;
    }
  }
  const item = unwrapStored(stored);
  const state = decode(item.state);
  const sid =
    item.sourceId ?? (isObj(info) && typeof info.sourceId === 'string' ? info.sourceId : undefined);
  if (state) return { stored, state, sourceId: sid };
}
export async function loadSyncedProfiles() {
  const v = await syncArea()
    ?.get?.(null)
    .then(synced, () => undefined);
  if (v?.state.syncEnabled) return v;
}
const chunkKey = (k: string) => k === metaKey || k.startsWith(chunkPrefix);
const isSyncKey = (k: string) => k === localKey || chunkKey(k);
const hasChange = (c: Changes, m: (k: string) => boolean) =>
  Object.keys(c).some((k) => m(k) && c[k].newValue !== undefined);
export const hasActiveSyncStateChange = (c: Changes) => hasChange(c, isSyncKey);
export async function resolveSyncedStateFromChanges(c: Changes) {
  if (!hasActiveSyncStateChange(c)) return;
  const sync = syncArea();
  if (sync?.get && hasChange(c, chunkKey)) return synced(await sync.get(null));
  return synced(Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v.newValue])));
}
export function subscribeHeaderState(
  listener: (state: HeaderState, meta: Origin) => void,
  localOnly = false,
) {
  if (!hasChromeStorage() || !chrome.storage.onChanged) return () => undefined;
  let rev = 0;
  async function receive(c: Changes, area: string) {
    const local = area === 'local' && localKey in c;
    if (!local && (localOnly || area !== 'sync' || !hasActiveSyncStateChange(c))) return;
    const cur = ++rev;
    if (!local && hasChange(c, chunkKey)) {
      const next = await resolveSyncedStateFromChanges(c).catch(() => undefined);
      if (next && cur === rev) listener(next.state, { sourceId: next.sourceId });
    } else {
      const raw = unwrapStored(c[localKey].newValue);
      const state = local ? normalizeHeaderState(raw.state) : decode(raw.state);
      if (state) listener(state, { sourceId: raw.sourceId });
    }
  }
  chrome.storage.onChanged.addListener(receive);
  return () => {
    rev++;
    chrome.storage.onChanged.removeListener(receive);
  };
}
