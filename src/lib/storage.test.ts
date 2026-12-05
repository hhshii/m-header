import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getSyncChunkKey,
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
  splitSyncChunks,
  stringifyPortableState,
  subscribeHeaderState,
  SYNC_CHUNK_MAX_BYTES,
} from './storage';
import { ck, dom, flt, hdr, mkGroup, mkState, rdr, stubChromeStorage } from './test-helpers';
import { DEFAULT_RESOURCE_TYPES } from './types';

afterEach(() => vi.unstubAllGlobals());

describe('normalizeHeaderState', () => {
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
    expect(set).toHaveBeenCalledWith({ mHeaderState: { version: 2, sourceId: 'editor-1', state } });
    expect(sendMessage).toHaveBeenCalledWith({ type: 'M_HEADER_APPLY_STATE', state });

    sendMessage.mockResolvedValueOnce(undefined);
    await expect(saveHeaderState(state)).resolves.toEqual({
      ok: false,
      ruleCount: 0,
      error: 'The extension background worker did not return a save result.',
    });
  });
});

describe('chunked chrome.storage.sync', () => {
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
});
