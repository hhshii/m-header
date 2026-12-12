import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDebouncedSaver } from './debounced-save';
import {
  applyAndPersistHeaderState,
  normalizeHeaderState,
  persistHeaderDraft,
  saveHeaderState,
} from './storage';
import { deferred, hdr, mkState } from './test-helpers';
import type { HeaderState } from './types';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const edit = (v: string) => mkState({ requestHeaders: [hdr('X-Debug', v)] });

describe('createDebouncedSaver', () => {
  it('never retries a superseded edit or reports its late draft failure', async () => {
    const gate = deferred<void>();
    const save = vi.fn().mockResolvedValueOnce({ ok: false }).mockResolvedValue({ ok: true });
    const onStatus = vi.fn();
    const saver = createDebouncedSaver<string>({
      delayMs: 450,
      save,
      onStatus,
      onSchedule: async (value) => {
        if (value === 'old') {
          await gate.promise;
          throw new Error('late failure');
        }
      },
    });
    saver.schedule('old');
    await saver.flush();
    saver.schedule('new');
    await saver.retry();
    await saver.flush();
    gate.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(save.mock.calls.map(([value]) => value)).toEqual(['old', 'new']);
    expect(onStatus).toHaveBeenLastCalledWith('saved', undefined);
  });

  it('forgets an in-flight failure after cancelling to accept an external edit', async () => {
    const gate = deferred<{ ok: boolean }>();
    const save = vi.fn().mockReturnValue(gate.promise);
    const onStatus = vi.fn();
    const saver = createDebouncedSaver<string>({ delayMs: 450, save, onStatus });
    saver.schedule('old');
    const flushing = saver.flush();
    saver.cancelPending();
    gate.resolve({ ok: false });
    await flushing;
    await saver.retry();
    expect(save).toHaveBeenCalledOnce();
    expect(onStatus).not.toHaveBeenCalledWith('error', expect.any(String));
  });

  it('coalesces edits, persists drafts, cancels, disposes, serializes in-flight saves, and retries errors', async () => {
    const save = vi.fn().mockResolvedValue({ ok: true });
    const onSchedule = vi.fn().mockResolvedValue(undefined);
    const saver = createDebouncedSaver({ delayMs: 450, save, onSchedule });
    saver.schedule('first');
    await vi.waitFor(() => expect(onSchedule).toHaveBeenCalledWith('first'));
    await vi.advanceTimersByTimeAsync(250);
    saver.schedule('latest');
    await vi.advanceTimersByTimeAsync(449);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await saver.flush();
    expect(save).toHaveBeenCalledExactlyOnceWith('latest');

    saver.schedule('stale');
    saver.cancelPending();
    await vi.advanceTimersByTimeAsync(450);
    await saver.flush();
    expect(save).toHaveBeenCalledOnce();

    await saver.dispose();
    saver.schedule('after remount');
    await saver.flush();
    expect(save).toHaveBeenLastCalledWith('after remount');

    const gate = deferred<{ ok: boolean }>();
    const onStatus = vi.fn();
    const serSave = vi
      .fn()
      .mockReturnValueOnce(gate.promise)
      .mockResolvedValueOnce({ ok: true })
      .mockRejectedValueOnce(new Error('Extension context invalidated'))
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: false, error: 'Rule 1 has an invalid URL filter' })
      .mockResolvedValueOnce({ ok: true });
    const s2 = createDebouncedSaver({ delayMs: 450, save: serSave, onStatus });
    s2.schedule('a');
    expect(onStatus).toHaveBeenLastCalledWith('pending', undefined);
    await vi.advanceTimersByTimeAsync(450);
    expect(onStatus).toHaveBeenLastCalledWith('saving', undefined);
    s2.schedule('b');
    await vi.advanceTimersByTimeAsync(450);
    expect(serSave).toHaveBeenCalledTimes(1);
    gate.resolve({ ok: true });
    await s2.flush();
    expect(serSave.mock.calls.map(([v]) => v)).toEqual(['a', 'b']);
    expect(onStatus).toHaveBeenLastCalledWith('saved', undefined);

    s2.schedule('fail');
    await s2.flush();
    expect(onStatus).toHaveBeenLastCalledWith('error', 'Extension context invalidated');
    s2.schedule('ok');
    await s2.flush();
    expect(onStatus).toHaveBeenLastCalledWith('saved', undefined);

    s2.schedule('retry-me');
    await s2.flush();
    expect(onStatus).toHaveBeenLastCalledWith('error', 'Rule 1 has an invalid URL filter');
    await s2.retry();
    expect(serSave.mock.calls.slice(-2).map(([v]) => v)).toEqual(['retry-me', 'retry-me']);
    expect(onStatus).toHaveBeenLastCalledWith('saved', undefined);
  });
});

describe('header edit save flow', () => {
  const stubSave = (
    sendResult: unknown = { ok: true, ruleCount: 1 },
    localExtra: Record<string, unknown> = {},
    sync?: Record<string, unknown>,
  ) => {
    const set = vi.fn().mockResolvedValue(undefined);
    const apply = vi.fn().mockResolvedValue(sendResult);
    const sendMessage = vi.fn(({ state, sourceId }) =>
      applyAndPersistHeaderState(state, { sourceId }, apply),
    );
    vi.stubGlobal('chrome', {
      storage: { local: { set, ...localExtra }, ...(sync ? { sync } : {}) },
      runtime: { sendMessage },
    });
    return { set, sendMessage, apply };
  };

  it('applies before persisting, keeps drafts, skips cancelled edits, surfaces DNR errors, rolls back, and clears sync', async () => {
    const s1 = stubSave();
    const saver = createDebouncedSaver<HeaderState>({
      delayMs: 450,
      save: (s) => saveHeaderState(s, { sourceId: 'editor-test' }),
    });
    const finalState = normalizeHeaderState(edit('final'));
    saver.schedule(edit('draft'));
    saver.schedule(edit('final'));
    await vi.advanceTimersByTimeAsync(450);
    await saver.flush();
    expect(s1.apply.mock.invocationCallOrder[0]).toBeLessThan(s1.set.mock.invocationCallOrder[0]);
    expect(s1.set).toHaveBeenCalledWith({
      mHeaderState: { version: 2, sourceId: 'editor-test', state: finalState },
    });

    const s2 = stubSave();
    const dSaver = createDebouncedSaver<HeaderState>({
      delayMs: 450,
      onSchedule: (s) => persistHeaderDraft(s, { sourceId: 'popup-closing' }),
      save: (s) => saveHeaderState(s, { sourceId: 'popup-closing' }),
    });
    dSaver.schedule(edit('last'));
    await vi.waitFor(() =>
      expect(s2.set).toHaveBeenCalledWith({
        mHeaderDraft: { version: 2, sourceId: 'popup-closing', state: edit('last') },
      }),
    );
    dSaver.cancelPending();
    await vi.advanceTimersByTimeAsync(450);
    await dSaver.flush();
    expect(s2.sendMessage).not.toHaveBeenCalled();

    const onStatus = vi.fn();
    const s3 = stubSave({ ok: false, ruleCount: 0, error: 'Rule 1 has an invalid URL filter' });
    const errSaver = createDebouncedSaver<HeaderState>({
      delayMs: 450,
      save: (s) => saveHeaderState(s, { sourceId: 'editor-test' }),
      onStatus,
    });
    errSaver.schedule(edit('invalid'));
    await errSaver.flush();
    expect(onStatus).toHaveBeenLastCalledWith('error', 'Rule 1 has an invalid URL filter');
    expect(s3.set).not.toHaveBeenCalled();

    const prev = normalizeHeaderState(edit('previous'));
    const s4 = stubSave(
      { ok: true, ruleCount: 1 },
      {
        get: vi.fn().mockResolvedValue({ mHeaderState: { version: 2, state: prev } }),
        set: vi.fn().mockRejectedValue(new Error('QUOTA_BYTES exceeded')),
      },
    );
    expect(await saveHeaderState(edit('next'))).toMatchObject({
      ok: false,
      error: expect.stringContaining('rolled back'),
    });
    expect(s4.apply).toHaveBeenLastCalledWith(prev);

    const remove = vi.fn().mockResolvedValue(undefined);
    const s5 = stubSave({ ok: true, ruleCount: 1 }, {}, { remove });
    await saveHeaderState({ ...edit('local only'), syncEnabled: false });
    expect(remove).toHaveBeenCalledWith('mHeaderState');
    expect(s5.set).toHaveBeenCalledOnce();
  });
});
