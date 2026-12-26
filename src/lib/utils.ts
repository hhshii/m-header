export { dequal as sameValue } from 'dequal/lite';
export const CONTROL_CHARS = /[\r\n\0]/;
export const hasChromeStorage = () => typeof chrome !== 'undefined' && !!chrome.storage?.local;

export function createId(prefix: string) {
  return prefix + '-' + (crypto.randomUUID?.() ?? Date.now() + '-' + Math.random());
}

export function toErrorMessage(error: unknown, fallback = 'Unknown error') {
  if (error instanceof Error) return error.message.trim() ? error.message : fallback;
  if (typeof error === 'string' && error.trim()) return error;
  return typeof error === 'number' || typeof error === 'boolean' ? String(error) : fallback;
}

export function createSerialQueue() {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const next = tail.then(task);
    tail = next.catch(() => undefined);
    return next;
  };
}
