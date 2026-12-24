import { resolveTabIdsByGroup } from '@/lib/browser-scope';
import { createDebouncedSaver, type DebouncedSaveStatus } from '@/lib/debounced-save';
import { compileDynamicRules } from '@/lib/dnr';
import { resolveAppendRegexes, resolveRegexFiltersByGroup } from '@/lib/regex-filters';
import {
  discardMatchingHeaderDraft,
  loadHeaderDraft,
  loadHeaderState,
  mergePortableState,
  parsePortableState,
  persistHeaderDraft,
  saveHeaderState,
  stringifyPortableState,
  subscribeHeaderState,
} from '@/lib/storage';
import { DEFAULT_STATE, type HeaderGroup, type HeaderState } from '@/lib/types';
import { createId, toErrorMessage } from '@/lib/utils';
import { validateHeaderState, type ValidationIssue } from '@/lib/validation';
import {
  evaluateTabMatch,
  isStateReadyToApply,
  pluralize,
  type ActiveTabInfo,
  type TabMatchSummary,
} from './editor-utils';

export type TransferMode = 'idle' | 'export' | 'import' | 'rules';
export type CommitOptions = { coalesceKey?: string };
export type UndoNotice = { message: string; canUndo: boolean };

export class EditorSession {
  state = $state.raw<HeaderState>(DEFAULT_STATE);
  loaded = $state(false);
  loadError = $state('');
  saveState = $state<DebouncedSaveStatus>('idle');
  saveError = $state('');
  actionError = $state('');
  actionPickerMode = $state<'mods' | 'filters' | null>(null);
  transferMode = $state<TransferMode>('idle');
  transferText = $state('');
  transferMessage = $state('');
  importMode = $state<'replace' | 'merge'>('merge');
  clockNow = $state(Date.now());
  history = $state.raw<{ past: HeaderState[]; future: HeaderState[] }>({ past: [], future: [] });
  undoNotice = $state<UndoNotice | null>(null);
  currentTab = $state<ActiveTabInfo | null>(null);

  readonly sourceId = createId('editor');
  private unsub?: () => void;
  private port?: chrome.runtime.Port;
  private previewGen = 0;
  private receivedExternal = false;
  private timers: { clock?: number; notice?: number } = {};
  private lastCoalesce = { key: undefined as string | undefined, at: 0 };
  private destroyed = false;
  private silentSelection = false;

  private readonly saver = createDebouncedSaver<HeaderState>({
    delayMs: 450,
    onSchedule: (s) => persistHeaderDraft(s, { sourceId: this.sourceId }),
    save: (state) => saveHeaderState(state, { sourceId: this.sourceId }),
    onStatus: (status, error) => {
      if (this.silentSelection) {
        if (status === 'saved') this.silentSelection = false;
        if (status !== 'error') return;
        this.silentSelection = false;
      }
      const pending = status === 'saved' && !isStateReadyToApply(this.state);
      this.saveState = pending ? 'pending' : status;
      this.saveError = pending ? '' : error || '';
    },
  });

  get activeGroup(): HeaderGroup {
    return this.state.groups.find((g) => g.id === this.state.activeGroupId) || this.state.groups[0];
  }
  get issueList(): ValidationIssue[] {
    return validateHeaderState(this.state, this.clockNow);
  }
  get issues(): Map<string, string> {
    return new Map(this.issueList.map((i) => [i.itemId, i.message]));
  }
  get tabMatch(): TabMatchSummary {
    return evaluateTabMatch(this.state, this.currentTab, this.clockNow);
  }

  async initialize(): Promise<void> {
    this.loadError = '';
    try {
      await this.load();
    } catch (error) {
      this.disconnect();
      if (!this.destroyed) this.loadError = toErrorMessage(error);
    }
  }

  private async load(): Promise<void> {
    this.connect();

    let externalDuringLoad: HeaderState | undefined;
    this.unsub = subscribeHeaderState((next, meta) => {
      // A queued local save can commit after another editor's update.
      if (meta.sourceId === this.sourceId && !this.receivedExternal) return;
      if (!this.loaded) externalDuringLoad = next;
      else this.acceptExternalState(next);
    });

    const [stored, draft, tab] = await Promise.all([
      loadHeaderState(),
      loadHeaderDraft(),
      this.queryCurrentTab(),
    ]);
    if (this.destroyed) return;
    this.currentTab = tab;
    this.state = externalDuringLoad || draft?.state || stored;
    this.loaded = true;
    if (draft && !externalDuringLoad) this.schedule(this.state);
    this.syncClockTimer();
  }

  destroy(): void {
    this.destroyed = true;
    Object.values(this.timers).forEach((id) => window.clearTimeout(id));
    this.disconnect();
    void this.saver.dispose();
  }

  // Chrome drops the port whenever it stops the idle worker. Without a port, the worker treats
  // every draft as abandoned and commits it on each keystroke.
  private connect(): void {
    if (this.port || this.destroyed || typeof chrome === 'undefined') return;
    try {
      const port = chrome.runtime?.connect?.({ name: 'm-header-editor' });
      port?.onDisconnect.addListener(() => {
        if (this.port === port) this.port = undefined;
      });
      this.port = port;
    } catch {
      this.port = undefined;
    }
  }

  private disconnect(): void {
    this.unsub?.();
    this.unsub = undefined;
    try {
      this.port?.disconnect();
    } catch {
      // Ignore already-disconnected ports.
    }
    this.port = undefined;
  }

  flush = () => void this.saver.flush();
  retry = () => {
    this.schedule(this.state);
    this.flush();
  };
  undo = () => this.stepHistory(-1);
  redo = () => this.stepHistory(1);

  showUndoNotice(message: string, canUndo = true): void {
    window.clearTimeout(this.timers.notice);
    this.undoNotice = { message, canUndo };
    this.timers.notice = window.setTimeout(() => (this.undoNotice = null), 6_000);
  }

  dismissUndoNotice(): void {
    window.clearTimeout(this.timers.notice);
    this.undoNotice = null;
  }

  selectGroup(groupId: string): void {
    if (groupId === this.state.activeGroupId || !this.state.groups.some((g) => g.id === groupId))
      return;
    this.lastCoalesce.key = undefined;
    const silent = this.saveState === 'idle' || this.saveState === 'saved';
    this.silentSelection = silent;
    this.state = { ...this.state, activeGroupId: groupId };
    this.schedule(this.state, silent);
  }

  updateGroup(
    groupId: string,
    updater: (g: HeaderGroup) => HeaderGroup,
    options?: CommitOptions,
  ): void {
    if (!this.state.groups.some((g) => g.id === groupId)) return;
    this.commit(
      (cur) => ({ ...cur, groups: cur.groups.map((g) => (g.id === groupId ? updater(g) : g)) }),
      options,
    );
  }

  updateActive(updater: (g: HeaderGroup) => HeaderGroup, options?: CommitOptions): void {
    this.updateGroup(this.activeGroup.id, updater, options);
  }

  commit(updater: (s: HeaderState) => HeaderState, options: CommitOptions = {}): void {
    const cur = this.state;
    const next = updater(cur);
    if (next === cur) return;
    this.dismissUndoNotice();
    const now = Date.now();
    const coalesce =
      Boolean(options.coalesceKey) &&
      options.coalesceKey === this.lastCoalesce.key &&
      now - this.lastCoalesce.at <= 600 &&
      this.history.past.length > 0;
    this.history = {
      past: coalesce ? this.history.past : [...this.history.past.slice(-49), cur],
      future: [],
    };
    this.lastCoalesce = { key: options.coalesceKey, at: options.coalesceKey ? now : 0 };
    this.applyLocal(next);
  }

  moveGroup(fromId: string, toId: string): void {
    if (fromId === toId) return;
    this.commit((cur) => {
      const groups = [...cur.groups];
      const from = groups.findIndex((g) => g.id === fromId);
      const to = groups.findIndex((g) => g.id === toId);
      if (from < 0 || to < 0) return cur;
      groups.splice(to, 0, ...groups.splice(from, 1));
      return { ...cur, groups };
    });
  }

  openExport(): void {
    this.transferText = stringifyPortableState(this.state);
    this.transferMessage = 'Export ready';
    this.transferMode = 'export';
  }

  openImport(): void {
    this.transferText = this.transferMessage = '';
    this.importMode = 'merge';
    this.transferMode = 'import';
  }

  inspectRules(): void {
    this.transferMode = 'rules';
    void this.refreshRules();
  }

  applyImport(): void {
    const res = parsePortableState(this.transferText);
    if (!res.ok) return void (this.transferMessage = res.error);
    const merge = this.importMode === 'merge';
    this.commit((current) =>
      merge
        ? mergePortableState(current, res.state)
        : { ...res.state, syncEnabled: current.syncEnabled },
    );
    const summary = `${merge ? 'Merged' : 'Replaced with'} ${pluralize(res.state.groups.length, 'profile')}`;
    this.transferMessage = summary;
    this.transferMode = 'idle';
    this.transferText = '';
    this.showUndoNotice(summary, true);
  }

  private async refreshRules(): Promise<void> {
    if (this.destroyed || this.transferMode !== 'rules') return;
    const gen = ++this.previewGen;
    const current = () =>
      !this.destroyed && gen === this.previewGen && this.transferMode === 'rules';
    this.transferText = '';
    this.transferMessage = 'Compiling rules...';
    const ok = typeof chrome !== 'undefined';
    const state = this.state;
    try {
      const dnr = ok ? chrome.declarativeNetRequest : undefined;
      const [tabIdsByGroup, regexFiltersByGroup, appendRegexes] = await Promise.all([
        ok && chrome.tabs?.query
          ? resolveTabIdsByGroup(state, (q) => chrome.tabs.query(q))
          : undefined,
        dnr?.isRegexSupported
          ? resolveRegexFiltersByGroup(state, (o) => dnr.isRegexSupported(o))
          : undefined,
        dnr?.isRegexSupported
          ? resolveAppendRegexes(state, (o) => dnr.isRegexSupported(o))
          : undefined,
      ]);
      if (!current()) return;
      const rules = compileDynamicRules(state, {
        tabIdsByGroup,
        regexFiltersByGroup,
        appendRegexes,
      });
      this.transferText = JSON.stringify(rules, null, 2);
      this.transferMessage = pluralize(rules.length, 'compiled rule');
    } catch (error) {
      if (current()) this.transferMessage = `Preview failed: ${toErrorMessage(error)}`;
    }
  }

  private stepHistory(dir: -1 | 1): void {
    const target = dir < 0 ? this.history.past.at(-1) : this.history.future[0];
    if (!target) return;
    this.lastCoalesce.key = undefined;
    this.dismissUndoNotice();
    this.history =
      dir < 0
        ? {
            past: this.history.past.slice(0, -1),
            future: [this.state, ...this.history.future.slice(0, 49)],
          }
        : {
            past: [...this.history.past.slice(-49), this.state],
            future: this.history.future.slice(1),
          };
    this.applyLocal(target);
  }

  private applyLocal(next: HeaderState): void {
    this.state = next;
    this.schedule(next);
    this.syncClockTimer();
    void this.refreshRules();
  }

  private async queryCurrentTab(): Promise<ActiveTabInfo | null> {
    if (typeof chrome === 'undefined' || !chrome.tabs?.query) return null;
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const u = tab?.url ? new URL(tab.url) : null;
      if (!u || (u.protocol !== 'http:' && u.protocol !== 'https:')) return null;
      return {
        url: tab.url!,
        hostname: u.hostname,
        tabId: tab.id,
        windowId: tab.windowId,
        groupId: tab.groupId,
      };
    } catch {
      return null;
    }
  }

  private schedule(next: HeaderState, silent = false): void {
    if (!this.loaded) return;
    this.connect();
    this.receivedExternal = false;
    if (!isStateReadyToApply(next)) {
      this.saver.cancelPending();
      if (!silent) {
        this.silentSelection = false;
        this.saveState = 'pending';
        this.saveError = '';
      }
      void persistHeaderDraft(next, { sourceId: this.sourceId }).catch((err) => {
        if (this.destroyed || this.state !== next) return;
        this.silentSelection = false;
        this.saveState = 'error';
        this.saveError = `Draft could not be saved: ${toErrorMessage(err)}`;
      });
      return;
    }
    if (!silent) this.silentSelection = false;
    this.saver.schedule(next);
  }

  private acceptExternalState(next: HeaderState): void {
    if (JSON.stringify(next) === JSON.stringify(this.state)) return;
    const prev = this.state;
    this.lastCoalesce.key = undefined;
    const recover =
      this.saveState === 'pending' || this.saveState === 'error' || this.saveState === 'saving';
    this.receivedExternal = true;
    this.silentSelection = false;
    this.saver.cancelPending();
    void discardMatchingHeaderDraft(prev, this.sourceId).catch((error) => {
      this.actionError = `Could not clear the old draft: ${toErrorMessage(error)}`;
    });
    this.dismissUndoNotice();
    this.state = next;
    this.history = { past: recover ? [prev] : [], future: [] };
    if (recover) this.showUndoNotice('Profiles changed elsewhere. Undo to restore your edits.');
    this.saveState = 'saved';
    this.saveError = '';
    this.syncClockTimer();
    void this.refreshRules();
  }

  private syncClockTimer(): void {
    window.clearTimeout(this.timers.clock);
    if (this.destroyed) return;
    const now = Date.now();
    this.clockNow = now;
    const upcoming = this.state.groups
      .filter((g) => g.autoOffAt && g.autoOffAt > now)
      .map((g) => g.autoOffAt!);
    if (!upcoming.length) return;
    const delay = Math.min(30_000, Math.max(1_000, Math.min(...upcoming) - now));
    this.timers.clock = window.setTimeout(() => {
      if (this.destroyed) return;
      const prev = this.clockNow;
      this.clockNow = Date.now();
      if (
        this.state.groups.some(
          (g) => g.enabled && g.autoOffAt && g.autoOffAt > prev && g.autoOffAt <= this.clockNow,
        )
      ) {
        void this.refreshRules();
      }
      this.syncClockTimer();
    }, delay);
  }
}
