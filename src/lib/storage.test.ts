import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_RESOURCE_TYPES } from './resource-types';
import { normalizeHeaderState, saveHeaderState, subscribeHeaderState } from './storage';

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
});

describe('subscribeHeaderState', () => {
  it('emits normalized state and source only for local changes to the extension storage key', () => {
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

    expect(listener).toHaveBeenCalledOnce();
    expect(listener).toHaveBeenCalledWith(storedState, { sourceId: 'editor-2' });
  });

  it('removes its Chrome storage listener during cleanup', () => {
    const { addedListener, removeListener } = stubChromeStorageChanges();

    const unsubscribe = subscribeHeaderState(vi.fn());
    unsubscribe();

    expect(removeListener).toHaveBeenCalledWith(addedListener());
  });
});

describe('saveHeaderState', () => {
  it('writes a source-aware envelope before asking the background worker to refresh rules', async () => {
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
      mHeaderState: { version: 1, sourceId: 'editor-1', state },
    });
    expect(sendMessage).toHaveBeenCalledWith({ type: 'M_HEADER_REFRESH_RULES' });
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
