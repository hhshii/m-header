import { describe, expect, it, vi } from 'vitest';
import { createDraftPromoter } from './draft-sync';
import type { HeaderDraft } from './storage';
import type { HeaderState } from './types';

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
