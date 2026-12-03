import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createDraftPromoter,
  createEditorPortGate,
  EDITOR_PORT_NAME,
  type EditorPortLike,
} from './draft-sync';
import {
  getSyncChunkKey,
  HEADER_DRAFT_STORAGE_KEY,
  HEADER_STATE_STORAGE_KEY,
  HEADER_STATE_SYNC_META_KEY,
  splitSyncChunks,
  type HeaderDraft,
} from './storage';
import type { HeaderState } from './types';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('createDraftPromoter', () => {
  it('applies and commits a durable draft without the popup remaining open', async () => {
    const previous = createState('previous');
    const draft = createDraft('latest');
    const applyState = vi.fn().mockResolvedValue({ ok: true, ruleCount: 1 });
    const persistCommitted = vi.fn().mockResolvedValue(undefined);
    const clearDraft = vi.fn().mockResolvedValue(undefined);
    const promote = createDraftPromoter({
      applyState,
      clearDraft,
      getCurrentDraft: vi.fn().mockResolvedValue(draft),
      loadCommittedState: vi.fn().mockResolvedValue(previous),
      persistCommitted,
    });

    await promote();

    expect(applyState).toHaveBeenCalledWith(draft.state);
    expect(persistCommitted).toHaveBeenCalledWith(draft);
    expect(clearDraft).toHaveBeenCalledWith(draft);
  });

  it('rolls rules back when a newer draft arrives during application', async () => {
    const previous = createState('previous');
    const first = createDraft('first');
    const latest = createDraft('latest');
    const applyState = vi.fn().mockResolvedValue({ ok: true, ruleCount: 1 });
    const promote = createDraftPromoter({
      applyState,
      clearDraft: vi.fn(),
      getCurrentDraft: vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(latest),
      loadCommittedState: vi.fn().mockResolvedValue(previous),
      persistCommitted: vi.fn(),
    });

    await promote();

    expect(applyState.mock.calls.map(([state]) => state)).toEqual([first.state, previous]);
  });

  it('serializes repeated promotions and commits only the latest draft', async () => {
    const previous = createState('previous');
    const first = createDraft('first');
    const latest = createDraft('latest');
    const firstApplication = deferred<{ ok: true; ruleCount: number }>();
    const applyState = vi
      .fn()
      .mockImplementationOnce(() => firstApplication.promise)
      .mockResolvedValue({ ok: true, ruleCount: 1 });
    const persistCommitted = vi.fn().mockResolvedValue(undefined);
    const clearDraft = vi.fn().mockResolvedValue(undefined);
    const getCurrentDraft = vi
      .fn()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(latest)
      .mockResolvedValueOnce(latest)
      .mockResolvedValueOnce(latest);
    const promote = createDraftPromoter({
      applyState,
      clearDraft,
      getCurrentDraft,
      loadCommittedState: vi.fn().mockResolvedValue(previous),
      persistCommitted,
    });

    const firstPromotion = promote();
    await vi.waitFor(() => expect(applyState).toHaveBeenCalledTimes(1));
    const latestPromotion = promote();
    firstApplication.resolve({ ok: true, ruleCount: 1 });
    await Promise.all([firstPromotion, latestPromotion]);

    expect(applyState.mock.calls.map(([state]) => state)).toEqual([
      first.state,
      previous,
      latest.state,
    ]);
    expect(persistCommitted).toHaveBeenCalledOnce();
    expect(persistCommitted).toHaveBeenCalledWith(latest);
    expect(clearDraft).toHaveBeenCalledWith(latest);
  });

  it('keeps an invalid draft without replacing the committed state', async () => {
    const draft = createDraft('invalid');
    const persistCommitted = vi.fn();
    const clearDraft = vi.fn();
    const promote = createDraftPromoter({
      applyState: vi.fn().mockResolvedValue({ ok: false, ruleCount: 0, error: 'Invalid header' }),
      clearDraft,
      getCurrentDraft: vi.fn().mockResolvedValue(draft),
      loadCommittedState: vi.fn().mockResolvedValue(createState('previous')),
      persistCommitted,
    });

    const result = await promote();

    expect(result).toMatchObject({ ok: false, error: 'Invalid header' });
    expect(persistCommitted).not.toHaveBeenCalled();
    expect(clearDraft).not.toHaveBeenCalled();
  });

  it('restores committed rules and keeps the draft when storage fails', async () => {
    const previous = createState('previous');
    const draft = createDraft('latest');
    const applyState = vi.fn().mockResolvedValue({ ok: true, ruleCount: 1 });
    const clearDraft = vi.fn();
    const promote = createDraftPromoter({
      applyState,
      clearDraft,
      getCurrentDraft: vi.fn().mockResolvedValue(draft),
      loadCommittedState: vi.fn().mockResolvedValue(previous),
      persistCommitted: vi.fn().mockRejectedValue(new Error('QUOTA_BYTES exceeded')),
    });

    const result = await promote();

    expect(result).toMatchObject({ ok: false, error: expect.stringContaining('storage failed') });
    expect(applyState.mock.calls.map(([state]) => state)).toEqual([draft.state, previous]);
    expect(clearDraft).not.toHaveBeenCalled();
  });
});

describe('createEditorPortGate', () => {
  it('tracks only editor ports and triggers onLastDisconnect when the final editor closes', () => {
    const onLastDisconnect = vi.fn();
    const gate = createEditorPortGate({ onLastDisconnect });
    const otherPort = createMockPort('unrelated');
    const popupPort = createMockPort(EDITOR_PORT_NAME);
    const optionsPort = createMockPort(EDITOR_PORT_NAME);

    expect(gate.handleConnect(otherPort.port)).toBe(false);
    expect(gate.hasActiveEditors()).toBe(false);

    expect(gate.handleConnect(popupPort.port)).toBe(true);
    expect(gate.handleConnect(optionsPort.port)).toBe(true);
    expect(gate.activeCount()).toBe(2);
    expect(gate.hasActiveEditors()).toBe(true);

    popupPort.disconnect();
    expect(gate.activeCount()).toBe(1);
    expect(onLastDisconnect).not.toHaveBeenCalled();

    optionsPort.disconnect();
    expect(gate.activeCount()).toBe(0);
    expect(gate.hasActiveEditors()).toBe(false);
    expect(onLastDisconnect).toHaveBeenCalledTimes(1);
  });
});

describe('background service worker lifecycle', () => {
  it('defers mHeaderDraft promotion while an editor port is connected and promotes on last disconnect', async () => {
    const env = createBackgroundHarness(createState('committed'));
    await import('../background');

    const port1 = createMockPort(EDITOR_PORT_NAME);
    const port2 = createMockPort(EDITOR_PORT_NAME);
    env.emitConnect(port1.port);
    env.emitConnect(port2.port);

    // Keystroke writes draft while editor is open -> must NOT promote
    const draftState = createState('typing');
    env.localStore[HEADER_DRAFT_STORAGE_KEY] = {
      version: 2,
      sourceId: 'popup-1',
      state: draftState,
    };
    env.emitStorageChanged(
      { [HEADER_DRAFT_STORAGE_KEY]: { newValue: env.localStore[HEADER_DRAFT_STORAGE_KEY] } },
      'local',
    );
    await flushMicrotasks();

    expect(env.updateDynamicRules).not.toHaveBeenCalled();
    expect((env.localStore[HEADER_STATE_STORAGE_KEY] as { state: HeaderState }).state).toEqual(
      createState('committed'),
    );

    // First port closes, second still open -> still must NOT promote
    port1.disconnect();
    await flushMicrotasks();
    expect(env.updateDynamicRules).not.toHaveBeenCalled();

    // Last port closes -> draft promotes cleanly
    port2.disconnect();
    await vi.waitFor(() =>
      expect(
        (env.localStore[HEADER_STATE_STORAGE_KEY] as { state: HeaderState }).state.groups[0]
          .requestHeaders[0].value,
      ).toBe('typing'),
    );
    expect(env.updateDynamicRules).toHaveBeenCalledTimes(1);
    expect(env.localStore[HEADER_DRAFT_STORAGE_KEY]).toBeUndefined();
  });

  it('promotes mHeaderDraft immediately on storage.onChanged when zero editor ports are connected', async () => {
    const env = createBackgroundHarness(createState('committed'));
    await import('../background');

    env.localStore[HEADER_DRAFT_STORAGE_KEY] = {
      version: 2,
      sourceId: 'popup-1',
      state: createState('unattended-draft'),
    };
    env.emitStorageChanged(
      { [HEADER_DRAFT_STORAGE_KEY]: { newValue: env.localStore[HEADER_DRAFT_STORAGE_KEY] } },
      'local',
    );

    await vi.waitFor(() =>
      expect(
        (env.localStore[HEADER_STATE_STORAGE_KEY] as { state: HeaderState }).state.groups[0]
          .requestHeaders[0].value,
      ).toBe('unattended-draft'),
    );
  });

  it('skips tabs.* work when no dynamic browserScope exists and debounces groupId-only updates when active', async () => {
    vi.useFakeTimers();
    const env = createBackgroundHarness(createState('plain'));
    await import('../background');

    // Initial install caches dynamicBrowserScopeActive = false
    env.emitInstalled();
    await vi.waitFor(() => expect(env.updateDynamicRules).toHaveBeenCalledTimes(1));
    env.localGet.mockClear();
    env.updateDynamicRules.mockClear();
    env.updateSessionRules.mockClear();

    // Fire burst of tab events while no window/tab-group filter is enabled
    env.emitTabCreated();
    env.emitTabRemoved();
    env.emitTabUpdated(1, { status: 'loading' });
    env.emitTabUpdated(1, { groupId: 5 });
    await vi.advanceTimersByTimeAsync(250);

    expect(env.localGet).not.toHaveBeenCalled();
    expect(env.updateDynamicRules).not.toHaveBeenCalled();
    expect(env.updateSessionRules).not.toHaveBeenCalled();

    // Now enable a tab-group filter via runtime message
    const scopedState = createState('scoped');
    scopedState.groups[0].browserFilters = [
      { id: 'bf-1', enabled: true, type: 'tab-group', scopeId: 5, label: 'Group 5' },
    ];
    env.localStore[HEADER_STATE_STORAGE_KEY] = { version: 2, state: scopedState };
    env.tabsQuery.mockResolvedValue([{ id: 101 }]);
    await env.sendMessage({ type: 'M_HEADER_APPLY_STATE', state: scopedState });
    expect(env.updateSessionRules).toHaveBeenCalledTimes(1);

    env.localGet.mockClear();
    env.updateSessionRules.mockClear();

    // Non-groupId tabs.onUpdated must still be ignored
    env.emitTabUpdated(101, { status: 'complete' });
    env.emitTabUpdated(101, { title: 'New Title' });
    env.emitTabUpdated(101, { url: 'https://example.com' });
    await vi.advanceTimersByTimeAsync(250);
    expect(env.localGet).not.toHaveBeenCalled();
    expect(env.updateSessionRules).not.toHaveBeenCalled();

    // Burst of groupId / tab creation events coalesces into a single debounced refresh
    env.tabsQuery.mockResolvedValue([{ id: 101 }, { id: 102 }]);
    env.emitTabCreated();
    env.emitTabUpdated(102, { groupId: 5 });
    env.emitTabUpdated(103, { groupId: 5 });
    await vi.advanceTimersByTimeAsync(50);
    expect(env.updateSessionRules).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(60);
    await vi.waitFor(() => expect(env.updateSessionRules).toHaveBeenCalledTimes(1));
    expect(env.sessionRules[0].condition.tabIds).toEqual([101, 102]);
  });

  it('applies and mirrors chunked sync storage.onChanged updates in background.ts', async () => {
    const env = createBackgroundHarness(createState('local-initial'));
    await import('../background');

    const remoteState = createState('remote-synced');
    remoteState.syncEnabled = true;
    const envelope = { version: 2 as const, sourceId: 'other-chrome', state: remoteState };
    const chunks = splitSyncChunks(JSON.stringify(envelope), 80);
    expect(chunks.length).toBeGreaterThan(1);

    const meta = {
      version: 2,
      chunked: true,
      chunkCount: chunks.length,
      sourceId: 'other-chrome',
    };
    env.syncStore[HEADER_STATE_SYNC_META_KEY] = meta;
    const changes: Record<string, chrome.storage.StorageChange> = {
      [HEADER_STATE_SYNC_META_KEY]: { newValue: meta },
    };
    chunks.forEach((chunk, index) => {
      const key = getSyncChunkKey(index);
      env.syncStore[key] = chunk;
      changes[key] = { newValue: chunk };
    });

    env.emitStorageChanged(changes, 'sync');

    await vi.waitFor(() => expect(env.updateDynamicRules).toHaveBeenCalledTimes(1));
    expect(env.dynamicRules[0].action.requestHeaders).toEqual([
      { header: 'X-Debug', operation: 'set', value: 'remote-synced' },
    ]);
    await vi.waitFor(() =>
      expect((env.localStore[HEADER_STATE_STORAGE_KEY] as { state: HeaderState }).state).toEqual(
        remoteState,
      ),
    );
  });
});

function createMockPort(name: string) {
  const disconnectListeners = new Set<() => void>();
  const port: EditorPortLike = {
    name,
    onDisconnect: {
      addListener: (fn) => {
        disconnectListeners.add(fn);
      },
    },
  };
  return {
    port,
    disconnect: () => {
      disconnectListeners.forEach((fn) => fn());
    },
  };
}

function createBackgroundHarness(initialState: HeaderState) {
  const localStore: Record<string, unknown> = {
    [HEADER_STATE_STORAGE_KEY]: { version: 2, state: initialState },
  };
  const syncStore: Record<string, unknown> = {};
  const dynamicRules: chrome.declarativeNetRequest.Rule[] = [];
  const sessionRules: chrome.declarativeNetRequest.Rule[] = [];

  const connectListeners: Array<(port: EditorPortLike) => void> = [];
  const installedListeners: Array<() => void> = [];
  const messageListeners: Array<
    (message: unknown, sender: unknown, sendResponse: (res: unknown) => void) => boolean
  > = [];
  const storageListeners: Array<
    (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => void
  > = [];
  const tabCreatedListeners: Array<() => void> = [];
  const tabRemovedListeners: Array<() => void> = [];
  const tabUpdatedListeners: Array<(tabId: number, changeInfo: chrome.tabs.OnUpdatedInfo) => void> =
    [];

  const localGet = vi.fn(async (keys: string | string[]) => {
    const list = Array.isArray(keys) ? keys : [keys];
    return Object.fromEntries(list.map((key) => [key, localStore[key]]));
  });
  const updateDynamicRules = vi.fn(
    async (options: chrome.declarativeNetRequest.UpdateRuleOptions) => {
      const removed = new Set(options.removeRuleIds || []);
      const kept = dynamicRules.filter((rule) => !removed.has(rule.id));
      dynamicRules.splice(0, dynamicRules.length, ...kept, ...(options.addRules || []));
    },
  );
  const updateSessionRules = vi.fn(
    async (options: chrome.declarativeNetRequest.UpdateRuleOptions) => {
      const removed = new Set(options.removeRuleIds || []);
      const kept = sessionRules.filter((rule) => !removed.has(rule.id));
      sessionRules.splice(0, sessionRules.length, ...kept, ...(options.addRules || []));
    },
  );
  const tabsQuery = vi.fn().mockResolvedValue([]);

  vi.stubGlobal('chrome', {
    runtime: {
      onConnect: { addListener: vi.fn((fn) => connectListeners.push(fn)) },
      onInstalled: { addListener: vi.fn((fn) => installedListeners.push(fn)) },
      onStartup: { addListener: vi.fn() },
      onMessage: { addListener: vi.fn((fn) => messageListeners.push(fn)) },
    },
    alarms: {
      onAlarm: { addListener: vi.fn() },
      clear: vi.fn().mockResolvedValue(true),
      create: vi.fn().mockResolvedValue(undefined),
    },
    tabs: {
      onCreated: { addListener: vi.fn((fn) => tabCreatedListeners.push(fn)) },
      onRemoved: { addListener: vi.fn((fn) => tabRemovedListeners.push(fn)) },
      onAttached: { addListener: vi.fn() },
      onDetached: { addListener: vi.fn() },
      onUpdated: { addListener: vi.fn((fn) => tabUpdatedListeners.push(fn)) },
      query: tabsQuery,
    },
    declarativeNetRequest: {
      getDynamicRules: vi.fn(async () => [...dynamicRules]),
      updateDynamicRules,
      getSessionRules: vi.fn(async () => [...sessionRules]),
      updateSessionRules,
      isRegexSupported: vi.fn().mockResolvedValue({ isSupported: true }),
    },
    action: {
      setBadgeText: vi.fn().mockResolvedValue(undefined),
      setBadgeBackgroundColor: vi.fn().mockResolvedValue(undefined),
    },
    storage: {
      local: {
        get: localGet,
        set: vi.fn(async (items: Record<string, unknown>) => {
          Object.assign(localStore, items);
        }),
        remove: vi.fn(async (keys: string | string[]) => {
          const list = Array.isArray(keys) ? keys : [keys];
          for (const key of list) delete localStore[key];
        }),
      },
      sync: {
        get: vi.fn(async (keys: string | string[]) => {
          const list = Array.isArray(keys) ? keys : [keys];
          return Object.fromEntries(list.map((key) => [key, syncStore[key]]));
        }),
        set: vi.fn(async (items: Record<string, unknown>) => {
          Object.assign(syncStore, items);
        }),
        remove: vi.fn(async (keys: string | string[]) => {
          const list = Array.isArray(keys) ? keys : [keys];
          for (const key of list) delete syncStore[key];
        }),
      },
      onChanged: {
        addListener: vi.fn((fn) => storageListeners.push(fn)),
        removeListener: vi.fn(),
      },
    },
  });

  return {
    localStore,
    syncStore,
    dynamicRules,
    sessionRules,
    localGet,
    updateDynamicRules,
    updateSessionRules,
    tabsQuery,
    emitConnect: (port: EditorPortLike) => connectListeners.forEach((fn) => fn(port)),
    emitInstalled: () => installedListeners.forEach((fn) => fn()),
    emitStorageChanged: (changes: Record<string, chrome.storage.StorageChange>, areaName: string) =>
      storageListeners.forEach((fn) => fn(changes, areaName)),
    emitTabCreated: () => tabCreatedListeners.forEach((fn) => fn()),
    emitTabRemoved: () => tabRemovedListeners.forEach((fn) => fn()),
    emitTabUpdated: (tabId: number, changeInfo: chrome.tabs.OnUpdatedInfo) =>
      tabUpdatedListeners.forEach((fn) => fn(tabId, changeInfo)),
    sendMessage: (message: unknown) =>
      new Promise((resolve) => {
        messageListeners.forEach((fn) => fn(message, {}, resolve));
      }),
  };
}

async function flushMicrotasks() {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
  }
}

function createDraft(value: string): HeaderDraft {
  return { sourceId: 'popup-1', state: createState(value) };
}

function createState(value: string): HeaderState {
  return {
    activeGroupId: 'g1',
    groups: [
      {
        id: 'g1',
        name: 'Profile',
        enabled: true,
        requestHeaders: [{ id: 'h1', enabled: true, name: 'X-Debug', value, operation: 'set' }],
        responseHeaders: [],
        filters: [],
        redirects: [],
        resourceTypes: ['xmlhttprequest'],
      },
    ],
  };
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((nextResolve) => {
    resolve = nextResolve;
  });

  return { promise, resolve };
}
