import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDebouncedSaver } from './debounced-save';
import { DEFAULT_RESOURCE_TYPES } from './resource-types';
import { saveHeaderState } from './storage';
import type { HeaderState } from './types';

describe('header edit save flow', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('coalesces rapid edits before storage and the DNR refresh message', async () => {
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

    saver.schedule(createState('draft'));
    saver.schedule(createState('final'));
    await vi.advanceTimersByTimeAsync(450);
    await saver.flush();

    expect(set).toHaveBeenCalledOnce();
    expect(set).toHaveBeenCalledWith({
      mHeaderState: {
        version: 1,
        sourceId: 'editor-test',
        state: createState('final'),
      },
    });
    expect(sendMessage).toHaveBeenCalledOnce();
    expect(sendMessage).toHaveBeenCalledWith({ type: 'M_HEADER_REFRESH_RULES' });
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

  it('surfaces the DNR refresh failure reason after persisting the draft', async () => {
    const onStatus = vi.fn();
    vi.stubGlobal('chrome', {
      storage: { local: { set: vi.fn().mockResolvedValue(undefined) } },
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
