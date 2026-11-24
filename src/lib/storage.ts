import { DEFAULT_STATE } from './sample-state';
import { REQUEST_METHODS } from './request-methods';
import { normalizeResourceTypes } from './resource-types';
import type {
  BrowserScopeFilter,
  CookieEntry,
  CspDirective,
  DomainFilter,
  HeaderOperation,
  HeaderState,
  RequestMethod,
  SaveResult,
  UrlRedirect,
} from './types';

export const HEADER_STATE_STORAGE_KEY = 'mHeaderState';
export const HEADER_DRAFT_STORAGE_KEY = 'mHeaderDraft';
const STORAGE_VERSION = 2;

type StoredHeaderState = {
  version: 1 | typeof STORAGE_VERSION;
  sourceId?: string;
  state: HeaderState;
};

type SaveHeaderStateOptions = {
  sourceId?: string;
};

type HeaderStateChangeMetadata = {
  sourceId?: string;
};

export type HeaderDraft = {
  sourceId?: string;
  state: HeaderState;
};

export async function loadHeaderState(): Promise<HeaderState> {
  if (!hasChromeStorage()) {
    return loadFromLocalStorage();
  }

  const [local, synced] = await Promise.all([
    chrome.storage.local.get(HEADER_STATE_STORAGE_KEY),
    chrome.storage.sync?.get
      ? chrome.storage.sync.get(HEADER_STATE_STORAGE_KEY)
      : Promise.resolve({} as Record<string, unknown>),
  ]);
  if (synced[HEADER_STATE_STORAGE_KEY]) {
    const syncState = normalizeHeaderState(synced[HEADER_STATE_STORAGE_KEY]);
    if (syncState.syncEnabled) return syncState;
  }
  if (local[HEADER_STATE_STORAGE_KEY]) {
    return normalizeHeaderState(local[HEADER_STATE_STORAGE_KEY]);
  }
  return DEFAULT_STATE;
}

export async function loadHeaderDraft(): Promise<HeaderDraft | undefined> {
  let value: unknown;

  if (!hasChromeStorage()) {
    const raw = window.localStorage.getItem(HEADER_DRAFT_STORAGE_KEY);
    if (!raw) return undefined;
    try {
      value = JSON.parse(raw);
    } catch {
      return undefined;
    }
  } else {
    if (!chrome.storage.local.get) return undefined;
    value = (await chrome.storage.local.get(HEADER_DRAFT_STORAGE_KEY))[HEADER_DRAFT_STORAGE_KEY];
  }

  const draft = unwrapStoredHeaderState(value);
  return isDraftState(draft.state)
    ? { state: draft.state, ...(draft.sourceId ? { sourceId: draft.sourceId } : {}) }
    : undefined;
}

export async function persistHeaderDraft(
  state: HeaderState,
  options: SaveHeaderStateOptions = {},
): Promise<void> {
  const stored = createStoredHeaderState(state, options.sourceId);

  if (!hasChromeStorage()) {
    window.localStorage.setItem(HEADER_DRAFT_STORAGE_KEY, JSON.stringify(stored));
    return;
  }

  await chrome.storage.local.set({ [HEADER_DRAFT_STORAGE_KEY]: stored });
}

export async function persistCommittedHeaderState(
  state: HeaderState,
  options: SaveHeaderStateOptions = {},
): Promise<void> {
  const normalized = normalizeHeaderState(state);
  const stored = createStoredHeaderState(normalized, options.sourceId);

  if (!hasChromeStorage()) {
    window.localStorage.setItem(HEADER_STATE_STORAGE_KEY, JSON.stringify(stored));
    return;
  }

  const [previousStored, previousSynced] = await Promise.all([
    chrome.storage.local.get
      ? chrome.storage.local
          .get(HEADER_STATE_STORAGE_KEY)
          .then((value) => value[HEADER_STATE_STORAGE_KEY])
      : Promise.resolve(undefined),
    chrome.storage.sync?.get
      ? chrome.storage.sync
          .get(HEADER_STATE_STORAGE_KEY)
          .then((value) => value[HEADER_STATE_STORAGE_KEY])
      : Promise.resolve(undefined),
  ]);

  try {
    if (normalized.syncEnabled && chrome.storage.sync) {
      await chrome.storage.sync.set({ [HEADER_STATE_STORAGE_KEY]: stored });
    } else if (chrome.storage.sync?.remove) {
      await chrome.storage.sync.remove(HEADER_STATE_STORAGE_KEY);
    }
    await chrome.storage.local.set({ [HEADER_STATE_STORAGE_KEY]: stored });
  } catch (error) {
    await restoreStorageValue(chrome.storage.local, previousStored);
    if (chrome.storage.sync) await restoreStorageValue(chrome.storage.sync, previousSynced);
    throw error;
  }
}

export async function saveHeaderState(
  state: HeaderState,
  options: SaveHeaderStateOptions = {},
): Promise<SaveResult> {
  const normalized = normalizeHeaderState(state);

  if (!hasChromeStorage()) {
    await persistCommittedHeaderState(normalized, options);
    await discardMatchingHeaderDraft(state, options.sourceId);
    return { ok: true, ruleCount: 0 };
  }

  const previousState = await loadHeaderState().catch(() => DEFAULT_STATE);
  const response = normalizeSaveResult(
    await chrome.runtime.sendMessage({ type: 'M_HEADER_APPLY_STATE', state: normalized }),
  );
  if (!response.ok) return response;

  try {
    await persistCommittedHeaderState(normalized, options);
  } catch (error) {
    await chrome.runtime
      .sendMessage({
        type: 'M_HEADER_APPLY_STATE',
        state: previousState,
      })
      .catch(() => undefined);
    return {
      ok: false,
      ruleCount: 0,
      error: `Rules were rolled back because storage failed: ${toErrorMessage(error)}`,
    };
  }
  await discardMatchingHeaderDraft(state, options.sourceId);
  return response;
}

export function subscribeHeaderState(
  listener: (state: HeaderState, metadata: HeaderStateChangeMetadata) => void,
): () => void {
  if (!hasChromeStorage() || !chrome.storage.onChanged) return () => undefined;

  function handleStorageChange(
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ) {
    if ((areaName !== 'local' && areaName !== 'sync') || !(HEADER_STATE_STORAGE_KEY in changes)) {
      return;
    }
    if (areaName === 'sync' && changes[HEADER_STATE_STORAGE_KEY].newValue === undefined) return;
    const stored = unwrapStoredHeaderState(changes[HEADER_STATE_STORAGE_KEY].newValue);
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

export async function discardHeaderDraft(sourceId?: string): Promise<void> {
  const draft = await loadHeaderDraft();
  if (!draft || (sourceId && draft.sourceId !== sourceId)) return;
  await removeHeaderDraft();
}

function hasChromeStorage(): boolean {
  return typeof chrome !== 'undefined' && Boolean(chrome.storage?.local);
}

function loadFromLocalStorage(): HeaderState {
  const raw = window.localStorage.getItem(HEADER_STATE_STORAGE_KEY);
  if (!raw) return DEFAULT_STATE;

  try {
    return normalizeHeaderState(JSON.parse(raw));
  } catch {
    return DEFAULT_STATE;
  }
}

export async function discardMatchingHeaderDraft(
  state: HeaderState,
  sourceId?: string,
): Promise<void> {
  const draft = await loadHeaderDraft();
  if (!draft) return;
  if (sourceId && draft.sourceId !== sourceId) return;
  if (JSON.stringify(draft.state) !== JSON.stringify(state)) return;
  await removeHeaderDraft();
}

async function removeHeaderDraft(): Promise<void> {
  if (!hasChromeStorage()) {
    window.localStorage.removeItem(HEADER_DRAFT_STORAGE_KEY);
    return;
  }
  if (chrome.storage.local.remove) {
    await chrome.storage.local.remove(HEADER_DRAFT_STORAGE_KEY);
  }
}

async function restoreStorageValue(
  area: Pick<chrome.storage.StorageArea, 'remove' | 'set'>,
  value: unknown,
): Promise<void> {
  if (value !== undefined) {
    await area.set({ [HEADER_STATE_STORAGE_KEY]: value }).catch(() => undefined);
  } else if (area.remove) {
    await area.remove(HEADER_STATE_STORAGE_KEY).catch(() => undefined);
  }
}

function isDraftState(value: unknown): value is HeaderState {
  const candidate = value as Partial<HeaderState> | undefined;
  return Boolean(candidate && Array.isArray(candidate.groups) && candidate.groups.length > 0);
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
            matchType:
              filter.matchType === 'regex' ||
              (!filter.matchType &&
                String(filter.pattern || '')
                  .trim()
                  .startsWith('^'))
                ? ('regex' as const)
                : ('contains' as const),
          }))
        : [],
      domainFilters: normalizeDomainFilters(group.domainFilters, index),
      browserFilters: normalizeBrowserFilters(group.browserFilters, index),
      requestMethods: normalizeRequestMethods(group.requestMethods),
      requestCookies: normalizeCookies(group.requestCookies, index, 'request'),
      responseCookies: normalizeCookies(group.responseCookies, index, 'response'),
      cspDirectives: normalizeCspDirectives(group.cspDirectives, index),
      redirects: normalizeRedirects(group.redirects, index),
      resourceTypes: normalizeResourceTypes(group.resourceTypes),
      ...(isPositiveNumber(group.autoOffAt) ? { autoOffAt: Number(group.autoOffAt) } : {}),
    };
  });

  return {
    activeGroupId: groups.find((group) => group.id === candidate.activeGroupId)?.id || groups[0].id,
    groups,
    syncEnabled: candidate.syncEnabled === true,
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
  if (
    (candidate?.version === 1 || candidate?.version === STORAGE_VERSION) &&
    'state' in candidate
  ) {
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
      allowEmptyValue?: unknown;
    };
    const operation: HeaderOperation =
      candidate.operation === 'append' || candidate.operation === 'remove'
        ? candidate.operation
        : 'set';

    return {
      id: toText(candidate.id, `${scope}-header-${groupIndex + 1}-${headerIndex + 1}`),
      enabled: candidate.enabled !== false,
      name: toText(candidate.name),
      value: toText(candidate.value),
      operation,
      ...(candidate.allowEmptyValue === true ? { allowEmptyValue: true } : {}),
    };
  });
}

function normalizeDomainFilters(value: unknown, groupIndex: number): DomainFilter[] {
  if (!Array.isArray(value)) return [];

  return value
    .map((filter, filterIndex) => {
      const candidate = filter as Partial<DomainFilter>;
      const target = candidate.target === 'tab' ? 'tab' : 'request';
      return {
        id: String(candidate.id || `domain-${groupIndex + 1}-${filterIndex + 1}`),
        enabled: candidate.enabled !== false,
        domain: String(candidate.domain || ''),
        excluded: candidate.excluded === true,
        target,
      } satisfies DomainFilter;
    })
    .filter((filter) => filter.domain.trim());
}

function normalizeBrowserFilters(value: unknown, groupIndex: number): BrowserScopeFilter[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((filter, filterIndex) => {
    const candidate = filter as Partial<BrowserScopeFilter>;
    if (candidate.type !== 'tab' && candidate.type !== 'tab-group' && candidate.type !== 'window') {
      return [];
    }
    if (!isPositiveNumber(candidate.scopeId)) return [];

    return [
      {
        id: String(candidate.id || `scope-${groupIndex + 1}-${filterIndex + 1}`),
        enabled: candidate.enabled !== false,
        type: candidate.type,
        scopeId: Number(candidate.scopeId),
        label: String(candidate.label || candidate.type),
      },
    ];
  });
}

function normalizeRequestMethods(value: unknown): RequestMethod[] {
  if (!Array.isArray(value)) return [];
  const allowed = new Set<string>(REQUEST_METHODS);
  return [...new Set(value.filter((method): method is RequestMethod => allowed.has(method)))];
}

function normalizeCookies(
  value: unknown,
  groupIndex: number,
  target: 'request' | 'response',
): CookieEntry[] {
  if (!Array.isArray(value)) return [];

  return value.map((cookie, cookieIndex) => {
    const candidate = cookie as Partial<CookieEntry>;
    return {
      id: String(candidate.id || `${target}-cookie-${groupIndex + 1}-${cookieIndex + 1}`),
      enabled: candidate.enabled !== false,
      name: String(candidate.name || ''),
      value: String(candidate.value || ''),
      attributes: String(candidate.attributes || ''),
      operation: candidate.operation === 'set' ? 'set' : 'append',
    };
  });
}

function normalizeCspDirectives(value: unknown, groupIndex: number): CspDirective[] {
  if (!Array.isArray(value)) return [];

  return value.map((directive, directiveIndex) => {
    const candidate = directive as Partial<CspDirective>;
    return {
      id: String(candidate.id || `csp-${groupIndex + 1}-${directiveIndex + 1}`),
      enabled: candidate.enabled !== false,
      name: String(candidate.name || ''),
      value: String(candidate.value || ''),
    };
  });
}

function normalizeRedirects(value: unknown, groupIndex: number): UrlRedirect[] {
  if (!Array.isArray(value)) return [];

  return value.map((redirect, redirectIndex) => {
    const candidate = redirect as Partial<UrlRedirect>;
    const sourcePattern =
      typeof candidate.sourcePattern === 'string' ? candidate.sourcePattern : undefined;
    return {
      id: String(candidate.id || `redirect-${groupIndex + 1}-${redirectIndex + 1}`),
      enabled: candidate.enabled !== false,
      targetUrl: String(candidate.targetUrl || ''),
      ...(sourcePattern !== undefined ? { sourcePattern } : {}),
      ...(candidate.sourceType === 'regex' || candidate.sourceType === 'contains'
        ? { sourceType: candidate.sourceType }
        : {}),
    };
  });
}

function isPositiveNumber(value: unknown): boolean {
  return Number.isFinite(Number(value)) && Number(value) > 0;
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

function toText(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value || fallback;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return fallback;
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  if (typeof error === 'string' && error.trim()) return error;
  if (typeof error === 'number' || typeof error === 'boolean') return String(error);
  return 'Unknown storage error';
}
