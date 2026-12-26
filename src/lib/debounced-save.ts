import { toErrorMessage } from './utils';

export type DebouncedSaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'error';
type Result = { ok: boolean; error?: string };
type Options<T> = {
  delayMs: number;
  save: (value: T) => Promise<Result>;
  onSchedule?: (value: T) => void | Promise<void>;
  onStatus?: (status: DebouncedSaveStatus, error?: string) => void;
};

export function createDebouncedSaver<T>({ delayMs, save, onSchedule, onStatus }: Options<T>) {
  type Edit = { value: T };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let draftTimer: ReturnType<typeof setTimeout> | undefined;
  let current: Edit | undefined;
  let pending: Edit | undefined;
  let failed: Edit | undefined;
  let saving: Promise<void> | undefined;

  function cancelPending() {
    clearTimeout(timer);
    clearTimeout(draftTimer);
    current = pending = failed = undefined;
  }
  async function writeDraft(edit: Edit, canApply: boolean) {
    try {
      await onSchedule?.(edit.value);
    } catch (e) {
      if (edit === current && (pending || !canApply))
        onStatus?.('error', 'Draft could not be saved: ' + toErrorMessage(e));
    }
  }
  function schedule(value: T, canApply = true, draftDelayMs = 0) {
    cancelPending();
    const edit = (current = { value });
    if (canApply) {
      pending = edit;
      timer = setTimeout(() => void flush(), delayMs);
    }
    onStatus?.('pending', undefined);
    if (!onSchedule) return;
    if (draftDelayMs > 0)
      draftTimer = setTimeout(() => void writeDraft(edit, canApply), draftDelayMs);
    else void writeDraft(edit, canApply);
  }
  async function flush() {
    clearTimeout(timer);
    clearTimeout(draftTimer);
    const next = pending;
    while (saving) await saving;
    if (!next || next !== pending) return;
    pending = undefined;
    saving = (async () => {
      onStatus?.('saving', undefined);
      const res = await save(next.value).catch((e) => ({ ok: false, error: toErrorMessage(e) }));
      if (current !== next) return;
      if (res.ok) onStatus?.('saved', undefined);
      else {
        failed = next;
        onStatus?.('error', res.error || 'Save failed without an error message.');
      }
    })().finally(() => (saving = undefined));
    await saving;
  }
  function retry() {
    if (!failed || saving) return;
    pending = failed;
    failed = undefined;
    return flush();
  }
  return { schedule, cancelPending, flush, retry, dispose: flush };
}
