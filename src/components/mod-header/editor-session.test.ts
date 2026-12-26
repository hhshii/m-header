import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deferred, flt, hdr, mkGroup, mkState, stubChromeStorage } from '@/lib/test-helpers';
import { stringifyPortableState } from '@/lib/storage';
import { EditorSession } from './editor-session.svelte';

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('EditorSession', () => {
  it('applies local toggles immediately and coalesces edits and cloud writes', async () => {
    const { storage } = stubChromeStorage();
    const sendMessage = vi.fn().mockResolvedValue({ ok: true, ruleCount: 0 });
    vi.stubGlobal('chrome', { storage, runtime: { sendMessage } });
    const editor = new EditorSession();
    await editor.initialize();
    editor.updateActive((g) => ({ ...g, enabled: false }));
    expect(sendMessage).toHaveBeenCalledOnce();
    editor.updateActive((g) => ({ ...g, name: 'A' }), 'name');
    editor.updateActive((g) => ({ ...g, name: 'AB' }), 'name');
    await vi.advanceTimersByTimeAsync(449);
    expect(sendMessage).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(sendMessage.mock.calls[1][0].state.groups[0].name).toBe('AB');
    editor.commit((state) => ({ ...state, syncEnabled: true }));
    editor.updateActive((g) => ({ ...g, enabled: true }));
    expect(sendMessage).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(450);
    expect(sendMessage).toHaveBeenCalledTimes(3);
    editor.destroy();
  });

  it('follows the worker commit order when another editor saves during a local save', async () => {
    const { storage, emitChange } = stubChromeStorage();
    const gate = deferred<{ ok: boolean; ruleCount: number }>();
    const sendMessage = vi.fn().mockReturnValue(gate.promise);
    vi.stubGlobal('chrome', { storage, runtime: { sendMessage } });
    const editor = new EditorSession();
    await editor.initialize();
    editor.updateActive((g) => ({ ...g, name: 'Local' }));
    const local = editor.state;
    editor.flush();
    expect(sendMessage).toHaveBeenCalledOnce();
    emitChange({ mHeaderState: { newValue: mkState({ name: 'External' }) } }, 'local');
    expect(editor.activeGroup.name).toBe('External');
    emitChange(
      { mHeaderState: { newValue: { version: 2, state: local, sourceId: editor.sourceId } } },
      'local',
    );
    gate.resolve({ ok: true, ruleCount: 0 });
    await vi.advanceTimersByTimeAsync(500);
    expect(editor.activeGroup.name).toBe('Local');
    expect(sendMessage).toHaveBeenCalledOnce();
    editor.destroy();
  });

  it('reconnects to a stopped worker before writing the next draft', async () => {
    const { storage, local } = stubChromeStorage();
    const drops: Array<() => void> = [];
    const connect = vi.fn(() => ({
      disconnect: vi.fn(),
      onDisconnect: { addListener: (fn: () => void) => drops.push(fn) },
    }));
    const sendMessage = vi.fn().mockResolvedValue({ ok: true, ruleCount: 0 });
    vi.stubGlobal('chrome', { storage, runtime: { connect, sendMessage } });
    const editor = new EditorSession();
    await editor.initialize();
    editor.updateActive((g) => ({ ...g, name: 'First' }));
    expect(connect).toHaveBeenCalledOnce();
    drops[0]();
    expect(connect).toHaveBeenCalledOnce();
    local.set.mockClear();
    editor.updateActive((g) => ({ ...g, name: 'Second' }));
    expect(connect).toHaveBeenCalledTimes(2);
    expect(connect.mock.invocationCallOrder[1]).toBeLessThan(local.set.mock.invocationCallOrder[0]);
    editor.destroy();
  });

  it('keeps the editor usable when the Chrome preview check fails', async () => {
    const { storage } = stubChromeStorage({
      mHeaderState: mkState({
        requestHeaders: [hdr('X-Test')],
        filters: [flt('^https://a'), flt('^https://b', { id: 'f2' })],
      }),
    });
    const isRegexSupported = vi.fn().mockRejectedValue(new Error('Regex check failed'));
    vi.stubGlobal('chrome', { storage, declarativeNetRequest: { isRegexSupported } });
    const editor = new EditorSession();
    await editor.initialize();
    expect(editor.loadError).toBe('');
    expect(editor.loaded).toBe(true);
    editor.inspectRules();
    await vi.advanceTimersByTimeAsync(0);
    expect(editor.transferMessage).toContain('Regex check failed');
    expect(editor.transferText).toBe('');
    editor.destroy();
  });

  it('keeps an open rules preview current and lets Undo recover displaced edits', async () => {
    const { emitChange } = stubChromeStorage();
    const editor = new EditorSession();
    await editor.initialize();
    editor.updateActive((g) => ({ ...g, name: 'Unsaved name' }));
    editor.inspectRules();
    await vi.advanceTimersByTimeAsync(200);
    const next = mkState({ requestHeaders: [hdr('X-External')] });
    emitChange({ mHeaderState: { newValue: next } }, 'local');
    await vi.advanceTimersByTimeAsync(200);
    expect(editor.transferText).toContain('X-External');
    expect(editor.undoNotice?.canUndo).toBe(true);
    editor.undo();
    expect(editor.activeGroup.name).toBe('Unsaved name');
    editor.destroy();
  });

  it('recovers from a failed initial read without leaving duplicate subscriptions', async () => {
    const { local, removeListener } = stubChromeStorage({
      mHeaderState: mkState({ name: 'Saved' }),
    });
    local.get.mockRejectedValueOnce(new Error('Storage unavailable'));
    const editor = new EditorSession();
    await editor.initialize();
    expect(editor.loaded).toBe(false);
    expect(editor.loadError).toContain('Storage unavailable');
    expect(removeListener).toHaveBeenCalledOnce();
    await editor.initialize();
    expect(editor.loadError).toBe('');
    expect(editor.activeGroup.name).toBe('Saved');
    editor.destroy();
  });

  it('keeps the local browser sync choice when replacing profiles', async () => {
    stubChromeStorage({ mHeaderState: mkState({}, { syncEnabled: false }) });
    const editor = new EditorSession();
    await editor.initialize();
    editor.openImport();
    editor.importMode = 'replace';
    editor.transferText = stringifyPortableState(
      mkState({ name: 'Backup' }, { syncEnabled: true }),
    );
    editor.applyImport();
    expect(editor.activeGroup.name).toBe('Backup');
    expect(editor.state.syncEnabled).toBe(false);
    editor.updateActive((g) => ({ ...g, name: 'Edited' }));
    expect(editor.undoNotice).toBeNull();
    editor.undo();
    expect(editor.activeGroup.name).toBe('Backup');
    editor.moveGroup('missing', editor.activeGroup.id);
    editor.redo();
    expect(editor.activeGroup.name).toBe('Edited');
    editor.destroy();
  });

  it('retries writing the current incomplete draft without applying it', async () => {
    const { local, localStore } = stubChromeStorage();
    const editor = new EditorSession();
    await editor.initialize();
    local.set.mockRejectedValueOnce(new Error('Out of space'));
    editor.updateActive((g) => ({ ...g, requestHeaders: [hdr('', '')] }));
    await vi.advanceTimersByTimeAsync(0);
    expect(editor.saveState).toBe('error');
    editor.retry();
    await vi.advanceTimersByTimeAsync(500);
    expect(localStore.mHeaderDraft).toMatchObject({ state: editor.state });
    expect(editor.saveState).toBe('pending');
    expect(localStore.mHeaderState).toBeUndefined();
    editor.destroy();
  });

  it('tracks expired timers when loading a profile after an idle period', async () => {
    const { emitChange } = stubChromeStorage();
    const editor = new EditorSession();
    await editor.initialize();
    const expiry = Date.now() + 10_000;
    const timed = mkGroup({ requestHeaders: [hdr('X-Debug')], autoOffAt: expiry });
    await vi.advanceTimersByTimeAsync(20_000);
    emitChange({ mHeaderState: { newValue: mkState([timed]) } }, 'local');
    editor.inspectRules();
    await vi.advanceTimersByTimeAsync(200);
    expect(editor.clockNow).toBeGreaterThanOrEqual(expiry);
    expect(editor.transferText).toBe('[]');
    editor.destroy();
  });

  it('coalesces draft writes while typing and cancels pending drafts on immediate flush', async () => {
    const { storage, local, localStore } = stubChromeStorage();
    const sendMessage = vi.fn().mockResolvedValue({ ok: true, ruleCount: 1 });
    vi.stubGlobal('chrome', { storage, runtime: { sendMessage } });
    const editor = new EditorSession();
    await editor.initialize();
    local.set.mockClear();
    for (let i = 1; i <= 5; i++) {
      editor.updateActive((g) => ({ ...g, name: `Dev ${i}` }), 'name:p1');
    }
    expect(local.set).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(80);
    expect(local.set).toHaveBeenCalledOnce();
    expect(localStore.mHeaderDraft).toMatchObject({ state: editor.state });
    expect(editor.activeGroup.name).toBe('Dev 5');

    local.set.mockClear();
    editor.updateActive((g) => ({ ...g, name: 'Dev 6' }), 'name:p1');
    editor.flush();
    await vi.advanceTimersByTimeAsync(100);
    expect(local.set).not.toHaveBeenCalled();
    expect(sendMessage).toHaveBeenCalledOnce();
    editor.destroy();
  });
});
