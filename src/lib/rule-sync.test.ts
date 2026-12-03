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

  it('uses the actual compiled DNR rule count for the badge', async () => {
    const state = createState('X-Multi');
    state.groups[0].filters = [
      { id: 'f1', enabled: true, pattern: 'alpha', matchType: 'contains' },
      { id: 'f2', enabled: true, pattern: 'beta', matchType: 'contains' },
    ];
    const setBadgeText = vi.fn().mockResolvedValue(undefined);
    const synchronize = createRuleSynchronizer({
      loadState: vi.fn().mockResolvedValue(state),
      getDynamicRules: vi.fn().mockResolvedValue([]),
      updateDynamicRules: vi.fn().mockResolvedValue(undefined),
      setBadgeText,
      setBadgeBackgroundColor: vi.fn().mockResolvedValue(undefined),
    });

    const result = await synchronize();

    expect(result.ruleCount).toBe(2);
    expect(setBadgeText).toHaveBeenCalledWith({ text: '2' });
  });

  it('routes browser-scoped rules through the session rules API', async () => {
    const state = createState('X-Tab');
    state.groups[0].browserFilters = [
      { id: 'scope-1', enabled: true, type: 'tab', scopeId: 42, label: 'Tab 42' },
    ];
    const updateDynamicRules = vi.fn().mockResolvedValue(undefined);
    const updateSessionRules = vi.fn().mockResolvedValue(undefined);
    const synchronize = createRuleSynchronizer({
      loadState: vi.fn().mockResolvedValue(state),
      getDynamicRules: vi.fn().mockResolvedValue([]),
      updateDynamicRules,
      getSessionRules: vi.fn().mockResolvedValue([]),
      updateSessionRules,
      setBadgeText: vi.fn().mockResolvedValue(undefined),
      setBadgeBackgroundColor: vi.fn().mockResolvedValue(undefined),
    });

    await synchronize();

    expect(updateDynamicRules).not.toHaveBeenCalled();
    expect(updateSessionRules.mock.calls[0][0].addRules[0].condition.tabIds).toEqual([42]);
  });

  it('skips updateDynamicRules, updateSessionRules, and redundant badge updates when rules are unchanged', async () => {
    const state = createState('X-Same');
    const dynamicStore: chrome.declarativeNetRequest.Rule[] = [];
    const sessionStore: chrome.declarativeNetRequest.Rule[] = [];
    const updateDynamicRules = vi.fn(
      async (options: chrome.declarativeNetRequest.UpdateRuleOptions) => {
        const removed = new Set(options.removeRuleIds || []);
        const kept = dynamicStore.filter((rule) => !removed.has(rule.id));
        dynamicStore.splice(0, dynamicStore.length, ...kept, ...(options.addRules || []));
      },
    );
    const updateSessionRules = vi.fn(
      async (options: chrome.declarativeNetRequest.UpdateRuleOptions) => {
        const removed = new Set(options.removeRuleIds || []);
        const kept = sessionStore.filter((rule) => !removed.has(rule.id));
        sessionStore.splice(0, sessionStore.length, ...kept, ...(options.addRules || []));
      },
    );
    const setBadgeText = vi.fn().mockResolvedValue(undefined);
    const setBadgeBackgroundColor = vi.fn().mockResolvedValue(undefined);
    const synchronize = createRuleSynchronizer({
      loadState: vi.fn().mockResolvedValue(state),
      getDynamicRules: vi.fn(async () => [...dynamicStore]),
      updateDynamicRules,
      getSessionRules: vi.fn(async () => [...sessionStore]),
      updateSessionRules,
      setBadgeText,
      setBadgeBackgroundColor,
    });

    await synchronize();
    await synchronize();
    await synchronize();

    expect(updateDynamicRules).toHaveBeenCalledTimes(1);
    expect(updateSessionRules).not.toHaveBeenCalled();
    expect(setBadgeText).toHaveBeenCalledTimes(1);
    expect(setBadgeBackgroundColor).toHaveBeenCalledTimes(1);
  });

  it('removes stale dynamic rules when switching to session-only rules and updates badge on count change', async () => {
    const dynamicState = createState('X-Global');
    const sessionState = createState('X-Scoped');
    sessionState.groups[0].browserFilters = [
      { id: 'scope-1', enabled: true, type: 'tab', scopeId: 9, label: 'Tab 9' },
    ];
    const dynamicStore: chrome.declarativeNetRequest.Rule[] = [];
    const sessionStore: chrome.declarativeNetRequest.Rule[] = [];
    const updateDynamicRules = vi.fn(
      async (options: chrome.declarativeNetRequest.UpdateRuleOptions) => {
        const removed = new Set(options.removeRuleIds || []);
        const kept = dynamicStore.filter((rule) => !removed.has(rule.id));
        dynamicStore.splice(0, dynamicStore.length, ...kept, ...(options.addRules || []));
      },
    );
    const updateSessionRules = vi.fn(
      async (options: chrome.declarativeNetRequest.UpdateRuleOptions) => {
        const removed = new Set(options.removeRuleIds || []);
        const kept = sessionStore.filter((rule) => !removed.has(rule.id));
        sessionStore.splice(0, sessionStore.length, ...kept, ...(options.addRules || []));
      },
    );
    const setBadgeText = vi.fn().mockResolvedValue(undefined);
    const synchronize = createRuleSynchronizer({
      loadState: vi.fn().mockResolvedValue(dynamicState),
      getDynamicRules: vi.fn(async () => [...dynamicStore]),
      updateDynamicRules,
      getSessionRules: vi.fn(async () => [...sessionStore]),
      updateSessionRules,
      setBadgeText,
      setBadgeBackgroundColor: vi.fn().mockResolvedValue(undefined),
    });

    await synchronize(dynamicState);
    await synchronize(sessionState);

    expect(updateDynamicRules).toHaveBeenCalledTimes(2);
    expect(updateDynamicRules.mock.calls[1][0]).toEqual({ removeRuleIds: [1], addRules: [] });
    expect(updateSessionRules).toHaveBeenCalledTimes(1);
    expect(sessionStore).toHaveLength(1);
    // Rule count stayed 1 so badge text should not be rewritten unnecessarily
    expect(setBadgeText).toHaveBeenCalledTimes(1);

    // Disable all rules -> badge text clears
    const disabledState = createState('X-Disabled');
    disabledState.groups[0].enabled = false;
    await synchronize(disabledState);
    expect(setBadgeText).toHaveBeenCalledTimes(2);
    expect(setBadgeText).toHaveBeenLastCalledWith({ text: '' });
  });

  it('applies resolved regex chunks from resolveContext and updates the badge count', async () => {
    const state = createState('X-Regex');
    state.groups[0].filters = [
      { id: 'f1', enabled: true, pattern: '^https://a\\.example/', matchType: 'regex' },
      { id: 'f2', enabled: true, pattern: '^https://b\\.example/', matchType: 'regex' },
      { id: 'f3', enabled: true, pattern: '^https://c\\.example/', matchType: 'regex' },
    ];
    const updateDynamicRules = vi.fn().mockResolvedValue(undefined);
    const setBadgeText = vi.fn().mockResolvedValue(undefined);
    const synchronize = createRuleSynchronizer({
      loadState: vi.fn().mockResolvedValue(state),
      getDynamicRules: vi.fn().mockResolvedValue([]),
      updateDynamicRules,
      setBadgeText,
      setBadgeBackgroundColor: vi.fn().mockResolvedValue(undefined),
      resolveContext: async () => ({
        regexFiltersByGroup: {
          g1: ['(?:^https://a\\.example/)|(?:^https://b\\.example/)', '^https://c\\.example/'],
        },
      }),
    });

    const result = await synchronize();

    expect(result.ruleCount).toBe(2);
    expect(setBadgeText).toHaveBeenCalledWith({ text: '2' });
    expect(
      updateDynamicRules.mock.calls[0][0].addRules.map(
        (rule: chrome.declarativeNetRequest.Rule) => rule.condition.regexFilter,
      ),
    ).toEqual(['(?:^https://a\\.example/)|(?:^https://b\\.example/)', '^https://c\\.example/']);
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
