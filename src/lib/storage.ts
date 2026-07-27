import { DEFAULT_STATE } from './sample-state';
import { normalizeResourceTypes } from './resource-types';
import type { HeaderOperation, HeaderState, SaveResult } from './types';

const STORAGE_KEY = 'mHeaderState';
const STORAGE_VERSION = 1;

type StoredHeaderState = {
  version: typeof STORAGE_VERSION;
  sourceId?: string;
  state: HeaderState;
};

type SaveHeaderStateOptions = {
  sourceId?: string;
};

type HeaderStateChangeMetadata = {
  sourceId?: string;
};

export async function loadHeaderState(): Promise<HeaderState> {
  if (!hasChromeStorage()) {
    return loadFromLocalStorage();
  }

  const result = await chrome.storage.local.get(STORAGE_KEY);
  return normalizeHeaderState(result[STORAGE_KEY]);
}

export async function saveHeaderState(
  state: HeaderState,
  options: SaveHeaderStateOptions = {},
): Promise<SaveResult> {
  const normalized = normalizeHeaderState(state);
  const stored = createStoredHeaderState(normalized, options.sourceId);

  if (!hasChromeStorage()) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
    return { ok: true, ruleCount: 0 };
  }

  await chrome.storage.local.set({ [STORAGE_KEY]: stored });
  const response = await chrome.runtime.sendMessage({ type: 'M_HEADER_REFRESH_RULES' });
  return normalizeSaveResult(response);
}

export function subscribeHeaderState(
  listener: (state: HeaderState, metadata: HeaderStateChangeMetadata) => void,
): () => void {
  if (!hasChromeStorage() || !chrome.storage.onChanged) return () => undefined;

  function handleStorageChange(
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ) {
    if (areaName !== 'local' || !(STORAGE_KEY in changes)) return;
    const stored = unwrapStoredHeaderState(changes[STORAGE_KEY].newValue);
    listener(normalizeHeaderState(stored.state), { sourceId: stored.sourceId });
  }

  chrome.storage.onChanged.addListener(handleStorageChange);
  return () => chrome.storage.onChanged.removeListener(handleStorageChange);
}

export async function ensureHeaderState(): Promise<HeaderState> {
  const state = await loadHeaderState();
  await saveHeaderState(state);
  return state;
}

function hasChromeStorage(): boolean {
  return typeof chrome !== 'undefined' && Boolean(chrome.storage?.local);
}

function loadFromLocalStorage(): HeaderState {
  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (!raw) return DEFAULT_STATE;

  try {
    return normalizeHeaderState(JSON.parse(raw));
  } catch {
    return DEFAULT_STATE;
  }
}

export function normalizeHeaderState(value: unknown): HeaderState {
  const candidate = unwrapStoredHeaderState(value).state as Partial<HeaderState> | undefined;
  if (!candidate?.groups?.length) return DEFAULT_STATE;

  const groups = candidate.groups.map((group, index) => {
    const legacyGroup = group as typeof group & {
      headers?: unknown[];
    };
    const requestSource = Array.isArray(group.requestHeaders)
      ? group.requestHeaders
      : legacyGroup.headers;

    return {
      id: String(group.id || `profile-${index + 1}`),
      name: String(group.name || `Profile ${index + 1}`),
      enabled: group.enabled !== false,
      requestHeaders: normalizeHeaders(requestSource, index, 'request'),
      responseHeaders: normalizeHeaders(group.responseHeaders, index, 'response'),
      filters: Array.isArray(group.filters)
        ? group.filters.map((filter, filterIndex) => ({
            id: String(filter.id || `filter-${index + 1}-${filterIndex + 1}`),
            enabled: filter.enabled !== false,
            pattern: String(filter.pattern || ''),
          }))
        : [],
      redirects: Array.isArray(group.redirects)
        ? group.redirects.map((redirect, redirectIndex) => ({
            id: String(redirect.id || `redirect-${index + 1}-${redirectIndex + 1}`),
            enabled: redirect.enabled !== false,
            targetUrl: String(redirect.targetUrl || ''),
          }))
        : [],
      resourceTypes: normalizeResourceTypes(group.resourceTypes),
    };
  });

  return {
    activeGroupId: groups.find((group) => group.id === candidate.activeGroupId)?.id || groups[0].id,
    groups,
  };
}

function createStoredHeaderState(state: HeaderState, sourceId?: string): StoredHeaderState {
  return {
    version: STORAGE_VERSION,
    ...(sourceId ? { sourceId } : {}),
    state,
  };
}

function unwrapStoredHeaderState(value: unknown): { state: unknown; sourceId?: string } {
  const candidate = value as Partial<StoredHeaderState> | undefined;
  if (candidate?.version === STORAGE_VERSION && 'state' in candidate) {
    return { state: candidate.state, sourceId: candidate.sourceId };
  }

  return { state: value };
}

function normalizeHeaders(value: unknown, groupIndex: number, scope: 'request' | 'response') {
  if (!Array.isArray(value)) return [];

  return value.map((header, headerIndex) => {
    const candidate = header as {
      id?: unknown;
      enabled?: unknown;
      name?: unknown;
      value?: unknown;
      operation?: unknown;
    };
    const operation: HeaderOperation =
      candidate.operation === 'append' || candidate.operation === 'remove'
        ? candidate.operation
        : 'set';

    return {
      id: String(candidate.id || `${scope}-header-${groupIndex + 1}-${headerIndex + 1}`),
      enabled: candidate.enabled !== false,
      name: String(candidate.name || ''),
      value: String(candidate.value || ''),
      operation,
    };
  });
}

function normalizeSaveResult(value: unknown): SaveResult {
  const result = value as SaveResult | undefined;
  const error =
    typeof result?.error === 'string' && result.error.trim()
      ? result.error
      : result
        ? 'The extension background worker could not apply the saved rules.'
        : 'The extension background worker did not return a save result.';

  return {
    ok: Boolean(result?.ok),
    ruleCount: Number(result?.ruleCount || 0),
    error: result?.ok ? undefined : error,
  };
}
