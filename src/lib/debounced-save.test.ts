import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDebouncedSaver } from './debounced-save';

describe('createDebouncedSaver', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('saves only the latest value after the editing delay', async () => {
    const save = vi.fn().mockResolvedValue({ ok: true });
    const saver = createDebouncedSaver({ delayMs: 450, save });

    saver.schedule('first');
    await vi.advanceTimersByTimeAsync(250);
    saver.schedule('latest');
    await vi.advanceTimersByTimeAsync(449);

    expect(save).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    await saver.flush();

    expect(save).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledWith('latest');
  });

  it('persists every scheduled draft immediately without waiting for the save delay', async () => {
    const save = vi.fn().mockResolvedValue({ ok: true });
    const persistDraft = vi.fn().mockResolvedValue(undefined);
    const saver = createDebouncedSaver({
      delayMs: 450,
      save,
      onSchedule: persistDraft,
    });

    saver.schedule('unfinished row');
    await vi.waitFor(() => expect(persistDraft).toHaveBeenCalledWith('unfinished row'));

    expect(save).not.toHaveBeenCalled();
  });

  it('reports pending, saving, and saved as persistence progresses', async () => {
    const release = deferred<{ ok: boolean }>();
    const onStatus = vi.fn();
    const saver = createDebouncedSaver({
      delayMs: 450,
      save: vi.fn().mockReturnValue(release.promise),
      onStatus,
    });

    saver.schedule('draft');
    expect(onStatus).toHaveBeenLastCalledWith('pending', undefined);

    await vi.advanceTimersByTimeAsync(450);
    expect(onStatus).toHaveBeenLastCalledWith('saving', undefined);

    release.resolve({ ok: true });
    await saver.flush();

    expect(onStatus.mock.calls.map(([status]) => status)).toEqual(['pending', 'saving', 'saved']);
  });

  it('serializes an edit that becomes ready while an earlier save is in flight', async () => {
    const releaseFirst = deferred<{ ok: boolean }>();
    const save = vi
      .fn<(value: string) => Promise<{ ok: boolean }>>()
      .mockReturnValueOnce(releaseFirst.promise)
      .mockResolvedValueOnce({ ok: true });
    const saver = createDebouncedSaver({ delayMs: 450, save });

    saver.schedule('first');
    await vi.advanceTimersByTimeAsync(450);
    saver.schedule('latest');
    await vi.advanceTimersByTimeAsync(450);

    expect(save).toHaveBeenCalledTimes(1);

    releaseFirst.resolve({ ok: true });
    await saver.flush();

    expect(save.mock.calls.map(([value]) => value)).toEqual(['first', 'latest']);
  });

  it('flushes a pending edit immediately when the page is leaving', async () => {
    const save = vi.fn().mockResolvedValue({ ok: true });
    const saver = createDebouncedSaver({ delayMs: 450, save });

    saver.schedule('last edit');
    await saver.flush();

    expect(save).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledWith('last edit');
  });

  it('cancels a pending local edit when a newer external state arrives', async () => {
    const save = vi.fn().mockResolvedValue({ ok: true });
    const saver = createDebouncedSaver({ delayMs: 450, save });

    saver.schedule('stale local edit');
    saver.cancelPending();
    await vi.advanceTimersByTimeAsync(450);
    await saver.flush();

    expect(save).not.toHaveBeenCalled();
  });

  it('remains reusable after a StrictMode-style lifecycle cleanup', async () => {
    const save = vi.fn().mockResolvedValue({ ok: true });
    const saver = createDebouncedSaver({ delayMs: 450, save });

    await saver.dispose();
    saver.schedule('after remount');
    await saver.flush();

    expect(save).toHaveBeenCalledWith('after remount');
  });

  it('recovers after a failed save and persists the next edit', async () => {
    const onStatus = vi.fn();
    const save = vi
      .fn()
      .mockRejectedValueOnce(new Error('Extension context invalidated'))
      .mockResolvedValueOnce({ ok: true });
    const saver = createDebouncedSaver({ delayMs: 450, save, onStatus });

    saver.schedule('failed');
    await saver.flush();
    expect(onStatus).toHaveBeenLastCalledWith('error', 'Extension context invalidated');

    saver.schedule('recovered');
    await saver.flush();

    expect(save.mock.calls.map(([value]) => value)).toEqual(['failed', 'recovered']);
    expect(onStatus).toHaveBeenLastCalledWith('saved', undefined);
  });

  it('reports the reason returned by a failed save', async () => {
    const onStatus = vi.fn();
    const saver = createDebouncedSaver({
      delayMs: 450,
      save: vi.fn().mockResolvedValue({
        ok: false,
        error: 'Rule 1 has an invalid URL filter',
      }),
      onStatus,
    });

    saver.schedule('invalid rule');
    await saver.flush();

    expect(onStatus).toHaveBeenLastCalledWith('error', 'Rule 1 has an invalid URL filter');
  });

  it('retries the last failed value without requiring another edit', async () => {
    const save = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, error: 'Service worker unavailable' })
      .mockResolvedValueOnce({ ok: true });
    const onStatus = vi.fn();
    const saver = createDebouncedSaver({ delayMs: 450, save, onStatus });

    saver.schedule('important draft');
    await saver.flush();
    await saver.retry();

    expect(save.mock.calls.map(([value]) => value)).toEqual(['important draft', 'important draft']);
    expect(onStatus).toHaveBeenLastCalledWith('saved', undefined);
  });
});

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((nextResolve) => {
    resolve = nextResolve;
  });

  return { promise, resolve };
}
