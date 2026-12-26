import * as storage from '@/lib/storage';
import { currentPage } from '@/lib/browser-scope';
import { createDebouncedSaver, type DebouncedSaveStatus } from '@/lib/debounced-save';
import { compileDynamicRules, resolveRuleContext } from '@/lib/dnr';
import { DEFAULT_STATE, nextExpiry, type HeaderGroup, type HeaderState } from '@/lib/types';
import { createId, sameValue, toErrorMessage } from '@/lib/utils';
import { validateHeaderState, type ValidationIssue } from '@/lib/validation';
import { evaluateTabMatch, pluralize, type ActiveTabInfo } from './editor-utils';

type Update<T> = (value: T) => T;
type Stack = 'past' | 'future';
const emptyIssues = { messages: new Map<string, string>(), totals: new Map<string, number>() };

export class EditorSession {
  state = $state.raw(DEFAULT_STATE);
  loaded = $state(false);
  loadError = $state('');
  actionError = $state('');
  saveError = $state('');
  saveState = $state<DebouncedSaveStatus>('idle');
  actionPickerMode = $state<'mods' | 'filters' | null>(null);
  transferMode = $state<'idle' | 'import' | 'export' | 'rules'>('idle');
  importMode = $state<'merge' | 'replace'>('merge');
  transferText = $state('');
  transferMessage = $state('');
  clockNow = $state(Date.now());
  history = $state.raw<Record<Stack, HeaderState[]>>({ past: [], future: [] });
  undoNotice = $state.raw<{ message: string; canUndo: boolean } | null>(null);
  private tab = $state.raw<ActiveTabInfo | null>(null);
  private validation = new WeakMap<HeaderGroup, ValidationIssue[]>();
  readonly sourceId = createId('editor');
  readonly activeGroup = $derived(
    this.state.groups.find((g) => g.id === this.state.activeGroupId) ?? this.state.groups[0],
  );
  readonly tabMatch = $derived(evaluateTabMatch(this.state, this.tab, this.clockNow));
  readonly issueList = $derived(validateHeaderState(this.state, this.clockNow, this.validation));
  readonly issues = $derived.by(() => {
    if (!this.issueList.length) return emptyIssues;
    const totals = new Map<string, number>();
    const messages = new Map<string, string>();
    for (const { groupId, itemId, message } of this.issueList) {
      totals.set(groupId, (totals.get(groupId) ?? 0) + 1);
      messages.set(itemId, message);
    }
    return { totals, messages };
  });
  private unsubscribe?: () => void;
  private port?: chrome.runtime.Port;
  private clock?: number;
  private notice?: number;
  private preview = 0;
  private external = false;
  private quiet = false;
  private coalesce?: string;
  private editedAt = 0;
  private readonly saver = createDebouncedSaver<HeaderState>({
    delayMs: 450,
    onSchedule: (s) => storage.persistHeaderDraft(s, this),
    save: (s) => storage.saveHeaderState(s, this),
    onStatus: (status, error = '') => {
      if (this.quiet && !error) return;
      this.saveState = status;
      this.saveError = error;
    },
  });

  async initialize(includeTab = true) {
    this.loadError = '';
    let latest: HeaderState | undefined;
    this.connect();
    try {
      this.unsubscribe = storage.subscribeHeaderState((s, meta) => {
        if (meta.sourceId === this.sourceId && !this.external) return;
        if (!this.loaded) latest = s;
        else this.accept(s);
      }, true);
      const [{ state: stored, draft }, tab] = await Promise.all([
        storage.loadEditorStorage(),
        includeTab ? currentPage().catch(() => null) : null,
      ]);
      if (!this.unsubscribe) return;
      this.tab = tab;
      this.loaded = true;
      this.replace(latest ?? draft?.state ?? stored, !!draft && !latest);
    } catch (e) {
      this.destroy();
      this.loadError = toErrorMessage(e);
    }
  }
  private connect() {
    if (this.port || typeof chrome === 'undefined') return;
    try {
      const port = (this.port = chrome.runtime?.connect?.({ name: 'm-header-editor' }));
      port?.onDisconnect.addListener(() => {
        if (port === this.port) this.port = undefined;
      });
    } catch {}
  }
  destroy() {
    this.preview++;
    this.flush();
    clearTimeout(this.clock);
    clearTimeout(this.notice);
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    try {
      this.port?.disconnect();
    } catch {}
    this.port = undefined;
  }
  flush = () => void this.saver.flush();
  retry = () => this.schedule(false, true);
  private schedule(quiet = false, immediate = false) {
    this.connect();
    this.external = false;
    this.quiet = quiet;
    const valid = !this.issueList.length;
    this.saver.schedule(this.state, valid, this.coalesce && valid ? 80 : 0);
    if (immediate) this.flush();
  }
  private accept(next: HeaderState) {
    const prev = this.state;
    if (sameValue(next, prev)) return;
    const recover = this.saveState !== 'saved' && this.saveState !== 'idle';
    this.external = true;
    this.saver.cancelPending();
    void storage
      .discardMatchingHeaderDraft(prev, this.sourceId)
      .catch((e) => (this.actionError = toErrorMessage(e)));
    this.history = { past: recover ? [prev] : [], future: [] };
    this.saveState = 'saved';
    this.saveError = '';
    this.replace(next, false);
    if (recover) this.showUndoNotice('Profiles changed elsewhere. Undo to restore your edits.');
  }
  private replace(next: HeaderState, save = true, key?: string) {
    this.coalesce = key;
    this.undoNotice = null;
    this.state = next;
    this.tick();
    if (save && this.loaded) this.schedule(false, !key && !next.syncEnabled);
  }
  private tick(expiry = false) {
    clearTimeout(this.clock);
    if (this.state.groups.some((g) => g.autoOffAt)) {
      const blocked = expiry && this.issueList.length;
      this.clockNow = Date.now();
      if (blocked && !this.issueList.length && this.saveState === 'pending') this.schedule();
      const when = nextExpiry(this.state, this.clockNow);
      if (when)
        this.clock = window.setTimeout(
          () => this.tick(true),
          Math.min(30000, when - this.clockNow),
        );
    }
    if (this.transferMode === 'rules') this.inspectRules();
  }

  showUndoNotice(message: string, canUndo = true) {
    clearTimeout(this.notice);
    this.undoNotice = { message, canUndo };
    this.notice = window.setTimeout(() => (this.undoNotice = null), 6000);
  }
  selectGroup(id: string) {
    if (id === this.state.activeGroupId || !this.state.groups.some((g) => g.id === id)) return;
    this.coalesce = undefined;
    this.state = { ...this.state, activeGroupId: id };
    this.schedule(this.saveState === 'idle' || this.saveState === 'saved');
  }
  updateGroup(id: string, update: Update<HeaderGroup>, key?: string) {
    const groups = this.state.groups.slice();
    const i = groups.findIndex((g) => g.id === id);
    if (i < 0) return;
    const next = update(groups[i]);
    if (next === groups[i]) return;
    groups[i] = next;
    this.commit((s) => ({ ...s, groups }), key);
  }
  updateActive = (u: Update<HeaderGroup>, k?: string) =>
    this.updateGroup(this.activeGroup.id, u, k);
  commit(update: Update<HeaderState>, key?: string) {
    const next = update(this.state);
    if (next === this.state) return;
    const now = Date.now();
    const merge = key && key === this.coalesce && now - this.editedAt <= 600;
    this.history = {
      past: merge ? this.history.past : [...this.history.past.slice(-49), this.state],
      future: [],
    };
    this.editedAt = now;
    this.replace(next, true, key);
  }
  moveGroup(fromId: string, toId: string) {
    const groups = this.state.groups.slice();
    const from = groups.findIndex((g) => g.id === fromId);
    const to = groups.findIndex((g) => g.id === toId);
    if (from < 0 || to < 0 || from === to) return;
    groups.splice(to, 0, ...groups.splice(from, 1));
    this.commit((s) => ({ ...s, groups }));
  }
  undo = () => this.step('past', 'future');
  redo = () => this.step('future', 'past');
  private step(from: Stack, to: Stack) {
    const target = this.history[from].at(-1);
    if (!target) return;
    const h = { ...this.history };
    h[from] = h[from].slice(0, -1);
    h[to] = [...h[to], this.state];
    this.history = h;
    this.replace(target);
  }
  openExport() {
    this.transferMode = 'export';
    this.transferText = storage.stringifyPortableState(this.state);
    this.transferMessage = 'Export ready';
  }
  openImport() {
    this.transferMode = 'import';
    this.importMode = 'merge';
    this.transferText = this.transferMessage = '';
  }
  applyImport() {
    const res = storage.parsePortableState(this.transferText);
    if (!res.ok) return void (this.transferMessage = res.error);
    const merge = this.importMode === 'merge';
    this.commit((s) =>
      merge
        ? storage.mergePortableState(s, res.state)
        : { ...res.state, syncEnabled: s.syncEnabled },
    );
    this.transferText = '';
    this.transferMode = 'idle';
    this.showUndoNotice(
      `${merge ? 'Merged' : 'Replaced with'} ${pluralize(res.state.groups.length, 'profile')}`,
    );
  }
  inspectRules = () => void this.refreshPreview();
  private async refreshPreview() {
    this.transferMode = 'rules';
    this.transferText = '';
    this.transferMessage = 'Compiling rules...';
    const ver = ++this.preview;
    const state = this.state;
    const ok = () => ver === this.preview && this.transferMode === 'rules';
    try {
      if (this.issueList.length) throw new Error(this.issueList[0].message);
      const ctx = await resolveRuleContext(state);
      if (!ok()) return;
      const rules = compileDynamicRules(state, ctx);
      this.transferText = JSON.stringify(rules, null, 2);
      this.transferMessage = pluralize(rules.length, 'compiled rule');
    } catch (e) {
      if (ok()) this.transferMessage = `Preview failed: ${toErrorMessage(e)}`;
    }
  }
}
