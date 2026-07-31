import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDebouncedSaver } from './debounced-save';
import { DEFAULT_RESOURCE_TYPES } from './resource-types';
import { normalizeHeaderState, persistHeaderDraft, saveHeaderState } from './storage';
import type { HeaderState } from './types';

describe('header edit save flow', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('applies rules before persisting the final coalesced edit', async () => {
    const set = vi.fn().mockResolvedValue(undefined);
    const sendMessage = vi.fn().mockResolvedValue({ ok: true, ruleCount: 1 });
    vi.stubGlobal('chrome', {
      storage: { local: { set } },
      runtime: { sendMessage },
    });
    const saver = createDebouncedSaver<HeaderState>({
      delayMs: 450,
      save: async (state) => saveHeaderState(state, { sourceId: 'editor-test' }),
    });
    const finalState = normalizeHeaderState(createState('final'));

    saver.schedule(createState('draft'));
    saver.schedule(createState('final'));
    await vi.advanceTimersByTimeAsync(450);
    await saver.flush();

    expect(sendMessage.mock.invocationCallOrder[0]).toBeLessThan(set.mock.invocationCallOrder[0]);
    expect(set).toHaveBeenCalledOnce();
    expect(set).toHaveBeenCalledWith({
      mHeaderState: {
        version: 2,
        sourceId: 'editor-test',
        state: finalState,
      },
    });
    expect(sendMessage).toHaveBeenCalledOnce();
    expect(sendMessage).toHaveBeenCalledWith({
      type: 'M_HEADER_APPLY_STATE',
      state: finalState,
    });
  });

  it('keeps the latest popup edit in durable draft storage before debounce fires', async () => {
    const set = vi.fn().mockResolvedValue(undefined);
    const sendMessage = vi.fn().mockResolvedValue({ ok: true, ruleCount: 1 });
    vi.stubGlobal('chrome', {
      storage: { local: { set } },
      runtime: { sendMessage },
    });
    const saver = createDebouncedSaver<HeaderState>({
      delayMs: 450,
      onSchedule: (state) => persistHeaderDraft(state, { sourceId: 'popup-closing' }),
      save: async (state) => saveHeaderState(state, { sourceId: 'popup-closing' }),
    });

    saver.schedule(createState('last character'));
    await vi.waitFor(() =>
      expect(set).toHaveBeenCalledWith({
        mHeaderDraft: {
          version: 2,
          sourceId: 'popup-closing',
          state: createState('last character'),
        },
      }),
    );

    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('does not persist a stale draft after an external editor wins', async () => {
    const set = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('chrome', {
      storage: { local: { set } },
      runtime: { sendMessage: vi.fn().mockResolvedValue({ ok: true, ruleCount: 1 }) },
    });
    const saver = createDebouncedSaver<HeaderState>({
      delayMs: 450,
      save: async (state) => saveHeaderState(state, { sourceId: 'editor-test' }),
    });

    saver.schedule(createState('stale local draft'));
    saver.cancelPending();
    await vi.advanceTimersByTimeAsync(450);
    await saver.flush();

    expect(set).not.toHaveBeenCalled();
  });

  it('surfaces the DNR failure and does not persist an invalid draft', async () => {
    const onStatus = vi.fn();
    const set = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('chrome', {
      storage: { local: { set } },
      runtime: {
        sendMessage: vi.fn().mockResolvedValue({
          ok: false,
          ruleCount: 0,
          error: 'Rule 1 has an invalid URL filter',
        }),
      },
    });
    const saver = createDebouncedSaver<HeaderState>({
      delayMs: 450,
      save: async (state) => saveHeaderState(state, { sourceId: 'editor-test' }),
      onStatus,
    });

    saver.schedule(createState('invalid'));
    await saver.flush();

    expect(onStatus).toHaveBeenLastCalledWith('error', 'Rule 1 has an invalid URL filter');
    expect(set).not.toHaveBeenCalled();
  });

  it('rolls active rules back when persistence fails', async () => {
    const previous = normalizeHeaderState(createState('previous'));
    const sendMessage = vi.fn().mockResolvedValue({ ok: true, ruleCount: 1 });
    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: vi.fn().mockResolvedValue({
            mHeaderState: { version: 2, state: previous },
          }),
          set: vi.fn().mockRejectedValue(new Error('QUOTA_BYTES exceeded')),
        },
      },
      runtime: { sendMessage },
    });

    const result = await saveHeaderState(createState('next'));

    expect(result).toMatchObject({
      ok: false,
      error: expect.stringContaining('rolled back'),
    });
    expect(sendMessage).toHaveBeenLastCalledWith({
      type: 'M_HEADER_APPLY_STATE',
      state: previous,
    });
  });

  it('removes stale synced data when browser sync is disabled', async () => {
    const remove = vi.fn().mockResolvedValue(undefined);
    const set = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('chrome', {
      storage: {
        local: { set },
        sync: { remove },
      },
      runtime: {
        sendMessage: vi.fn().mockResolvedValue({ ok: true, ruleCount: 1 }),
      },
    });

    await saveHeaderState({ ...createState('local only'), syncEnabled: false });

    expect(remove).toHaveBeenCalledWith('mHeaderState');
    expect(set).toHaveBeenCalledOnce();
  });
});

function createState(value: string): HeaderState {
  return {
    activeGroupId: 'g1',
    groups: [
      {
        id: 'g1',
        name: 'Profile 1',
        enabled: true,
        requestHeaders: [
          {
            id: 'h1',
            enabled: true,
            name: 'X-Debug',
            value,
            operation: 'set',
          },
        ],
        responseHeaders: [],
        filters: [],
        redirects: [],
        resourceTypes: DEFAULT_RESOURCE_TYPES,
      },
    ],
  };
}
