import { createDebouncedSaver, type DebouncedSaveStatus } from '@/lib/debounced-save';
import { compileDynamicRules } from '@/lib/dnr';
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
import { validateHeaderState } from '@/lib/validation';
import { resolveTabIdsByGroup } from '@/lib/browser-scope';
import { resolveRegexFiltersByGroup } from '@/lib/regex-filters';
import { isStateReadyToApply } from './editor-utils';

type History = { past: HeaderState[]; future: HeaderState[] };
export type TransferMode = 'idle' | 'export' | 'import' | 'rules';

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
  importMode = $state<'replace' | 'merge'>('replace');
  clockNow = $state(Date.now());
  compiledRules = $state.raw<chrome.declarativeNetRequest.Rule[]>([]);
  activeRules = $state.raw<chrome.declarativeNetRequest.Rule[]>([]);
  history = $state.raw<History>({ past: [], future: [] });

  readonly sourceId = createId('editor');
  private unsubscribe?: () => void;
  private previewGeneration = 0;
  private timer?: number;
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

  get issues(): Map<string, string> {
    return new Map(validateHeaderState(this.state).map((issue) => [issue.itemId, issue.message]));
  }

  async initialize(): Promise<void> {
    let externalDuringLoad: HeaderState | undefined;
    this.unsubscribe = subscribeHeaderState((next, metadata) => {
      if (metadata.sourceId === this.sourceId) return;
      if (!this.loaded) {
        externalDuringLoad = next;
        return;
      }
      this.acceptExternalState(next);
    });

    const [stored, draft] = await Promise.all([loadHeaderState(), loadHeaderDraft()]);
    if (this.destroyed) return;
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
    if (this.timer) window.clearInterval(this.timer);
    void this.saver.dispose();
  }

  flush(): void {
    void this.saver.flush();
  }

  retry(): void {
    void this.saver.retry();
  }

  selectGroup(groupId: string): void {
    if (groupId === this.state.activeGroupId) return;
    const saveSilently = this.saveState === 'idle' || this.saveState === 'saved';
    this.silentSelectionSave = saveSilently;
    this.state = { ...this.state, activeGroupId: groupId };
    this.schedule(this.state, { silent: saveSilently });
    void this.refreshRules();
  }

  updateGroup(groupId: string, updater: (group: HeaderGroup) => HeaderGroup): void {
    this.commit((current) => ({
      ...current,
      groups: current.groups.map((group) => (group.id === groupId ? updater(group) : group)),
    }));
  }

  updateActive(updater: (group: HeaderGroup) => HeaderGroup): void {
    this.updateGroup(this.activeGroup.id, updater);
  }

  commit(updater: (state: HeaderState) => HeaderState): void {
    const current = this.state;
    const next = updater(current);
    this.history = { past: [...this.history.past.slice(-49), current], future: [] };
    this.state = next;
    this.schedule(next);
    this.syncClockTimer();
    void this.refreshRules();
  }

  undo(): void {
    const previous = this.history.past.at(-1);
    if (!previous) return;
    this.history = {
      past: this.history.past.slice(0, -1),
      future: [this.state, ...this.history.future.slice(0, 49)],
    };
    this.state = previous;
    this.schedule(previous);
    this.syncClockTimer();
    void this.refreshRules();
  }

  redo(): void {
    const next = this.history.future[0];
    if (!next) return;
    this.history = {
      past: [...this.history.past.slice(-49), this.state],
      future: this.history.future.slice(1),
    };
    this.state = next;
    this.schedule(next);
    this.syncClockTimer();
    void this.refreshRules();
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
    this.transferMode = 'import';
  }

  inspectRules(): void {
    this.transferText = JSON.stringify(this.compiledRules, null, 2);
    this.transferMessage = `${this.compiledRules.length} compiled dynamic rules`;
    this.transferMode = 'rules';
  }

  applyImport(): void {
    const result = parsePortableState(this.transferText);
    if (!result.ok) {
      this.transferMessage = result.error;
      return;
    }
    const next =
      this.importMode === 'merge' ? mergePortableState(this.state, result.state) : result.state;
    this.commit(() => next);
    this.transferMessage = `${this.importMode === 'merge' ? 'Merged' : 'Imported'} ${result.state.groups.length} profiles`;
    this.transferMode = 'idle';
    this.transferText = '';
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
    if (generation !== this.previewGeneration || !this.activeGroup) return;
    const context = { tabIdsByGroup, regexFiltersByGroup, now: this.clockNow };
    this.compiledRules = compileDynamicRules(this.state, context);
    this.activeRules = compileDynamicRules(
      { activeGroupId: this.activeGroup.id, groups: [this.activeGroup] },
      context,
    );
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
    this.externalGeneration += 1;
    this.saver.cancelPending();
    void discardMatchingHeaderDraft(previous, this.sourceId);
    this.state = next;
    this.history = { past: [], future: [] };
    this.saveState = 'saved';
    this.saveError = '';
    this.syncClockTimer();
    void this.refreshRules();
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
    const needsTimer = this.state.groups.some((group) => group.autoOffAt);
    if (needsTimer && !this.timer) {
      this.timer = window.setInterval(() => {
        this.clockNow = Date.now();
        void this.refreshRules();
      }, 1_000);
    } else if (!needsTimer && this.timer) {
      window.clearInterval(this.timer);
      this.timer = undefined;
    }
  }
}
