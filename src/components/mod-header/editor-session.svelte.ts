import { createDebouncedSaver, type DebouncedSaveStatus } from '@/lib/debounced-save';
import { compileDynamicRules, countEnabledGroupRules } from '@/lib/dnr';
import { createId } from '@/lib/ids';
import {
  mergePortableState,
  parsePortableState,
  stringifyPortableState,
} from '@/lib/portable-state';
import { DEFAULT_STATE } from '@/lib/sample-state';
import {
  discardMatchingHeaderDraft,
  loadHeaderDraft,
  loadHeaderState,
  persistHeaderDraft,
  saveHeaderState,
  subscribeHeaderState,
} from '@/lib/storage';
import type { HeaderGroup, HeaderState } from '@/lib/types';
import { validateHeaderState, type ValidationIssue } from '@/lib/validation';
import { resolveTabIdsByGroup } from '@/lib/browser-scope';
import { resolveRegexFiltersByGroup } from '@/lib/regex-filters';
import {
  evaluateTabMatch,
  isStateReadyToApply,
  pluralize,
  type ActiveTabInfo,
  type TabMatchSummary,
} from './editor-utils';

type History = { past: HeaderState[]; future: HeaderState[] };
export type TransferMode = 'idle' | 'export' | 'import' | 'rules';
export type CommitOptions = { coalesceKey?: string };
export type UndoNotice = { message: string; canUndo: boolean };

const TYPING_COALESCE_MS = 600;
const REFRESH_DEBOUNCE_MS = 150;
const UNDO_NOTICE_MS = 6_000;
const CLOCK_MAX_INTERVAL_MS = 30_000;

export class EditorSession {
  state = $state.raw<HeaderState>(DEFAULT_STATE);
  loaded = $state(false);
  saveState = $state<DebouncedSaveStatus>('idle');
  saveError = $state('');
  actionError = $state('');
  actionPickerMode = $state<'mods' | 'filters' | null>(null);
  transferMode = $state<TransferMode>('idle');
  transferText = $state('');
  transferMessage = $state('');
  importMode = $state<'replace' | 'merge'>('merge');
  clockNow = $state(Date.now());
  compiledRules = $state.raw<chrome.declarativeNetRequest.Rule[]>([]);
  history = $state.raw<History>({ past: [], future: [] });
  undoNotice = $state<UndoNotice | null>(null);
  currentTab = $state<ActiveTabInfo | null>(null);

  readonly sourceId = createId('editor');
  private unsubscribe?: () => void;
  private editorPort?: chrome.runtime.Port;
  private previewGeneration = 0;
  private clockTimer?: number;
  private refreshTimer?: number;
  private undoNoticeTimer?: number;
  private lastCoalesceKey?: string;
  private lastCoalesceAt = 0;
  private destroyed = false;
  private externalGeneration = 0;
  private silentSelectionSave = false;
  private readonly saver = createDebouncedSaver<HeaderState>({
    delayMs: 450,
    onSchedule: (state) => persistHeaderDraft(state, { sourceId: this.sourceId }),
    save: (state) => this.saveAndReconcileExternalState(state),
    onStatus: (status, error) => {
      if (this.silentSelectionSave) {
        if (status === 'error') {
          this.silentSelectionSave = false;
          this.saveState = status;
          this.saveError = error || '';
        } else if (status === 'saved') {
          this.silentSelectionSave = false;
        }
        return;
      }
      if (status === 'saved' && !isStateReadyToApply(this.state)) {
        this.saveState = 'pending';
        this.saveError = '';
        return;
      }
      this.saveState = status;
      this.saveError = error || '';
    },
  });

  get activeGroup(): HeaderGroup {
    return (
      this.state.groups.find((group) => group.id === this.state.activeGroupId) ||
      this.state.groups[0]
    );
  }

  get activeGroupNumber(): number {
    return Math.max(
      1,
      this.state.groups.findIndex((group) => group.id === this.activeGroup?.id) + 1,
    );
  }

  get activeGroupRuleCount(): number {
    return this.activeGroup ? countEnabledGroupRules(this.activeGroup, this.clockNow) : 0;
  }

  get issueList(): ValidationIssue[] {
    return validateHeaderState(this.state);
  }

  get issues(): Map<string, string> {
    return new Map(this.issueList.map((issue) => [issue.itemId, issue.message]));
  }

  get tabMatch(): TabMatchSummary | null {
    if (!this.currentTab) return null;
    return evaluateTabMatch(this.state, this.currentTab, this.clockNow);
  }

  async initialize(): Promise<void> {
    if (typeof chrome !== 'undefined' && chrome.runtime?.connect) {
      try {
        this.editorPort = chrome.runtime.connect({ name: 'm-header-editor' });
      } catch {
        this.editorPort = undefined;
      }
    }

    let externalDuringLoad: HeaderState | undefined;
    this.unsubscribe = subscribeHeaderState((next, metadata) => {
      if (metadata.sourceId === this.sourceId) return;
      if (!this.loaded) {
        externalDuringLoad = next;
        return;
      }
      this.acceptExternalState(next);
    });

    const [stored, draft, activeTab] = await Promise.all([
      loadHeaderState(),
      loadHeaderDraft(),
      this.queryCurrentTab(),
    ]);
    if (this.destroyed) return;
    this.currentTab = activeTab;
    this.state = externalDuringLoad || draft?.state || stored;
    this.loaded = true;
    if (draft && !externalDuringLoad) this.schedule(this.state);
    await this.refreshRules();
    if (this.destroyed) return;
    this.syncClockTimer();
  }

  destroy(): void {
    this.destroyed = true;
    this.unsubscribe?.();
    if (this.clockTimer) window.clearTimeout(this.clockTimer);
    if (this.refreshTimer) window.clearTimeout(this.refreshTimer);
    if (this.undoNoticeTimer) window.clearTimeout(this.undoNoticeTimer);
    try {
      this.editorPort?.disconnect();
    } catch {
      // Ignore already-disconnected runtime ports.
    }
    this.editorPort = undefined;
    void this.saver.dispose();
  }

  flush(): void {
    void this.saver.flush();
  }

  retry(): void {
    void this.saver.retry();
  }

  showUndoNotice(message: string, canUndo = true): void {
    if (this.undoNoticeTimer) window.clearTimeout(this.undoNoticeTimer);
    this.undoNotice = { message, canUndo };
    this.undoNoticeTimer = window.setTimeout(() => {
      this.undoNotice = null;
      this.undoNoticeTimer = undefined;
    }, UNDO_NOTICE_MS);
  }

  dismissUndoNotice(): void {
    if (this.undoNoticeTimer) {
      window.clearTimeout(this.undoNoticeTimer);
      this.undoNoticeTimer = undefined;
    }
    this.undoNotice = null;
  }

  selectGroup(groupId: string): void {
    if (groupId === this.state.activeGroupId) return;
    this.lastCoalesceKey = undefined;
    const saveSilently = this.saveState === 'idle' || this.saveState === 'saved';
    this.silentSelectionSave = saveSilently;
    this.state = { ...this.state, activeGroupId: groupId };
    this.schedule(this.state, { silent: saveSilently });
  }

  updateGroup(
    groupId: string,
    updater: (group: HeaderGroup) => HeaderGroup,
    options?: CommitOptions,
  ): void {
    this.commit(
      (current) => ({
        ...current,
        groups: current.groups.map((group) => (group.id === groupId ? updater(group) : group)),
      }),
      options,
    );
  }

  updateActive(updater: (group: HeaderGroup) => HeaderGroup, options?: CommitOptions): void {
    this.updateGroup(this.activeGroup.id, updater, options);
  }

  commit(updater: (state: HeaderState) => HeaderState, options: CommitOptions = {}): void {
    const current = this.state;
    const next = updater(current);
    const now = Date.now();
    const shouldCoalesce =
      Boolean(options.coalesceKey) &&
      options.coalesceKey === this.lastCoalesceKey &&
      now - this.lastCoalesceAt <= TYPING_COALESCE_MS &&
      this.history.past.length > 0;

    if (shouldCoalesce) {
      this.history = { past: this.history.past, future: [] };
      this.lastCoalesceAt = now;
    } else {
      this.history = { past: [...this.history.past.slice(-49), current], future: [] };
      this.lastCoalesceKey = options.coalesceKey;
      this.lastCoalesceAt = options.coalesceKey ? now : 0;
    }

    this.state = next;
    this.schedule(next);
    this.syncClockTimer();
    this.scheduleRefreshRules();
  }

  undo(): void {
    const previous = this.history.past.at(-1);
    if (!previous) return;
    this.lastCoalesceKey = undefined;
    this.dismissUndoNotice();
    this.history = {
      past: this.history.past.slice(0, -1),
      future: [this.state, ...this.history.future.slice(0, 49)],
    };
    this.state = previous;
    this.schedule(previous);
    this.syncClockTimer();
    this.scheduleRefreshRules();
  }

  redo(): void {
    const next = this.history.future[0];
    if (!next) return;
    this.lastCoalesceKey = undefined;
    this.dismissUndoNotice();
    this.history = {
      past: [...this.history.past.slice(-49), this.state],
      future: this.history.future.slice(1),
    };
    this.state = next;
    this.schedule(next);
    this.syncClockTimer();
    this.scheduleRefreshRules();
  }

  moveGroup(fromId: string, toId: string): void {
    if (fromId === toId) return;
    this.commit((current) => {
      const groups = [...current.groups];
      const from = groups.findIndex((group) => group.id === fromId);
      const to = groups.findIndex((group) => group.id === toId);
      if (from < 0 || to < 0) return current;
      const [moved] = groups.splice(from, 1);
      groups.splice(to, 0, moved);
      return { ...current, groups };
    });
  }

  openExport(): void {
    this.transferText = stringifyPortableState(this.state);
    this.transferMessage = 'Export ready';
    this.transferMode = 'export';
  }

  openImport(): void {
    this.transferText = '';
    this.transferMessage = '';
    this.importMode = 'merge';
    this.transferMode = 'import';
  }

  inspectRules(): void {
    void this.refreshRules().then(() => {
      if (this.destroyed || this.transferMode !== 'rules') return;
      this.transferText = JSON.stringify(this.compiledRules, null, 2);
      this.transferMessage = `${pluralize(this.compiledRules.length, 'compiled rule')}`;
    });
    this.transferText = JSON.stringify(this.compiledRules, null, 2);
    this.transferMessage = `${pluralize(this.compiledRules.length, 'compiled rule')}`;
    this.transferMode = 'rules';
  }

  applyImport(): void {
    const result = parsePortableState(this.transferText);
    if (!result.ok) {
      this.transferMessage = result.error;
      return;
    }
    const mode = this.importMode;
    const next = mode === 'merge' ? mergePortableState(this.state, result.state) : result.state;
    this.commit(() => next);
    const summary = `${mode === 'merge' ? 'Merged' : 'Replaced with'} ${pluralize(result.state.groups.length, 'profile')}`;
    this.transferMessage = summary;
    this.transferMode = 'idle';
    this.transferText = '';
    this.showUndoNotice(summary, true);
  }

  scheduleRefreshRules(): void {
    if (this.destroyed) return;
    if (this.refreshTimer) window.clearTimeout(this.refreshTimer);
    this.refreshTimer = window.setTimeout(() => {
      this.refreshTimer = undefined;
      void this.refreshRules();
    }, REFRESH_DEBOUNCE_MS);
  }

  async refreshRules(): Promise<void> {
    const generation = ++this.previewGeneration;
    const [tabIdsByGroup, regexFiltersByGroup] = await Promise.all([
      typeof chrome !== 'undefined' && chrome.tabs?.query
        ? resolveTabIdsByGroup(this.state, (query) => chrome.tabs.query(query))
        : Promise.resolve(undefined),
      typeof chrome !== 'undefined' && chrome.declarativeNetRequest?.isRegexSupported
        ? resolveRegexFiltersByGroup(this.state, (options) =>
            chrome.declarativeNetRequest.isRegexSupported(options),
          )
        : Promise.resolve(undefined),
    ]);
    if (this.destroyed || generation !== this.previewGeneration || !this.activeGroup) return;
    const context = { tabIdsByGroup, regexFiltersByGroup, now: this.clockNow };
    this.compiledRules = compileDynamicRules(this.state, context);
  }

  private async queryCurrentTab(): Promise<ActiveTabInfo | null> {
    if (typeof chrome === 'undefined' || !chrome.tabs?.query) return null;
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.url) return null;
      const parsed = new URL(tab.url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
      return {
        url: tab.url,
        hostname: parsed.hostname,
        tabId: tab.id,
        windowId: tab.windowId,
        groupId: tab.groupId,
      };
    } catch {
      return null;
    }
  }

  private schedule(next: HeaderState, options: { silent?: boolean } = {}): void {
    if (!this.loaded) return;

    if (!isStateReadyToApply(next)) {
      this.saver.cancelPending();
      if (!options.silent) {
        this.silentSelectionSave = false;
        this.saveState = 'pending';
        this.saveError = '';
      }
      void persistHeaderDraft(next, { sourceId: this.sourceId }).catch((error: unknown) => {
        this.silentSelectionSave = false;
        this.saveState = 'error';
        this.saveError = `Draft could not be saved: ${error instanceof Error ? error.message : String(error)}`;
      });
      return;
    }

    if (!options.silent) this.silentSelectionSave = false;
    this.saver.schedule(next);
  }

  private acceptExternalState(next: HeaderState): void {
    if (JSON.stringify(next) === JSON.stringify(this.state)) return;
    const previous = this.state;
    this.lastCoalesceKey = undefined;
    this.externalGeneration += 1;
    this.saver.cancelPending();
    void discardMatchingHeaderDraft(previous, this.sourceId);
    this.state = next;
    this.history = { past: [], future: [] };
    this.saveState = 'saved';
    this.saveError = '';
    this.syncClockTimer();
    this.scheduleRefreshRules();
  }

  private async saveAndReconcileExternalState(state: HeaderState) {
    let generation = this.externalGeneration;
    let result = await saveHeaderState(state, { sourceId: this.sourceId });

    while (result.ok && generation !== this.externalGeneration && !this.destroyed) {
      generation = this.externalGeneration;
      result = await saveHeaderState(this.state, { sourceId: this.sourceId });
    }

    return result;
  }

  private syncClockTimer(): void {
    if (this.clockTimer) {
      window.clearTimeout(this.clockTimer);
      this.clockTimer = undefined;
    }
    if (this.destroyed) return;

    const now = Date.now();
    const upcomingExpiries = this.state.groups
      .filter(
        (group) => group.enabled && typeof group.autoOffAt === 'number' && group.autoOffAt > now,
      )
      .map((group) => group.autoOffAt as number);

    if (upcomingExpiries.length === 0) return;

    const soonest = Math.min(...upcomingExpiries);
    const msUntilExpiry = soonest - now;
    const delay = Math.min(CLOCK_MAX_INTERVAL_MS, Math.max(1_000, msUntilExpiry));

    this.clockTimer = window.setTimeout(() => {
      this.clockTimer = undefined;
      if (this.destroyed) return;
      const prevNow = this.clockNow;
      const nextNow = Date.now();
      this.clockNow = nextNow;
      const crossedExpiry = this.state.groups.some(
        (group) =>
          group.enabled &&
          typeof group.autoOffAt === 'number' &&
          group.autoOffAt > prevNow &&
          group.autoOffAt <= nextNow,
      );
      if (crossedExpiry) {
        this.scheduleRefreshRules();
      }
      this.syncClockTimer();
    }, delay);
  }
}
