export type DebouncedSaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'error';

export type DebouncedSaveResult = {
  ok: boolean;
  error?: string;
};

type DebouncedSaverOptions<T> = {
  delayMs: number;
  save: (value: T) => Promise<DebouncedSaveResult>;
  onSchedule?: (value: T) => void | Promise<void>;
  onStatus?: (status: DebouncedSaveStatus, error?: string) => void;
};

export type DebouncedSaver<T> = {
  schedule: (value: T) => void;
  cancelPending: () => void;
  flush: () => Promise<void>;
  retry: () => Promise<void>;
  dispose: () => Promise<void>;
};

export function createDebouncedSaver<T>({
  delayMs,
  save,
  onSchedule,
  onStatus,
}: DebouncedSaverOptions<T>): DebouncedSaver<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pendingValue: T | undefined;
  let hasPendingValue = false;
  let pendingIsReady = false;
  let inFlight: Promise<void> | undefined;
  let failedValue: T | undefined;
  let hasFailedValue = false;

  function notify(status: DebouncedSaveStatus, error?: string) {
    onStatus?.(status, error);
  }

  function clearDelay() {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
  }

  function schedule(value: T) {
    clearDelay();
    pendingValue = value;
    hasPendingValue = true;
    pendingIsReady = false;
    notify('pending');
    persistScheduledValue(value);

    timer = setTimeout(() => {
      timer = undefined;
      pendingIsReady = true;
      void startReadySave();
    }, delayMs);
  }

  function persistScheduledValue(value: T) {
    if (!onSchedule) return;

    try {
      void Promise.resolve(onSchedule(value)).catch((error: unknown) => {
        notify('error', `Draft could not be saved: ${toErrorMessage(error)}`);
      });
    } catch (error) {
      notify('error', `Draft could not be saved: ${toErrorMessage(error)}`);
    }
  }

  function cancelPending() {
    clearDelay();
    pendingValue = undefined;
    hasPendingValue = false;
    pendingIsReady = false;
  }

  function startReadySave(): Promise<void> {
    if (inFlight) return inFlight;
    if (!hasPendingValue || !pendingIsReady) return Promise.resolve();

    const value = pendingValue as T;
    pendingValue = undefined;
    hasPendingValue = false;
    pendingIsReady = false;
    notify('saving');

    const operation = (async () => {
      let result: DebouncedSaveResult;

      try {
        result = await save(value);
      } catch (error) {
        result = {
          ok: false,
          error: toErrorMessage(error),
        };
      }

      if (hasPendingValue) {
        notify('pending');
      } else if (result.ok) {
        failedValue = undefined;
        hasFailedValue = false;
        notify('saved');
      } else {
        failedValue = value;
        hasFailedValue = true;
        notify('error', result.error || 'Save failed without an error message.');
      }
    })();

    inFlight = operation.finally(() => {
      inFlight = undefined;
      if (pendingIsReady) void startReadySave();
    });

    return inFlight;
  }

  async function flush() {
    clearDelay();
    if (hasPendingValue) pendingIsReady = true;

    while (inFlight || (hasPendingValue && pendingIsReady)) {
      if (inFlight) {
        await inFlight;
      } else {
        await startReadySave();
      }
    }
  }

  async function dispose() {
    await flush();
  }

  async function retry() {
    if (!hasFailedValue || inFlight) return;
    pendingValue = failedValue;
    hasPendingValue = true;
    pendingIsReady = true;
    await flush();
  }

  return { schedule, cancelPending, flush, retry, dispose };
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  if (typeof error === 'string' && error.trim()) return error;
  if (typeof error === 'number' || typeof error === 'boolean') return String(error);
  return 'Unknown save error';
}
