import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createDraftPromoter,
  createEditorPortGate,
  createRuleSynchronizer,
  EDITOR_PORT_NAME,
  type EditorPortLike,
} from './background-sync';
import {
  getSyncChunkKey,
  HEADER_DRAFT_STORAGE_KEY,
  HEADER_STATE_STORAGE_KEY,
  HEADER_STATE_SYNC_META_KEY,
  splitSyncChunks,
  type HeaderDraft,
} from './storage';
import { createRuleStore, deferred, flt, hdr, mkState, stubChromeStorage } from './test-helpers';
import type { HeaderState } from './types';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

const sVal = (v: string) =>
  mkState({
    name: 'Profile',
    requestHeaders: [hdr('X-Debug', v)],
    resourceTypes: ['xmlhttprequest'],
  });
const dVal = (v: string): HeaderDraft => ({ sourceId: 'popup-1', state: sVal(v) });
const sHdr = (name: string) => mkState({ requestHeaders: [hdr(name)] });
const flush = async () => {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
};
const makePort = (name: string) => {
  const ls = new Set<() => void>();
  return {
    port: {
      name,
      onDisconnect: { addListener: (fn: () => void) => void ls.add(fn) },
    } as EditorPortLike,
    disconnect: () => ls.forEach((fn) => fn()),
  };
};

type PDeps = Parameters<typeof createDraftPromoter>[0];
const makePromoter = (
  o: Partial<{ [K in keyof PDeps]: ReturnType<typeof vi.fn<PDeps[K]>> }> = {},
) => {
  const deps = {
    applyState: vi.fn<PDeps['applyState']>().mockResolvedValue({ ok: true, ruleCount: 1 }),
    clearDraft: vi.fn<PDeps['clearDraft']>().mockResolvedValue(undefined),
    getCurrentDraft: vi.fn<PDeps['getCurrentDraft']>().mockResolvedValue(dVal('latest')),
    loadCommittedState: vi.fn<PDeps['loadCommittedState']>().mockResolvedValue(sVal('previous')),
    persistCommitted: vi.fn<PDeps['persistCommitted']>().mockResolvedValue(undefined),
    ...o,
  };
  return { promote: createDraftPromoter(deps), ...deps };
};

describe('createDraftPromoter & createEditorPortGate', () => {
  it('restores committed rules if the draft cannot be rechecked after applying it', async () => {
    const { promote, applyState, persistCommitted } = makePromoter({
      getCurrentDraft: vi
        .fn<PDeps['getCurrentDraft']>()
        .mockResolvedValueOnce(dVal('draft'))
        .mockRejectedValueOnce(new Error('Draft read failed')),
    });
    await expect(promote()).resolves.toMatchObject({ ok: false });
    expect(applyState).toHaveBeenLastCalledWith(sVal('previous'));
    expect(persistCommitted).not.toHaveBeenCalled();
  });

  it('restores a newer committed profile when another editor finishes during promotion', async () => {
    let committed = sVal('previous');
    const { promote, applyState } = makePromoter({
      getCurrentDraft: vi.fn<PDeps['getCurrentDraft']>().mockResolvedValueOnce(dVal('draft')),
      loadCommittedState: vi
        .fn<PDeps['loadCommittedState']>()
        .mockImplementation(async () => committed),
      applyState: vi.fn<PDeps['applyState']>().mockImplementation(async () => {
        committed = sVal('newer');
        return { ok: true, ruleCount: 1 };
      }),
    });
    await promote();
    expect(applyState).toHaveBeenLastCalledWith(sVal('newer'));
  });

  it('promotes valid drafts, handles races/invalid/storage errors, and serializes promotions', async () => {
    const [prev, first, latest] = [sVal('previous'), dVal('first'), dVal('latest')];
    const ok = makePromoter();
    await ok.promote();
    expect(ok.applyState).toHaveBeenCalledWith(latest.state);
    expect(ok.persistCommitted).toHaveBeenCalledWith(latest);
    expect(ok.clearDraft).toHaveBeenCalledWith(latest);

    const raced = makePromoter({
      getCurrentDraft: vi
        .fn<PDeps['getCurrentDraft']>()
        .mockResolvedValueOnce(first)
        .mockResolvedValueOnce(latest),
    });
    await raced.promote();
    expect(raced.applyState.mock.calls.map(([s]) => s)).toEqual([first.state, prev]);

    const inv = makePromoter({
      applyState: vi
        .fn<PDeps['applyState']>()
        .mockResolvedValue({ ok: false, ruleCount: 0, error: 'Invalid header' }),
    });
    expect(await inv.promote()).toMatchObject({ ok: false, error: 'Invalid header' });
    expect(inv.persistCommitted).not.toHaveBeenCalled();
    expect(inv.clearDraft).not.toHaveBeenCalled();

    const fail = makePromoter({
      persistCommitted: vi
        .fn<PDeps['persistCommitted']>()
        .mockRejectedValue(new Error('QUOTA_BYTES exceeded')),
    });
    expect(await fail.promote()).toMatchObject({
      ok: false,
      error: expect.stringContaining('storage failed'),
    });
    expect(fail.applyState.mock.calls.map(([s]) => s)).toEqual([latest.state, prev]);
    expect(fail.clearDraft).not.toHaveBeenCalled();

    const gate = deferred<{ ok: true; ruleCount: number }>();
    const ser = makePromoter({
      applyState: vi
        .fn<PDeps['applyState']>()
        .mockImplementationOnce(() => gate.promise)
        .mockResolvedValue({ ok: true, ruleCount: 1 }),
      getCurrentDraft: vi
        .fn<PDeps['getCurrentDraft']>()
        .mockResolvedValueOnce(first)
        .mockResolvedValue(latest),
    });
    const r1 = ser.promote();
    await vi.waitFor(() => expect(ser.applyState).toHaveBeenCalledTimes(1));
    const r2 = ser.promote();
    gate.resolve({ ok: true, ruleCount: 1 });
    await Promise.all([r1, r2]);
    expect(ser.applyState.mock.calls.map(([s]) => s)).toEqual([first.state, prev, latest.state]);
    expect(ser.persistCommitted).toHaveBeenCalledExactlyOnceWith(latest);
    expect(ser.clearDraft).toHaveBeenCalledWith(latest);
  });

  it('tracks editor ports and triggers onLastDisconnect on final close', () => {
    const onLastDisconnect = vi.fn();
    const gate = createEditorPortGate({ onLastDisconnect });
    const [other, p1, p2] = [
      makePort('unrelated'),
      makePort(EDITOR_PORT_NAME),
      makePort(EDITOR_PORT_NAME),
    ];
    expect([
      gate.handleConnect(other.port),
      gate.handleConnect(p1.port),
      gate.handleConnect(p2.port),
      gate.activeCount(),
    ]).toEqual([false, true, true, 2]);
    p1.disconnect();
    expect(onLastDisconnect).not.toHaveBeenCalled();
    p2.disconnect();
    expect([gate.hasActiveEditors(), onLastDisconnect.mock.calls.length]).toEqual([false, 1]);
  });
});

describe('createRuleSynchronizer', () => {
  const makeSync = (o: Partial<Parameters<typeof createRuleSynchronizer>[0]> = {}) => {
    const dyn = createRuleStore();
    const ses = createRuleStore();
    const setBadgeText = vi.fn().mockResolvedValue(undefined);
    const setBadgeBackgroundColor = vi.fn().mockResolvedValue(undefined);
    const sync = createRuleSynchronizer({
      loadState: vi.fn().mockResolvedValue(sHdr('X-Default')),
      getDynamicRules: dyn.get,
      updateDynamicRules: dyn.update,
      getSessionRules: ses.get,
      updateSessionRules: ses.update,
      setBadgeText,
      setBadgeBackgroundColor,
      ...o,
    });
    return { sync, dyn, ses, setBadgeText, setBadgeBackgroundColor };
  };

  it('restores the previous dynamic rules if Chrome rejects session rules', async () => {
    const { sync, dyn, ses } = makeSync();
    await sync(sVal('original'));
    const before = [...dyn.rules];
    const scoped = sVal('only-in-one-tab');
    scoped.groups[0].browserFilters = [
      { id: 'scope', enabled: true, type: 'tab', scopeId: 9, label: 'Tab 9' },
    ];
    ses.update.mockRejectedValueOnce(new Error('Session rule quota exceeded'));
    await expect(sync(scoped)).rejects.toThrow('Session rule quota exceeded');
    expect(dyn.rules).toEqual(before);
    expect(ses.rules).toEqual([]);
    await expect(sync(scoped)).resolves.toMatchObject({ ok: true, ruleCount: 1 });
    expect(dyn.rules).toEqual([]);
    expect(ses.rules[0].condition.tabIds).toEqual([9]);
  });

  it('replaces and rolls back only changed IDs, regardless of Chrome field and rule order', async () => {
    const { sync, dyn, ses } = makeSync();
    const first = sVal('original').groups[0];
    const fixed = { ...first, id: 'fixed', requestHeaders: [hdr('X-Fixed')] };
    await sync(mkState([first, fixed]));
    const [old, stable] = dyn.rules;
    const { condition, ...rest } = stable;
    dyn.rules.splice(0, 2, { condition, ...rest }, old);
    const tab = {
      ...first,
      id: 'tab',
      browserFilters: [
        { id: 'scope', enabled: true, type: 'tab' as const, scopeId: 1, label: 'Tab 1' },
      ],
    };
    ses.update.mockRejectedValueOnce(new Error('Session rejected'));
    await expect(sync(mkState([sVal('changed').groups[0], fixed, tab]))).rejects.toThrow(
      'Session rejected',
    );
    expect(dyn.update.mock.calls.slice(1).map(([op]) => op.removeRuleIds)).toEqual([[1], [1]]);
    expect(dyn.rules).toEqual([stable, old]);
  });

  it('keeps applied rules and retries the badge after action API failure', async () => {
    const { sync, dyn, setBadgeText } = makeSync();
    setBadgeText.mockRejectedValueOnce(new Error('Action unavailable'));
    await expect(sync(sVal('new'))).resolves.toMatchObject({ ok: true, ruleCount: 1 });
    expect(dyn.rules).toHaveLength(1);
    await sync(sVal('new'));
    expect(setBadgeText).toHaveBeenCalledTimes(2);
    expect(dyn.update).toHaveBeenCalledTimes(1);
  });

  it('restores both rule sets if Chrome cannot schedule auto-off', async () => {
    const scheduleAutoOff = vi.fn().mockResolvedValue(undefined);
    const { sync, dyn, ses } = makeSync({ scheduleAutoOff });
    await sync(sVal('original'));
    const before = [...dyn.rules];
    const next = sVal('only-in-one-tab');
    next.groups[0].browserFilters = [
      { id: 'scope', enabled: true, type: 'tab', scopeId: 9, label: 'Tab 9' },
    ];
    next.groups[0].autoOffAt = Date.now() + 60_000;
    scheduleAutoOff.mockRejectedValueOnce(new Error('Alarm limit'));
    await expect(sync(next)).rejects.toThrow('Alarm limit');
    expect(dyn.rules).toEqual(before);
    expect(ses.rules).toEqual([]);
  });

  it('serializes refreshes, routes session rules, applies regex chunks, and skips no-op updates', async () => {
    const gate = deferred<void>();
    const upd = vi
      .fn()
      .mockImplementationOnce(() => gate.promise)
      .mockResolvedValueOnce(undefined);
    const s0 = makeSync({
      loadState: vi
        .fn()
        .mockResolvedValueOnce(sHdr('X-First'))
        .mockResolvedValueOnce(sHdr('X-Second')),
      updateDynamicRules: upd,
    });
    const [r1, r2] = [s0.sync(), s0.sync()];
    await vi.waitFor(() => expect(upd).toHaveBeenCalledTimes(1));
    gate.resolve();
    await Promise.all([r1, r2]);
    expect(upd.mock.calls[1][0].addRules?.[0].action.requestHeaders).toEqual([
      { header: 'X-Second', operation: 'set', value: 'yes' },
    ]);

    const multi = sHdr('X-Multi');
    multi.groups[0].filters = [
      flt('alpha', { matchType: 'contains' }),
      flt('beta', { id: 'f2', matchType: 'contains' }),
    ];
    const s1 = makeSync({ loadState: vi.fn().mockResolvedValue(multi) });
    expect((await s1.sync()).ruleCount).toBe(2);
    expect(s1.setBadgeText).toHaveBeenCalledWith({ text: '2' });

    const rx = sHdr('X-Regex');
    rx.groups[0].filters = ['a', 'b', 'c'].map((x, i) =>
      flt(`^https://${x}\\.example/`, { id: `f${i}`, matchType: 'regex' }),
    );
    const s2 = makeSync({
      loadState: vi.fn().mockResolvedValue(rx),
      resolveContext: async () => ({
        regexFiltersByGroup: {
          g1: ['(?:^https://a\\.example/)|(?:^https://b\\.example/)', '^https://c\\.example/'],
        },
      }),
    });
    expect((await s2.sync()).ruleCount).toBe(2);
    expect(s2.dyn.rules.map((r) => r.condition.regexFilter)).toEqual([
      '(?i)(?:^https://a\\.example/)|(?:^https://b\\.example/)',
      '(?i)^https://c\\.example/',
    ]);

    const { sync, dyn, ses, setBadgeText, setBadgeBackgroundColor } = makeSync({
      loadState: vi.fn().mockResolvedValue(sHdr('X-Same')),
    });
    await sync();
    await sync();
    expect([
      dyn.update.mock.calls.length,
      ses.update.mock.calls.length,
      setBadgeText.mock.calls.length,
      setBadgeBackgroundColor.mock.calls.length,
    ]).toEqual([1, 0, 1, 1]);

    const scoped = sHdr('X-Scoped');
    scoped.groups[0].browserFilters = [
      { id: 's1', enabled: true, type: 'tab', scopeId: 9, label: 'Tab 9' },
    ];
    await sync(scoped);
    expect(dyn.update.mock.calls[1][0]).toEqual({ removeRuleIds: [1], addRules: [] });
    expect(ses.rules[0].condition.tabIds).toEqual([9]);
    expect(setBadgeText).toHaveBeenCalledTimes(1);

    const off = sHdr('X-Off');
    off.groups[0].enabled = false;
    await sync(off);
    expect(setBadgeText).toHaveBeenLastCalledWith({ text: '' });
  });
});

describe('background service worker lifecycle', () => {
  function harness(initial: HeaderState) {
    const { local, sync, storage, emitChange } = stubChromeStorage({
      [HEADER_STATE_STORAGE_KEY]: { version: 2, state: initial },
    });
    const [dyn, ses] = [createRuleStore(), createRuleStore()];
    const tabsQuery = vi.fn().mockResolvedValue([]);
    const isRegexSupported = vi.fn().mockResolvedValue({ isSupported: true });
    const bus = {
      connect: [] as Array<(p: EditorPortLike) => void>,
      installed: [] as Array<() => void>,
      message: [] as Array<(m: unknown, s: unknown, r: (v: unknown) => void) => boolean>,
      tabCreated: [] as Array<() => void>,
      tabRemoved: [] as Array<() => void>,
      tabReplaced: [] as Array<() => void>,
      tabUpdated: [] as Array<(id: number, i: chrome.tabs.OnUpdatedInfo) => void>,
    };
    const on = <T>(arr: T[]) => ({ addListener: vi.fn((fn: T) => arr.push(fn)) });
    const noop = { addListener: vi.fn() };
    vi.stubGlobal('chrome', {
      runtime: {
        onConnect: on(bus.connect),
        onInstalled: on(bus.installed),
        onStartup: noop,
        onMessage: on(bus.message),
      },
      alarms: {
        onAlarm: noop,
        clear: vi.fn().mockResolvedValue(true),
        create: vi.fn().mockResolvedValue(undefined),
      },
      tabs: {
        onCreated: on(bus.tabCreated),
        onRemoved: on(bus.tabRemoved),
        onReplaced: on(bus.tabReplaced),
        onAttached: noop,
        onDetached: noop,
        onUpdated: on(bus.tabUpdated),
        query: tabsQuery,
      },
      declarativeNetRequest: {
        getDynamicRules: dyn.get,
        updateDynamicRules: dyn.update,
        getSessionRules: ses.get,
        updateSessionRules: ses.update,
        isRegexSupported,
      },
      action: {
        setBadgeText: vi.fn().mockResolvedValue(undefined),
        setBadgeBackgroundColor: vi.fn().mockResolvedValue(undefined),
      },
      storage,
    });
    const committedVal = () =>
      (local.store[HEADER_STATE_STORAGE_KEY] as { state: HeaderState }).state.groups[0]
        .requestHeaders[0].value;
    const writeDraft = (val: string) => {
      const d = { version: 2, sourceId: 'popup-1', state: sVal(val) };
      local.store[HEADER_DRAFT_STORAGE_KEY] = d;
      emitChange({ [HEADER_DRAFT_STORAGE_KEY]: { newValue: d } }, 'local');
    };
    return {
      localStore: local.store,
      syncStore: sync.store,
      localGet: local.get,
      localSet: local.set,
      dyn,
      ses,
      tabsQuery,
      isRegexSupported,
      bus,
      emitChange,
      committedVal,
      writeDraft,
      sendMessage: (m: unknown) => new Promise((r) => bus.message.forEach((fn) => fn(m, {}, r))),
    };
  }

  it('retains an expiry alarm when a timer elapses during rule installation', async () => {
    vi.useFakeTimers();
    const state = sVal('expires');
    const deadline = Date.now() + 1000;
    state.groups[0].autoOffAt = deadline;
    const env = harness(state);
    await import('../background');
    const update = env.dyn.update.getMockImplementation()!;
    env.dyn.update.mockImplementationOnce(async (options) => {
      await update(options);
      vi.setSystemTime(deadline + 50);
    });
    await env.sendMessage({ type: 'M_HEADER_REFRESH_RULES' });
    expect(chrome.alarms.create).toHaveBeenCalledWith('m-header-auto-off', { when: deadline });
    await env.sendMessage({ type: 'M_HEADER_REFRESH_RULES' });
    expect(env.dyn.rules).toEqual([]);
    expect(chrome.alarms.clear).toHaveBeenCalledWith('m-header-auto-off');
  });

  it('serializes profile saves through the end of the storage write', async () => {
    const env = harness(sVal('initial'));
    await import('../background');
    const gate = deferred<void>();
    const entered = deferred<void>();
    env.localSet.mockImplementationOnce(async (items) => {
      entered.resolve();
      await gate.promise;
      Object.assign(env.localStore, items);
    });
    const save = (value: string) =>
      env.sendMessage({ type: 'M_HEADER_SAVE_STATE', sourceId: value, state: sVal(value) });
    const first = save('first');
    await entered.promise;
    const second = save('second');
    await flush();
    expect(env.dyn.update).toHaveBeenCalledTimes(1);
    gate.resolve();
    await expect(Promise.all([first, second])).resolves.toMatchObject([{ ok: true }, { ok: true }]);
    expect(env.committedVal()).toBe('second');
    expect(env.dyn.rules[0].action.requestHeaders?.[0].value).toBe('second');
  });

  it('refreshes window membership after Chrome replaces a tab', async () => {
    vi.useFakeTimers();
    const state = sVal('window');
    state.groups[0].browserFilters = [
      { id: 'scope', enabled: true, type: 'window', scopeId: 7, label: 'Window 7' },
    ];
    const env = harness(state);
    await import('../background');
    env.tabsQuery.mockResolvedValue([{ id: 9 }]);
    await env.sendMessage({ type: 'M_HEADER_REFRESH_RULES' });
    expect(env.ses.rules[0].condition.tabIds).toEqual([9]);
    env.tabsQuery.mockResolvedValue([{ id: 10 }]);
    env.bus.tabReplaced.forEach((fn) => fn());
    await vi.advanceTimersByTimeAsync(200);
    expect(env.ses.rules[0].condition.tabIds).toEqual([10]);
  });

  it('keeps local state when a remote configuration fails Chrome regex checks', async () => {
    const env = harness(sVal('last valid'));
    await import('../background');
    const invalid = { ...sVal('remote'), syncEnabled: true };
    invalid.groups[0].filters = [flt('(?=test)', { matchType: 'regex' })];
    env.isRegexSupported.mockResolvedValue({
      isSupported: false,
      reason: 'syntaxError',
    });
    env.emitChange(
      { [HEADER_STATE_STORAGE_KEY]: { newValue: { version: 2, state: invalid } } },
      'sync',
    );
    await vi.waitFor(() =>
      expect(chrome.declarativeNetRequest.isRegexSupported).toHaveBeenCalled(),
    );
    expect(env.committedVal()).toBe('last valid');
  });

  it('keeps a local sync opt-out when a remote update arrives', async () => {
    const env = harness({ ...sVal('local'), syncEnabled: false });
    await import('../background');
    const state = { ...sVal('remote'), syncEnabled: true };
    env.emitChange({ [HEADER_STATE_STORAGE_KEY]: { newValue: { version: 2, state } } }, 'sync');
    await env.sendMessage({ type: 'M_HEADER_REFRESH_RULES' });
    expect(env.committedVal()).toBe('local');
    expect(env.dyn.rules[0].action.requestHeaders?.[0].value).toBe('local');
  });

  it('mirrors a valid startup sync before a later refresh and retains it if the cloud rules break', async () => {
    const env = harness({ ...sVal('old-local'), syncEnabled: true });
    const state = { ...sVal('remote'), syncEnabled: true };
    env.syncStore[HEADER_STATE_STORAGE_KEY] = { version: 2, state };
    await import('../background');
    const refresh = () => env.sendMessage({ type: 'M_HEADER_REFRESH_RULES' });
    await expect(refresh()).resolves.toMatchObject({ ok: true });
    expect(env.committedVal()).toBe('remote');
    const bad = { ...sVal('bad'), syncEnabled: true };
    bad.groups[0].filters = [flt('(?=bad)', { matchType: 'regex' })];
    env.syncStore[HEADER_STATE_STORAGE_KEY] = { version: 2, state: bad };
    env.isRegexSupported.mockResolvedValue({ isSupported: false, reason: 'syntaxError' });
    await expect(refresh()).resolves.toMatchObject({ ok: false });
    expect(env.committedVal()).toBe('remote');
    expect(env.dyn.rules[0].action.requestHeaders?.[0].value).toBe('remote');
  });

  it('rechecks a changed regex but reuses support for header-only edits', async () => {
    const env = harness(sVal('local'));
    await import('../background');
    const save = async (value: string, pattern: string) => {
      const state = sVal(value);
      state.groups[0].filters = [flt(pattern)];
      await expect(env.sendMessage({ type: 'M_HEADER_SAVE_STATE', state })).resolves.toMatchObject({
        ok: true,
      });
    };
    await save('before', '^https://one/');
    await save('after', '^https://one/');
    expect(env.isRegexSupported).toHaveBeenCalledOnce();
    expect(env.dyn.rules[0].action.requestHeaders?.[0].value).toBe('after');
    await save('after', '^https://two/');
    expect(env.isRegexSupported).toHaveBeenCalledTimes(2);
  });

  it('defers draft promotion while editors are open and promotes on last disconnect or when zero ports exist', async () => {
    const env = harness(sVal('committed'));
    await import('../background');
    const [p1, p2] = [makePort(EDITOR_PORT_NAME), makePort(EDITOR_PORT_NAME)];
    env.bus.connect.forEach((fn) => (fn(p1.port), fn(p2.port)));
    env.writeDraft('typing');
    await flush();
    expect(env.dyn.update).not.toHaveBeenCalled();

    p1.disconnect();
    await flush();
    expect(env.dyn.update).not.toHaveBeenCalled();

    p2.disconnect();
    await vi.waitFor(() => expect(env.committedVal()).toBe('typing'));
    expect(env.localStore[HEADER_DRAFT_STORAGE_KEY]).toBeUndefined();

    env.writeDraft('unattended');
    await vi.waitFor(() => expect(env.committedVal()).toBe('unattended'));
  });

  it('skips tabs work without dynamic browserScope and debounces groupId updates when active', async () => {
    vi.useFakeTimers();
    const env = harness(sVal('plain'));
    await import('../background');
    env.bus.installed.forEach((fn) => fn());
    await vi.waitFor(() => expect(env.dyn.update).toHaveBeenCalledTimes(1));
    [env.localGet, env.dyn.update, env.ses.update].forEach((m) => m.mockClear());

    env.bus.tabCreated.forEach((fn) => fn());
    env.bus.tabRemoved.forEach((fn) => fn());
    env.bus.tabUpdated.forEach((fn) => (fn(1, { status: 'loading' }), fn(1, { groupId: 5 })));
    await vi.advanceTimersByTimeAsync(250);
    expect(env.localGet).not.toHaveBeenCalled();

    const scoped = sVal('scoped');
    scoped.groups[0].browserFilters = [
      { id: 'bf-1', enabled: true, type: 'tab-group', scopeId: 5, label: 'G5' },
    ];
    env.localStore[HEADER_STATE_STORAGE_KEY] = { version: 2, state: scoped };
    env.tabsQuery.mockResolvedValue([{ id: 101 }]);
    await env.sendMessage({ type: 'M_HEADER_APPLY_STATE', state: scoped });
    expect(env.ses.update).toHaveBeenCalledTimes(1);
    [env.localGet, env.ses.update].forEach((m) => m.mockClear());

    env.bus.tabUpdated.forEach(
      (fn) => (
        fn(101, { status: 'complete' }),
        fn(101, { title: 'T' }),
        fn(101, { url: 'https://example.com' })
      ),
    );
    await vi.advanceTimersByTimeAsync(250);
    expect(env.localGet).not.toHaveBeenCalled();

    env.tabsQuery.mockResolvedValue([{ id: 101 }, { id: 102 }]);
    env.bus.tabCreated.forEach((fn) => fn());
    env.bus.tabUpdated.forEach((fn) => (fn(102, { groupId: 5 }), fn(103, { groupId: 5 })));
    await vi.advanceTimersByTimeAsync(50);
    expect(env.ses.update).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60);
    await vi.waitFor(() => expect(env.ses.update).toHaveBeenCalledTimes(1));
    expect(env.ses.rules[0].condition.tabIds).toEqual([101, 102]);
  });

  it('applies and mirrors chunked sync storage.onChanged updates', async () => {
    const env = harness(sVal('local-initial'));
    await import('../background');
    const remote = { ...sVal('remote-synced'), syncEnabled: true };
    const chunks = splitSyncChunks(
      JSON.stringify({ version: 2, sourceId: 'other-chrome', state: remote }),
      80,
    );
    const meta = { version: 2, chunked: true, chunkCount: chunks.length, sourceId: 'other-chrome' };
    const entries = chunks.map((c, i) => [getSyncChunkKey(i), c] as const);
    Object.assign(
      env.syncStore,
      { [HEADER_STATE_SYNC_META_KEY]: meta },
      Object.fromEntries(entries),
    );
    env.emitChange(
      Object.fromEntries([
        [HEADER_STATE_SYNC_META_KEY, { newValue: meta }],
        ...entries.map(([k, v]) => [k, { newValue: v }]),
      ]),
      'sync',
    );
    await vi.waitFor(() => expect(env.dyn.update).toHaveBeenCalledTimes(1));
    expect(env.dyn.rules[0].action.requestHeaders).toEqual([
      { header: 'X-Debug', operation: 'set', value: 'remote-synced' },
    ]);
    await vi.waitFor(() =>
      expect((env.localStore[HEADER_STATE_STORAGE_KEY] as { state: HeaderState }).state).toEqual(
        remote,
      ),
    );
  });
});
