import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_RESOURCE_TYPES } from './resource-types';
import { createRuleSynchronizer } from './rule-sync';
import type { HeaderState } from './types';

describe('createRuleSynchronizer', () => {
  it('serializes refreshes so an older DNR update cannot finish after a newer one', async () => {
    const firstState = createState('X-First');
    const secondState = createState('X-Second');
    const releaseFirstUpdate = deferred<void>();
    const updateDynamicRules = vi
      .fn<(options: chrome.declarativeNetRequest.UpdateRuleOptions) => Promise<void>>()
      .mockImplementationOnce(() => releaseFirstUpdate.promise)
      .mockResolvedValueOnce();
    const synchronize = createRuleSynchronizer({
      loadState: vi.fn().mockResolvedValueOnce(firstState).mockResolvedValueOnce(secondState),
      getDynamicRules: vi.fn().mockResolvedValue([]),
      updateDynamicRules,
      setBadgeText: vi.fn().mockResolvedValue(undefined),
      setBadgeBackgroundColor: vi.fn().mockResolvedValue(undefined),
    });

    const firstRefresh = synchronize();
    const secondRefresh = synchronize();
    await vi.waitFor(() => expect(updateDynamicRules).toHaveBeenCalledTimes(1));

    releaseFirstUpdate.resolve();
    await Promise.all([firstRefresh, secondRefresh]);

    expect(updateDynamicRules).toHaveBeenCalledTimes(2);
    expect(updateDynamicRules.mock.calls[1][0].addRules?.[0].action.requestHeaders).toEqual([
      { header: 'X-Second', operation: 'set', value: 'yes' },
    ]);
  });
});

function createState(headerName: string): HeaderState {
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
            name: headerName,
            value: 'yes',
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

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((nextResolve) => {
    resolve = nextResolve;
  });

  return { promise, resolve };
}
