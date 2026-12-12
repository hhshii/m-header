import { toErrorMessage } from './utils';

export type DebouncedSaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'error';

type SaveResult = { ok: boolean; error?: string };
type Options<T> = {
  delayMs: number;
  save: (value: T) => Promise<SaveResult>;
  onSchedule?: (value: T) => void | Promise<void>;
  onStatus?: (status: DebouncedSaveStatus, error?: string) => void;
};

export function createDebouncedSaver<T>({ delayMs, save, onSchedule, onStatus }: Options<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: { value: T } | undefined;
  let failed: { value: T } | undefined;
  let ready = false;
  let inFlight: Promise<void> | undefined;
  let revision = 0;

  const notify = (status: DebouncedSaveStatus, error?: string) => onStatus?.(status, error);
  const clearTimer = () => {
    clearTimeout(timer);
    timer = undefined;
  };

  function schedule(value: T) {
    clearTimer();
    const edit = ++revision;
    pending = { value };
    failed = undefined;
    ready = false;
    notify('pending');
    if (onSchedule) {
      try {
        void Promise.resolve(onSchedule(value)).catch((err) => {
          if (edit === revision && pending)
            notify(
              'error',
              `Draft could not be saved: ${toErrorMessage(err, 'Unknown save error')}`,
            );
        });
      } catch (err) {
        notify('error', `Draft could not be saved: ${toErrorMessage(err, 'Unknown save error')}`);
      }
    }
    timer = setTimeout(() => {
      timer = undefined;
      ready = true;
      void startReadySave();
    }, delayMs);
  }

  function cancelPending() {
    clearTimer();
    revision++;
    pending = undefined;
    failed = undefined;
    ready = false;
  }

  function startReadySave(): Promise<void> {
    if (inFlight) return inFlight;
    if (!pending || !ready) return Promise.resolve();
    const edit = revision;
    const { value } = pending;
    pending = undefined;
    ready = false;
    notify('saving');

    inFlight = (async () => {
      let result: SaveResult;
      try {
        result = await save(value);
      } catch (err) {
        result = { ok: false, error: toErrorMessage(err, 'Unknown save error') };
      }
      if (edit !== revision) return;
      if (result.ok) {
        failed = undefined;
        notify('saved');
      } else {
        failed = { value };
        notify('error', result.error || 'Save failed without an error message.');
      }
    })().finally(() => {
      inFlight = undefined;
      if (ready) void startReadySave();
    });
    return inFlight;
  }

  async function flush() {
    clearTimer();
    if (pending) ready = true;
    while (inFlight || (pending && ready)) {
      await (inFlight ?? startReadySave());
    }
  }

  async function retry() {
    if (!failed || inFlight) return;
    pending = failed;
    ready = true;
    await flush();
  }

  return { schedule, cancelPending, flush, retry, dispose: flush };
}
