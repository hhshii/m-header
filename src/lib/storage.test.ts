import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_RESOURCE_TYPES } from './resource-types';
import {
  getSyncChunkKey,
  HEADER_STATE_STORAGE_KEY,
  HEADER_STATE_SYNC_META_KEY,
  loadHeaderDraft,
  loadHeaderState,
  normalizeHeaderState,
  persistCommittedHeaderState,
  persistHeaderDraft,
  saveHeaderState,
  splitSyncChunks,
  subscribeHeaderState,
  SYNC_CHUNK_MAX_BYTES,
} from './storage';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('normalizeHeaderState', () => {
  it('loads the versioned storage envelope used to identify the writing editor', () => {
    const state = normalizeHeaderState({
      version: 1,
      sourceId: 'editor-1',
      state: {
        activeGroupId: 'g1',
        groups: [
          {
            id: 'g1',
            name: 'Stored',
            enabled: true,
            requestHeaders: [],
            responseHeaders: [],
            filters: [],
            redirects: [],
            resourceTypes: ['xmlhttprequest'],
          },
        ],
      },
    });

    expect(state.groups[0].name).toBe('Stored');
  });

  it('migrates legacy headers into requestHeaders and creates local responseHeaders', () => {
    const state = normalizeHeaderState({
      activeGroupId: 'g1',
      groups: [
        {
          id: 'g1',
          name: 'Legacy',
          enabled: true,
          headers: [
            {
              id: 'h1',
              enabled: true,
              name: 'X-Legacy',
              value: 'yes',
              operation: 'append',
            },
          ],
          filters: [],
        },
      ],
    });

    expect(state.groups[0].requestHeaders).toEqual([
      {
        id: 'h1',
        enabled: true,
        name: 'X-Legacy',
        value: 'yes',
        operation: 'append',
      },
    ]);
    expect(state.groups[0].responseHeaders).toEqual([]);
    expect(state.groups[0].resourceTypes).toEqual(DEFAULT_RESOURCE_TYPES);
  });

  it('keeps response header entries when loading new local state', () => {
    const state = normalizeHeaderState({
      activeGroupId: 'g1',
      groups: [
        {
          id: 'g1',
          name: 'Profile 1',
          enabled: true,
          requestHeaders: [],
          responseHeaders: [
            {
              id: 'rh1',
              enabled: false,
              name: 'X-Response',
              value: 'local',
              operation: 'set',
            },
          ],
          filters: [],
          redirects: [],
          resourceTypes: ['xmlhttprequest'],
        },
      ],
    });

    expect(state.groups[0].responseHeaders).toEqual([
      {
        id: 'rh1',
        enabled: false,
        name: 'X-Response',
        value: 'local',
        operation: 'set',
      },
    ]);
    expect(state.groups[0].resourceTypes).toEqual(['xmlhttprequest']);
  });

  it('keeps local redirect entries when loading new state', () => {
    const state = normalizeHeaderState({
      activeGroupId: 'g1',
      groups: [
        {
          id: 'g1',
          name: 'Profile 1',
          enabled: true,
          requestHeaders: [],
          responseHeaders: [],
          filters: [],
          redirects: [
            {
              id: 'r1',
              enabled: true,
              targetUrl: 'https://example.org/replacement',
            },
          ],
          resourceTypes: [],
        },
      ],
    });

    expect(state.groups[0].redirects).toEqual([
      {
        id: 'r1',
        enabled: true,
        targetUrl: 'https://example.org/replacement',
      },
    ]);
    expect(state.groups[0].resourceTypes).toEqual([]);
  });

  it('normalizes the complete v2 profile schema while preserving legacy filters', () => {
    const state = normalizeHeaderState({
      version: 2,
      state: {
        activeGroupId: 'g1',
        syncEnabled: true,
        groups: [
          {
            id: 'g1',
            name: 'Advanced',
            enabled: true,
            requestHeaders: [
              {
                id: 'h1',
                enabled: true,
                name: 'X-Empty',
                value: '',
                operation: 'set',
                allowEmptyValue: true,
              },
            ],
            responseHeaders: [],
            filters: [
              { id: 'f1', enabled: true, pattern: '^https://example', matchType: 'regex' },
              { id: 'f2', enabled: true, pattern: 'api.example.com' },
            ],
            domainFilters: [
              {
                id: 'd1',
                enabled: true,
                domain: 'api.example.com',
                excluded: false,
                target: 'request',
              },
            ],
            browserFilters: [
              { id: 'b1', enabled: true, type: 'tab', scopeId: 42, label: 'Current tab' },
            ],
            requestMethods: ['get', 'post', 'invalid'],
            requestCookies: [
              {
                id: 'c1',
                enabled: true,
                name: 'session',
                value: 'local',
                attributes: '',
                operation: 'append',
              },
            ],
            responseCookies: [],
            cspDirectives: [{ id: 'csp1', enabled: true, name: 'default-src', value: "'self'" }],
            redirects: [
              {
                id: 'r1',
                enabled: true,
                sourcePattern: '^https://old/(.*)$',
                sourceType: 'regex',
                targetUrl: 'https://new/\\1',
              },
            ],
            resourceTypes: ['xmlhttprequest'],
            autoOffAt: 123456,
          },
        ],
      },
    });

    expect(state.syncEnabled).toBe(true);
    expect(state.groups[0]).toMatchObject({
      requestHeaders: [{ allowEmptyValue: true }],
      filters: [{ matchType: 'regex' }, { matchType: 'contains' }],
      requestMethods: ['get', 'post'],
      autoOffAt: 123456,
    });
    expect(state.groups[0].domainFilters).toHaveLength(1);
    expect(state.groups[0].browserFilters).toHaveLength(1);
    expect(state.groups[0].requestCookies).toHaveLength(1);
    expect(state.groups[0].cspDirectives).toHaveLength(1);
    expect(state.groups[0].redirects[0]).toMatchObject({
      sourceType: 'regex',
      sourcePattern: '^https://old/(.*)$',
    });
  });

  it('preserves empty domainFilters rows so disabled or in-progress rows are not dropped', () => {
    const state = normalizeHeaderState({
      activeGroupId: 'g1',
      groups: [
        {
          id: 'g1',
          name: 'Profile',
          enabled: true,
          requestHeaders: [],
          responseHeaders: [],
          filters: [],
          domainFilters: [
            { id: 'd-empty', enabled: false, domain: '', excluded: false, target: 'request' },
            { id: 'd-ws', enabled: true, domain: '   ', excluded: true, target: 'tab' },
          ],
          redirects: [],
          resourceTypes: DEFAULT_RESOURCE_TYPES,
        },
      ],
    });

    expect(state.groups[0].domainFilters).toEqual([
      { id: 'd-empty', enabled: false, domain: '', excluded: false, target: 'request' },
      { id: 'd-ws', enabled: true, domain: '   ', excluded: true, target: 'tab' },
    ]);
  });
});

describe('subscribeHeaderState', () => {
  it('emits normalized state and source for local and sync changes to the extension storage key', () => {
    const { emit } = stubChromeStorageChanges();
    const listener = vi.fn();
    subscribeHeaderState(listener);
    const storedState = {
      activeGroupId: 'g1',
      groups: [
        {
          id: 'g1',
          name: 'Remote',
          enabled: true,
          requestHeaders: [],
          responseHeaders: [],
          filters: [],
          redirects: [],
          resourceTypes: ['xmlhttprequest'],
        },
      ],
    };

    emit({ unrelated: { newValue: storedState } }, 'local');
    emit({ mHeaderState: { newValue: storedState } }, 'sync');
    emit(
      {
        mHeaderState: {
          newValue: { version: 1, sourceId: 'editor-2', state: storedState },
        },
      },
      'local',
    );

    expect(listener).toHaveBeenCalledTimes(2);
    expect(listener).toHaveBeenLastCalledWith(normalizeHeaderState(storedState), {
      sourceId: 'editor-2',
    });
  });

  it('removes its Chrome storage listener during cleanup', () => {
    const { addedListener, removeListener } = stubChromeStorageChanges();

    const unsubscribe = subscribeHeaderState(vi.fn());
    unsubscribe();

    expect(removeListener).toHaveBeenCalledWith(addedListener());
  });
});

describe('saveHeaderState', () => {
  it('applies rules before writing a source-aware envelope', async () => {
    const set = vi.fn().mockResolvedValue(undefined);
    const sendMessage = vi.fn().mockResolvedValue({ ok: true, ruleCount: 2 });
    vi.stubGlobal('chrome', {
      storage: { local: { set } },
      runtime: { sendMessage },
    });
    const state = normalizeHeaderState({
      activeGroupId: 'g1',
      groups: [
        {
          id: 'g1',
          name: 'Saved',
          enabled: true,
          requestHeaders: [],
          responseHeaders: [],
          filters: [],
          redirects: [],
          resourceTypes: ['xmlhttprequest'],
        },
      ],
    });

    const result = await saveHeaderState(state, { sourceId: 'editor-1' });

    expect(set).toHaveBeenCalledWith({
      mHeaderState: { version: 2, sourceId: 'editor-1', state },
    });
    expect(sendMessage).toHaveBeenCalledWith({ type: 'M_HEADER_APPLY_STATE', state });
    expect(result).toEqual({ ok: true, ruleCount: 2, error: undefined });
  });

  it('returns a useful reason when the background worker sends no save result', async () => {
    vi.stubGlobal('chrome', {
      storage: { local: { set: vi.fn().mockResolvedValue(undefined) } },
      runtime: { sendMessage: vi.fn().mockResolvedValue(undefined) },
    });
    const state = normalizeHeaderState({
      activeGroupId: 'g1',
      groups: [
        {
          id: 'g1',
          name: 'Saved',
          enabled: true,
          requestHeaders: [],
          responseHeaders: [],
          filters: [],
          redirects: [],
          resourceTypes: ['xmlhttprequest'],
        },
      ],
    });

    await expect(saveHeaderState(state)).resolves.toEqual({
      ok: false,
      ruleCount: 0,
      error: 'The extension background worker did not return a save result.',
    });
  });
});

describe('header drafts', () => {
  it('restores an incomplete rule immediately persisted before popup close', async () => {
    const values: Record<string, unknown> = {};
    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: vi.fn(async (key: string) => ({ [key]: values[key] })),
          set: vi.fn(async (next: Record<string, unknown>) => Object.assign(values, next)),
          remove: vi.fn(async (key: string) => {
            delete values[key];
          }),
        },
      },
    });
    const draft = {
      activeGroupId: 'g1',
      groups: [
        {
          id: 'g1',
          name: 'Draft',
          enabled: true,
          requestHeaders: [],
          responseHeaders: [],
          filters: [],
          domainFilters: [
            {
              id: 'domain-empty',
              enabled: true,
              domain: '',
              excluded: false,
              target: 'request' as const,
            },
          ],
          redirects: [],
          resourceTypes: ['xmlhttprequest' as const],
        },
      ],
    };

    await persistHeaderDraft(draft, { sourceId: 'popup-1' });

    await expect(loadHeaderDraft()).resolves.toEqual({
      sourceId: 'popup-1',
      state: draft,
    });
  });
});

describe('chunked chrome.storage.sync', () => {
  it('splits large UTF-8 / emoji states into <=6000-byte chunks and round-trips via loadHeaderState', async () => {
    const { localStore, syncStore } = stubInMemoryChromeStorage();
    const largeHeaders = Array.from({ length: 120 }, (_, index) => ({
      id: `h-${index}`,
      enabled: true,
      name: `X-Header-${index}`,
      value: `🚀中文-value-"quoted"\\slash-${'a'.repeat(120)}-${index}`,
      operation: 'set' as const,
    }));
    const state = normalizeHeaderState({
      activeGroupId: 'g1',
      syncEnabled: true,
      groups: [
        {
          id: 'g1',
          name: 'Large Profile',
          enabled: true,
          requestHeaders: largeHeaders,
          responseHeaders: [],
          filters: [],
          redirects: [],
          resourceTypes: DEFAULT_RESOURCE_TYPES,
        },
      ],
    });

    await persistCommittedHeaderState(state, { sourceId: 'editor-sync' });

    const meta = syncStore[HEADER_STATE_SYNC_META_KEY] as {
      chunked: boolean;
      chunkCount: number;
    };
    expect(meta?.chunked).toBe(true);
    expect(meta.chunkCount).toBeGreaterThan(2);
    expect(syncStore[HEADER_STATE_STORAGE_KEY]).toBeUndefined();

    const encoder = new TextEncoder();
    for (let i = 0; i < meta.chunkCount; i += 1) {
      const key = getSyncChunkKey(i);
      const chunk = syncStore[key] as string;
      expect(typeof chunk).toBe('string');
      // Verify item size (key + JSON stringified value) stays strictly <= 6000 bytes
      const itemBytes =
        encoder.encode(key).byteLength + encoder.encode(JSON.stringify(chunk)).byteLength;
      expect(itemBytes).toBeLessThanOrEqual(SYNC_CHUNK_MAX_BYTES);
      // Verify no lone surrogate at chunk boundaries
      const firstCode = chunk.charCodeAt(0);
      const lastCode = chunk.charCodeAt(chunk.length - 1);
      expect(firstCode < 0xdc00 || firstCode > 0xdfff).toBe(true);
      expect(lastCode < 0xd800 || lastCode > 0xdbff).toBe(true);
    }

    // Clear local to prove loadHeaderState reads from chunked sync
    delete localStore[HEADER_STATE_STORAGE_KEY];
    await expect(loadHeaderState()).resolves.toEqual(state);
  });

  it('reads legacy single-key mHeaderState from sync for backwards compatibility', async () => {
    const { syncStore } = stubInMemoryChromeStorage();
    const legacyState = normalizeHeaderState({
      activeGroupId: 'g1',
      syncEnabled: true,
      groups: [
        {
          id: 'g1',
          name: 'Legacy Sync',
          enabled: true,
          requestHeaders: [],
          responseHeaders: [],
          filters: [],
          redirects: [],
          resourceTypes: ['xmlhttprequest'],
        },
      ],
    });
    syncStore[HEADER_STATE_STORAGE_KEY] = { version: 2, state: legacyState };

    await expect(loadHeaderState()).resolves.toEqual(legacyState);
  });

  it('cleans up stale tail chunks on shrink and all chunk keys when sync is disabled', async () => {
    const { syncStore } = stubInMemoryChromeStorage();
    const largeState = normalizeHeaderState({
      activeGroupId: 'g1',
      syncEnabled: true,
      groups: [
        {
          id: 'g1',
          name: 'Large',
          enabled: true,
          requestHeaders: Array.from({ length: 100 }, (_, i) => ({
            id: `h-${i}`,
            enabled: true,
            name: `X-Big-${i}`,
            value: 'v'.repeat(120),
            operation: 'set' as const,
          })),
          responseHeaders: [],
          filters: [],
          redirects: [],
          resourceTypes: DEFAULT_RESOURCE_TYPES,
        },
      ],
    });
    syncStore[HEADER_STATE_STORAGE_KEY] = { version: 2, state: largeState };

    await persistCommittedHeaderState(largeState);
    const largeCount = (syncStore[HEADER_STATE_SYNC_META_KEY] as { chunkCount: number }).chunkCount;
    expect(largeCount).toBeGreaterThan(2);
    expect(syncStore[HEADER_STATE_STORAGE_KEY]).toBeUndefined();

    // Shrink to small state (1 chunk)
    const smallState = normalizeHeaderState({
      activeGroupId: 'g1',
      syncEnabled: true,
      groups: [
        {
          id: 'g1',
          name: 'Small',
          enabled: true,
          requestHeaders: [],
          responseHeaders: [],
          filters: [],
          redirects: [],
          resourceTypes: DEFAULT_RESOURCE_TYPES,
        },
      ],
    });
    await persistCommittedHeaderState(smallState);

    expect((syncStore[HEADER_STATE_SYNC_META_KEY] as { chunkCount: number }).chunkCount).toBe(1);
    expect(syncStore[getSyncChunkKey(0)]).toBeDefined();
    for (let i = 1; i < largeCount; i += 1) {
      expect(syncStore[getSyncChunkKey(i)]).toBeUndefined();
    }

    // Disable sync: remove meta and all chunks
    await persistCommittedHeaderState({ ...smallState, syncEnabled: false });
    expect(syncStore[HEADER_STATE_SYNC_META_KEY]).toBeUndefined();
    expect(syncStore[getSyncChunkKey(0)]).toBeUndefined();
    expect(syncStore[HEADER_STATE_STORAGE_KEY]).toBeUndefined();
  });

  it('reassembles chunked sync storage.onChanged updates and ignores torn partial chunks', async () => {
    const { syncStore, emitChange } = stubInMemoryChromeStorage();
    const listener = vi.fn();
    subscribeHeaderState(listener);

    const syncedState = normalizeHeaderState({
      activeGroupId: 'g1',
      syncEnabled: true,
      groups: [
        {
          id: 'g1',
          name: 'Remote Chunked',
          enabled: true,
          requestHeaders: Array.from({ length: 80 }, (_, i) => ({
            id: `h-${i}`,
            enabled: true,
            name: `X-Sync-${i}`,
            value: 'x'.repeat(120),
            operation: 'set' as const,
          })),
          responseHeaders: [],
          filters: [],
          redirects: [],
          resourceTypes: DEFAULT_RESOURCE_TYPES,
        },
      ],
    });

    // Write chunked payload manually to simulate remote sync arrival
    const envelope = { version: 2 as const, sourceId: 'remote-device', state: syncedState };
    const serialized = JSON.stringify(envelope);
    const chunks = splitSyncChunks(serialized);
    expect(chunks.length).toBeGreaterThan(1);

    // Partial arrival (meta + chunk 0 only -> missing remaining chunks): must NOT emit!
    syncStore[HEADER_STATE_SYNC_META_KEY] = {
      version: 2,
      chunked: true,
      chunkCount: chunks.length,
      sourceId: 'remote-device',
    };
    syncStore[getSyncChunkKey(0)] = chunks[0];
    emitChange(
      {
        [HEADER_STATE_SYNC_META_KEY]: { newValue: syncStore[HEADER_STATE_SYNC_META_KEY] },
        [getSyncChunkKey(0)]: { newValue: chunks[0] },
      },
      'sync',
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(listener).not.toHaveBeenCalled();

    // Remaining chunks arrive -> listener fires with full reassembled state
    const finalChanges: Record<string, chrome.storage.StorageChange> = {};
    for (let i = 1; i < chunks.length; i += 1) {
      const key = getSyncChunkKey(i);
      syncStore[key] = chunks[i];
      finalChanges[key] = { newValue: chunks[i] };
    }
    emitChange(finalChanges, 'sync');

    await vi.waitFor(() => expect(listener).toHaveBeenCalledTimes(1));
    expect(listener).toHaveBeenCalledWith(syncedState, { sourceId: 'remote-device' });
  });
});

function stubInMemoryChromeStorage() {
  const localStore: Record<string, unknown> = {};
  const syncStore: Record<string, unknown> = {};
  const listeners = new Set<
    (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => void
  >();

  const makeArea = (store: Record<string, unknown>) => ({
    get: vi.fn(async (keys: string | string[] | null) => {
      if (keys === null) return { ...store };
      const list = Array.isArray(keys) ? keys : [keys];
      return Object.fromEntries(list.map((key) => [key, store[key]]));
    }),
    set: vi.fn(async (items: Record<string, unknown>) => {
      Object.assign(store, items);
    }),
    remove: vi.fn(async (keys: string | string[]) => {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const key of list) delete store[key];
    }),
  });

  vi.stubGlobal('chrome', {
    storage: {
      local: makeArea(localStore),
      sync: makeArea(syncStore),
      onChanged: {
        addListener: vi.fn((fn) => listeners.add(fn)),
        removeListener: vi.fn((fn) => listeners.delete(fn)),
      },
    },
  });

  return {
    localStore,
    syncStore,
    emitChange: (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => {
      listeners.forEach((fn) => fn(changes, areaName));
    },
  };
}

function stubChromeStorageChanges() {
  let listener:
    | ((changes: Record<string, chrome.storage.StorageChange>, areaName: string) => void)
    | undefined;
  const addListener = vi.fn((nextListener: typeof listener) => {
    listener = nextListener;
  });
  const removeListener = vi.fn();

  vi.stubGlobal('chrome', {
    storage: {
      local: {},
      onChanged: { addListener, removeListener },
    },
  });

  return {
    addedListener: () => listener,
    emit: (changes: Record<string, chrome.storage.StorageChange>, areaName: string) =>
      listener?.(changes, areaName),
    removeListener,
  };
}
