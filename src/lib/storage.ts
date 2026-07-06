import { DEFAULT_STATE } from './sample-state';
import type { HeaderOperation, HeaderState, SaveResult } from './types';

const STORAGE_KEY = 'mHeaderState';

export async function loadHeaderState(): Promise<HeaderState> {
  if (!hasChromeStorage()) {
    return loadFromLocalStorage();
  }

  const result = await chrome.storage.local.get(STORAGE_KEY);
  return normalizeState(result[STORAGE_KEY]);
}

export async function saveHeaderState(state: HeaderState): Promise<SaveResult> {
  const normalized = normalizeState(state);

  if (!hasChromeStorage()) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
    return { ok: true, ruleCount: 0 };
  }

  await chrome.storage.local.set({ [STORAGE_KEY]: normalized });
  const response = await chrome.runtime.sendMessage({ type: 'M_HEADER_REFRESH_RULES' });
  return normalizeSaveResult(response);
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
    return normalizeState(JSON.parse(raw));
  } catch {
    return DEFAULT_STATE;
  }
}

function normalizeState(value: unknown): HeaderState {
  const candidate = value as Partial<HeaderState> | undefined;
  if (!candidate?.groups?.length) return DEFAULT_STATE;

  const groups = candidate.groups.map((group, index) => {
    const headers = Array.isArray(group.headers)
      ? group.headers.map((header, headerIndex) => {
          const operation: HeaderOperation =
            header.operation === 'append' || header.operation === 'remove'
              ? header.operation
              : 'set';

          return {
            id: String(header.id || `header-${index + 1}-${headerIndex + 1}`),
            enabled: header.enabled !== false,
            name: String(header.name || ''),
            value: String(header.value || ''),
            operation,
          };
        })
      : [];

    return {
      id: String(group.id || `profile-${index + 1}`),
      name: String(group.name || `Profile ${index + 1}`),
      enabled: group.enabled !== false,
      headers,
      filters: Array.isArray(group.filters)
        ? group.filters.map((filter, filterIndex) => ({
            id: String(filter.id || `filter-${index + 1}-${filterIndex + 1}`),
            enabled: filter.enabled !== false,
            pattern: String(filter.pattern || ''),
          }))
        : [],
    };
  });

  return {
    activeGroupId: groups.find((group) => group.id === candidate.activeGroupId)?.id || groups[0].id,
    groups,
  };
}

function normalizeSaveResult(value: unknown): SaveResult {
  const result = value as SaveResult | undefined;
  return {
    ok: Boolean(result?.ok),
    ruleCount: Number(result?.ruleCount || 0),
    error: result?.error,
  };
}
