import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyAndPersistHeaderState,
  discardMatchingHeaderDraft,
  getSyncChunkKey,
  HEADER_DRAFT_STORAGE_KEY,
  HEADER_STATE_STORAGE_KEY,
  HEADER_STATE_SYNC_META_KEY,
  loadHeaderDraft,
  loadHeaderState,
  mergePortableState,
  normalizeHeaderState,
  parsePortableState,
  persistCommittedHeaderState,
  persistHeaderDraft,
  saveHeaderState,
  resolveSyncedStateFromChanges,
  splitSyncChunks,
  stringifyPortableState,
  subscribeHeaderState,
  SYNC_CHUNK_MAX_BYTES,
} from './storage';
import {
  ck,
  deferred,
  dom,
  flt,
  hdr,
  mkGroup,
  mkState,
  rdr,
  stubChromeStorage,
} from './test-helpers';
import { DEFAULT_RESOURCE_TYPES } from './types';

afterEach(() => vi.unstubAllGlobals());

describe('normalizeHeaderState', () => {
  it('keeps valid profiles when storage contains a malformed group and never widens broken scopes', () => {
    const valid = mkGroup({ id: 'good' });
    const scoped = mkGroup({ browserFilters: [], requestHeaders: [hdr('X-Test')] });
    const state = normalizeHeaderState({
      groups: [null, valid, { ...scoped, browserFilters: [null] }],
    });
    expect(state.groups.find((group) => group.id === 'good')).toBeDefined();
    expect(state.groups.filter((group) => group.enabled).map((group) => group.id)).toEqual([
      'good',
    ]);
    expect(normalizeHeaderState({ groups: 'invalid' }).groups).toHaveLength(1);
  });

  it('gives repeated profile IDs and row IDs unique stable identities', () => {
    const group = mkGroup({
      requestHeaders: [hdr('X-First'), hdr('X-Second')],
      responseHeaders: [hdr('X-Third')],
    });
    const state = normalizeHeaderState(mkState([group, group]));
    expect(new Set(state.groups.map((g) => g.id)).size).toBe(2);
    const ids = state.groups.flatMap((g) =>
      [...g.requestHeaders, ...g.responseHeaders].map((h) => h.id),
    );
    expect(new Set(ids).size).toBe(6);
    expect(normalizeHeaderState(state)).toEqual(state);
    expect(normalizeHeaderState(mkState([group, group]))).toEqual(state);
  });

  it('unwraps envelopes, migrates legacy headers, and preserves v2 fields and empty domain rows', () => {
    expect(
      normalizeHeaderState({
        version: 1,
        sourceId: 'e1',
        state: mkState({ name: 'Stored', resourceTypes: ['xmlhttprequest'] }),
      }).groups[0].name,
    ).toBe('Stored');

    const legacy = normalizeHeaderState({
      activeGroupId: 'g1',
      groups: [
        {
          id: 'g1',
          name: 'Legacy',
          enabled: true,
          headers: [hdr('X-Legacy', 'yes', { operation: 'append' })],
          filters: [],
        },
      ],
    });
    expect(legacy.groups[0]).toMatchObject({
      requestHeaders: [hdr('X-Legacy', 'yes', { operation: 'append' })],
      responseHeaders: [],
      resourceTypes: DEFAULT_RESOURCE_TYPES,
    });

    const resp = normalizeHeaderState(
      mkState({
        responseHeaders: [hdr('X-Response', 'local', { id: 'rh1', enabled: false })],
        resourceTypes: ['xmlhttprequest'],
      }),
    );
    expect(resp.groups[0]).toMatchObject({
      responseHeaders: [hdr('X-Response', 'local', { id: 'rh1', enabled: false })],
      resourceTypes: ['xmlhttprequest'],
    });

    const redir = normalizeHeaderState(
      mkState({ redirects: [rdr('https://example.org/replacement')], resourceTypes: [] }),
    );
    expect(redir.groups[0]).toMatchObject({
      redirects: [rdr('https://example.org/replacement')],
      resourceTypes: [],
    });

    const doms = [
      dom('', { id: 'd-empty', enabled: false }),
      dom('   ', { id: 'd-ws', excluded: true, target: 'tab' }),
    ];
    expect(normalizeHeaderState(mkState({ domainFilters: doms })).groups[0].domainFilters).toEqual(
      doms,
    );

    const v2 = normalizeHeaderState({
      version: 2,
      state: mkState(
        {
          name: 'Advanced',
          requestHeaders: [hdr('X-Empty', '', { allowEmptyValue: true })],
          filters: [
            flt('^https://example', { matchType: 'regex' }),
            flt('api.example.com', { id: 'f2' }),
          ],
          domainFilters: [dom('api.example.com')],
          browserFilters: [
            { id: 'b1', enabled: true, type: 'tab', scopeId: 42, label: 'Current tab' },
          ],
          requestMethods: ['get', 'post', 'invalid' as never],
          requestCookies: [ck('session')],
          cspDirectives: [{ id: 'csp1', enabled: true, name: 'default-src', value: "'self'" }],
          redirects: [
            rdr('https://new/\\1', { sourcePattern: '^https://old/(.*)$', sourceType: 'regex' }),
          ],
          resourceTypes: ['xmlhttprequest'],
          autoOffAt: 123456,
        },
        { syncEnabled: true },
      ),
    });
    expect(v2.syncEnabled).toBe(true);
    expect(v2.groups[0]).toMatchObject({
      requestHeaders: [{ allowEmptyValue: true }],
      filters: [{ matchType: 'regex' }, { matchType: 'contains' }],
      requestMethods: ['get', 'post'],
      autoOffAt: 123456,
      redirects: [{ sourceType: 'regex', sourcePattern: '^https://old/(.*)$' }],
    });
    expect([
      v2.groups[0].domainFilters?.length,
      v2.groups[0].browserFilters?.length,
      v2.groups[0].requestCookies?.length,
      v2.groups[0].cspDirectives?.length,
    ]).toEqual([1, 1, 1, 1]);
  });
});

describe('subscribeHeaderState, saveHeaderState & drafts', () => {
  it('does not report a failed save when only draft cleanup needs a retry', async () => {
    const { local } = stubChromeStorage();
    const state = mkState({ name: 'Saved' });
    await persistHeaderDraft(state);
    local.remove.mockRejectedValueOnce(new Error('Temporary cleanup error'));
    const apply = vi.fn().mockResolvedValue({ ok: true, ruleCount: 1 });
    await expect(applyAndPersistHeaderState(state, {}, apply)).resolves.toMatchObject({ ok: true });
    await expect(loadHeaderDraft()).resolves.toBeUndefined();
    expect(apply).toHaveBeenCalledOnce();
  });

  it('ignores a slow sync read after a newer local commit', async () => {
    const { emitChange, sync } = stubChromeStorage();
    const pending = deferred<Record<string, unknown>>();
    sync.get.mockReturnValueOnce(pending.promise);
    const listener = vi.fn();
    const unsubscribe = subscribeHeaderState(listener);
    emitChange({ [HEADER_STATE_SYNC_META_KEY]: { newValue: {} } }, 'sync');
    const latest = mkState({ name: 'Local' });
    emitChange({ [HEADER_STATE_STORAGE_KEY]: { newValue: latest } }, 'local');
    pending.resolve({ [HEADER_STATE_STORAGE_KEY]: mkState({ name: 'Stale' }) });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(listener).toHaveBeenCalledExactlyOnceWith(normalizeHeaderState(latest), {
      sourceId: undefined,
    });
    unsubscribe();
  });

  it('clears a matching draft even when storage reorders its object keys', async () => {
    const { localStore } = stubChromeStorage();
    const state = mkState({ requestHeaders: [hdr('X-Check')] });
    const reordered = { groups: state.groups, activeGroupId: state.activeGroupId };
    await persistHeaderDraft(reordered, { sourceId: 'popup' });
    await discardMatchingHeaderDraft(state, 'popup');
    expect(localStore[HEADER_DRAFT_STORAGE_KEY]).toBeUndefined();
  });

  it('does not clear a newer empty name that would default to the old name on commit', async () => {
    stubChromeStorage();
    await persistHeaderDraft(mkState({ name: '' }), { sourceId: 'popup' });
    await discardMatchingHeaderDraft(mkState({ name: 'Profile 1' }), 'popup');
    expect((await loadHeaderDraft())?.state.groups[0].name).toBe('');
  });

  it('recovers older draft shapes before they reach the editor', async () => {
    const partial = { groups: [{ id: 'profile', headers: [hdr('X-Legacy')] }] };
    stubChromeStorage({ [HEADER_DRAFT_STORAGE_KEY]: partial });
    const draft = await loadHeaderDraft();
    expect(draft?.state).toMatchObject({
      activeGroupId: 'profile',
      groups: [
        { requestHeaders: [hdr('X-Legacy')], filters: [], redirects: [], responseHeaders: [] },
      ],
    });
  });

  it('returns a rejected promise when preview storage refuses a draft', async () => {
    vi.stubGlobal('window', {
      localStorage: {
        setItem() {
          throw new Error('Quota exceeded');
        },
      },
    });
    await expect(persistHeaderDraft(mkState())).rejects.toThrow('Quota exceeded');
  });

  it('keeps a newer draft when committing and does not claim success if rollback fails', async () => {
    const { local } = stubChromeStorage();
    const next = mkState({ name: 'Next' });
    const newest = mkState({ name: 'Newest' });
    const source = { sourceId: 'editor-1' };
    await persistHeaderDraft(newest, source);
    const apply = vi.fn().mockResolvedValue({ ok: true, ruleCount: 1 });
    await expect(applyAndPersistHeaderState(next, source, apply)).resolves.toMatchObject({
      ok: true,
    });
    await expect(loadHeaderDraft()).resolves.toEqual({ ...source, state: newest });
    local.set.mockRejectedValueOnce(new Error('Write failed'));
    apply
      .mockResolvedValueOnce({ ok: true, ruleCount: 2 })
      .mockRejectedValueOnce(new Error('Rollback failed'));
    await expect(applyAndPersistHeaderState(newest, source, apply)).resolves.toMatchObject({
      ok: false,
      error: expect.stringContaining('Rollback failed'),
    });
    await expect(loadHeaderDraft()).resolves.toEqual({ ...source, state: newest });
  });

  it('ignores malformed drafts and invalid sync snapshots', async () => {
    const broken = { version: 2, state: { groups: [null] } };
    stubChromeStorage({ [HEADER_DRAFT_STORAGE_KEY]: broken });
    await expect(loadHeaderDraft()).resolves.toBeUndefined();
    await expect(
      resolveSyncedStateFromChanges({
        [HEADER_STATE_STORAGE_KEY]: { newValue: broken },
      }),
    ).resolves.toBeUndefined();
  });

  it('emits local/sync state changes, cleans up listeners, applies before saving, and restores drafts', async () => {
    const { emitChange, addListener, removeListener } = stubChromeStorage();
    const listener = vi.fn();
    const unsub = subscribeHeaderState(listener);
    const stored = mkState({ name: 'Remote', resourceTypes: ['xmlhttprequest'] });
    emitChange({ unrelated: { newValue: stored } }, 'local');
    emitChange({ mHeaderState: { newValue: stored } }, 'sync');
    emitChange(
      { mHeaderState: { newValue: { version: 1, sourceId: 'editor-2', state: stored } } },
      'local',
    );
    expect(listener).toHaveBeenCalledTimes(2);
    expect(listener).toHaveBeenLastCalledWith(normalizeHeaderState(stored), {
      sourceId: 'editor-2',
    });
    unsub();
    expect(removeListener).toHaveBeenCalledWith(addListener.mock.calls[0][0]);

    const draft = mkState({
      name: 'Draft',
      domainFilters: [dom('', { id: 'domain-empty' })],
      resourceTypes: ['xmlhttprequest'],
    });
    await persistHeaderDraft(draft, { sourceId: 'popup-1' });
    await expect(loadHeaderDraft()).resolves.toEqual({ sourceId: 'popup-1', state: draft });

    const set = vi.fn().mockResolvedValue(undefined);
    const sendMessage = vi.fn().mockResolvedValue({ ok: true, ruleCount: 2 });
    vi.stubGlobal('chrome', { storage: { local: { set } }, runtime: { sendMessage } });
    const state = normalizeHeaderState(
      mkState({ name: 'Saved', resourceTypes: ['xmlhttprequest'] }),
    );
    expect(await saveHeaderState(state, { sourceId: 'editor-1' })).toEqual({
      ok: true,
      ruleCount: 2,
      error: undefined,
    });
    expect(set).not.toHaveBeenCalled();
    expect(sendMessage).toHaveBeenCalledWith({
      type: 'M_HEADER_SAVE_STATE',
      state,
      sourceId: 'editor-1',
    });

    sendMessage.mockResolvedValueOnce(undefined);
    await expect(saveHeaderState(state)).resolves.toEqual({
      ok: false,
      ruleCount: 0,
      error: 'The extension background worker did not return a save result.',
    });
  });
});

describe('chunked chrome.storage.sync', () => {
  it('accounts for JSON escapes, surrogate pairs and growing chunk keys', () => {
    const text = '中文🙂"\\\b\f\n\r\t\0\u001f\ud800!\udfff'.repeat(20);
    const chunks = splitSyncChunks(text, 35);
    expect(chunks.join('')).toBe(text);
    expect(chunks.length).toBeGreaterThan(10);
    for (const [index, chunk] of chunks.entries()) {
      const encoded = new TextEncoder().encode(JSON.stringify(chunk));
      expect(encoded.length + getSyncChunkKey(index).length).toBeLessThanOrEqual(35);
    }
  });

  it('keeps local opt-out on reload and never overwrites the other device on local save', async () => {
    const local = mkState({ name: 'Local' }, { syncEnabled: false });
    const remote = mkState({ name: 'Remote' }, { syncEnabled: true });
    const { sync } = stubChromeStorage({ mHeaderState: local }, { mHeaderState: remote });
    expect(await loadHeaderState()).toEqual(normalizeHeaderState(local));
    await persistCommittedHeaderState(local);
    expect(sync.get).not.toHaveBeenCalled();
    expect(sync.remove).not.toHaveBeenCalled();
  });

  it('keeps local edits available when the sync service cannot be read', async () => {
    const { sync, localStore } = stubChromeStorage();
    sync.get.mockRejectedValue(new Error('Sync unavailable'));
    const state = mkState({ name: 'Offline edit' }, { syncEnabled: false });
    await persistCommittedHeaderState(state);
    await expect(loadHeaderState()).resolves.toEqual(normalizeHeaderState(state));
    expect(sync.remove).not.toHaveBeenCalled();
    await expect(persistCommittedHeaderState({ ...state, syncEnabled: true })).rejects.toThrow(
      'Sync unavailable',
    );
    expect(localStore[HEADER_STATE_STORAGE_KEY]).toMatchObject({ state: { syncEnabled: false } });
  });

  it('does not spend sync write quota on local-only saves', async () => {
    const { sync } = stubChromeStorage();
    sync.remove.mockRejectedValue(new Error('Write quota exhausted'));
    const state = mkState({ name: 'Local only' });
    await persistCommittedHeaderState(state);
    expect(sync.remove).not.toHaveBeenCalled();
    await expect(loadHeaderState()).resolves.toEqual(normalizeHeaderState(state));
  });

  it('restores the previous sync snapshot when removing legacy data fails after a chunk write', async () => {
    const previous = mkState({ name: 'Before' }, { syncEnabled: true });
    const { sync, syncStore } = stubChromeStorage({}, { [HEADER_STATE_STORAGE_KEY]: previous });
    sync.remove.mockRejectedValueOnce(new Error('Cleanup failed'));
    const next = mkState({ name: 'After' }, { syncEnabled: true });
    await expect(persistCommittedHeaderState(next)).rejects.toThrow('Cleanup failed');
    expect(syncStore).toEqual({ [HEADER_STATE_STORAGE_KEY]: previous });
    await expect(loadHeaderState()).resolves.toEqual(normalizeHeaderState(previous));
  });

  it('chunks large UTF-8/emoji states within 6000 bytes, reads legacy sync, cleans stale chunks, and ignores torn chunks', async () => {
    const { localStore, syncStore, emitChange } = stubChromeStorage();
    const legacy = normalizeHeaderState(
      mkState({ name: 'Legacy Sync', resourceTypes: ['xmlhttprequest'] }, { syncEnabled: true }),
    );
    syncStore[HEADER_STATE_STORAGE_KEY] = { version: 2, state: legacy };
    await expect(loadHeaderState()).resolves.toEqual(legacy);

    const large = normalizeHeaderState(
      mkState(
        {
          name: 'Large',
          requestHeaders: Array.from({ length: 120 }, (_, i) =>
            hdr(`X-Header-${i}`, `🚀中文-"quoted"\\slash-${'a'.repeat(120)}-${i}`, {
              id: `h-${i}`,
            }),
          ),
        },
        { syncEnabled: true },
      ),
    );
    await persistCommittedHeaderState(large, { sourceId: 'editor-sync' });
    const meta = syncStore[HEADER_STATE_SYNC_META_KEY] as { chunked: boolean; chunkCount: number };
    expect(meta.chunked).toBe(true);
    expect(meta.chunkCount).toBeGreaterThan(2);
    expect(syncStore[HEADER_STATE_STORAGE_KEY]).toBeUndefined();

    const enc = new TextEncoder();
    for (let i = 0; i < meta.chunkCount; i += 1) {
      const k = getSyncChunkKey(i);
      const c = syncStore[k] as string;
      expect(
        enc.encode(k).byteLength + enc.encode(JSON.stringify(c)).byteLength,
      ).toBeLessThanOrEqual(SYNC_CHUNK_MAX_BYTES);
      expect(c.charCodeAt(0) < 0xdc00 || c.charCodeAt(0) > 0xdfff).toBe(true);
      expect(c.charCodeAt(c.length - 1) < 0xd800 || c.charCodeAt(c.length - 1) > 0xdbff).toBe(true);
    }
    delete localStore[HEADER_STATE_STORAGE_KEY];
    await expect(loadHeaderState()).resolves.toEqual(large);

    const small = normalizeHeaderState(mkState({ name: 'Small' }, { syncEnabled: true }));
    await persistCommittedHeaderState(small);
    expect((syncStore[HEADER_STATE_SYNC_META_KEY] as { chunkCount: number }).chunkCount).toBe(1);
    for (let i = 1; i < meta.chunkCount; i += 1)
      expect(syncStore[getSyncChunkKey(i)]).toBeUndefined();

    await persistCommittedHeaderState({ ...small, syncEnabled: false });
    expect([
      syncStore[HEADER_STATE_SYNC_META_KEY],
      syncStore[getSyncChunkKey(0)],
      syncStore[HEADER_STATE_STORAGE_KEY],
    ]).toEqual([undefined, undefined, undefined]);

    const listener = vi.fn();
    subscribeHeaderState(listener);
    const chunks = splitSyncChunks(
      JSON.stringify({ version: 2, sourceId: 'remote-device', state: large }),
    );
    const rMeta = {
      version: 2,
      chunked: true,
      chunkCount: chunks.length,
      sourceId: 'remote-device',
    };
    syncStore[HEADER_STATE_SYNC_META_KEY] = rMeta;
    syncStore[getSyncChunkKey(0)] = chunks[0];
    emitChange(
      {
        [HEADER_STATE_SYNC_META_KEY]: { newValue: rMeta },
        [getSyncChunkKey(0)]: { newValue: chunks[0] },
      },
      'sync',
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(listener).not.toHaveBeenCalled();

    const rest = Object.fromEntries(
      chunks.slice(1).map((c, idx) => {
        const k = getSyncChunkKey(idx + 1);
        syncStore[k] = c;
        return [k, { newValue: c }];
      }),
    );
    emitChange(rest, 'sync');
    await vi.waitFor(() => expect(listener).toHaveBeenCalledTimes(1));
    expect(listener).toHaveBeenCalledWith(large, { sourceId: 'remote-device' });
  });
});

describe('portable header state & mergePortableState', () => {
  const sample = mkState({ name: 'Local Backup', requestHeaders: [hdr('X-Local')] });

  it('assigns independent row IDs when merging the same backup again', () => {
    const merged = mergePortableState(mergePortableState(sample, sample), sample);
    expect(new Set(merged.groups.map((g) => g.requestHeaders[0].id)).size).toBe(3);
  });

  it.each([
    { groups: [null] },
    { groups: ['wrong'] },
    { groups: [{}] },
    { groups: [{ ...sample.groups[0], filters: 'invalid' }] },
    { groups: [{ ...sample.groups[0], filters: [{ matchType: 'unknown', pattern: 'test' }] }] },
    { groups: [{ ...sample.groups[0], domainFilters: [{ domain: 'test', target: 'other' }] }] },
    { groups: [{ ...sample.groups[0], domainFilters: [null] }] },
    { groups: [{ ...sample.groups[0], browserFilters: [{ type: 'tab', scopeId: -1 }] }] },
    { groups: [{ ...sample.groups[0], browserFilters: [{ type: 'tab', scopeId: 2 ** 31 }] }] },
    { groups: [{ ...sample.groups[0], requestMethods: ['unknown'] }] },
    { groups: [{ ...sample.groups[0], enabled: 'false' }] },
    { groups: [{ ...sample.groups[0], filters: [{ pattern: 'test', enabled: 'false' }] }] },
    { groups: [{ ...sample.groups[0], domainFilters: [{ domain: 'test', excluded: 'true' }] }] },
    {
      groups: [
        { ...sample.groups[0], redirects: [{ sourcePattern: 123, targetUrl: 'https://test/' }] },
      ],
    },
    { schema: 'm-header.local-state', version: 42, state: sample },
  ])('rejects malformed backups instead of replacing profiles or widening filters: %j', (value) => {
    expect(parsePortableState(JSON.stringify(value)).ok).toBe(false);
  });

  it('stringifies, parses wrapped and bare backups, and merges with remapped colliding ids', () => {
    const text = stringifyPortableState(sample, '2026-07-07T00:00:00.000Z');
    expect(text).toContain('"schema": "m-header.local-state"');
    expect(text).toContain('"exportedAt": "2026-07-07T00:00:00.000Z"');
    for (const raw of [text, JSON.stringify(sample)]) {
      expect(parsePortableState(raw)).toEqual({
        ok: true,
        state: expect.objectContaining({
          activeGroupId: 'g1',
          groups: [expect.objectContaining({ name: 'Local Backup' })],
        }),
      });
    }
    const merged = mergePortableState(
      mkState([mkGroup({ name: 'current' })]),
      mkState([mkGroup({ name: 'incoming' })]),
    );
    expect(merged.groups.map((g) => g.name)).toEqual(['current', 'incoming']);
    expect(new Set(merged.groups.map((g) => g.id)).size).toBe(2);
    expect(merged.activeGroupId).toBe(merged.groups[1].id);
  });

  it.each([
    ['invalid JSON', '{not-json', 'Invalid JSON'],
    [
      'unsupported schema',
      JSON.stringify({ schema: 'other-extension', state: sample }),
      'Unsupported backup schema',
    ],
    ['empty profiles', JSON.stringify({ groups: [] }), 'Backup does not contain profiles'],
  ])('rejects %s', (_l, input, error) =>
    expect(parsePortableState(input)).toEqual({ ok: false, error }),
  );

  it('writes only changed sync chunks on incremental edits and restores them on local failure', async () => {
    const { local, sync, syncStore } = stubChromeStorage();
    const headers = Array.from({ length: 120 }, (_, i) =>
      hdr(`X-Hdr-${i}`, `val-${String(i).padStart(3, '0')}-${'x'.repeat(60)}`, { id: `h-${i}` }),
    );
    const base = normalizeHeaderState(mkState({ requestHeaders: headers }, { syncEnabled: true }));
    await persistCommittedHeaderState(base, { sourceId: 's1' });
    const totalChunks = (syncStore[HEADER_STATE_SYNC_META_KEY] as { chunkCount: number })
      .chunkCount;
    expect(totalChunks).toBeGreaterThan(2);

    sync.set.mockClear();
    const edited = {
      ...base,
      groups: [
        {
          ...base.groups[0],
          requestHeaders: [
            { ...headers[0], value: `upd-000-${'x'.repeat(60)}` },
            ...headers.slice(1),
          ],
        },
      ],
    };
    await persistCommittedHeaderState(edited, { sourceId: 's1' });
    const writtenKeys = Object.keys(sync.set.mock.calls[0][0]);
    expect(writtenKeys).toContain(HEADER_STATE_SYNC_META_KEY);
    expect(writtenKeys.length).toBeLessThan(totalChunks + 1);

    const beforeFail = structuredClone(syncStore);
    local.set.mockRejectedValueOnce(new Error('Disk full'));
    await expect(persistCommittedHeaderState(base, { sourceId: 's1' })).rejects.toThrow(
      'Disk full',
    );
    expect(syncStore).toEqual(beforeFail);
  });
});
