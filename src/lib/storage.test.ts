import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_RESOURCE_TYPES } from './resource-types';
import {
  loadHeaderDraft,
  normalizeHeaderState,
  persistHeaderDraft,
  saveHeaderState,
  subscribeHeaderState,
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
