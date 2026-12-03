import { createDraftPromoter, createEditorPortGate } from './lib/draft-sync';
import {
  discardMatchingHeaderDraft,
  hasActiveSyncStateChange,
  HEADER_DRAFT_STORAGE_KEY,
  HEADER_STATE_STORAGE_KEY,
  loadHeaderDraft,
  loadHeaderState,
  persistCommittedHeaderState,
  resolveSyncedStateFromChanges,
} from './lib/storage';
import { createRuleSynchronizer } from './lib/rule-sync';
import { hasDynamicBrowserScope, resolveTabIdsByGroup } from './lib/browser-scope';
import { resolveRegexFiltersByGroup, validateChromeRegexes } from './lib/regex-filters';
import { validateHeaderState } from './lib/validation';
import type { HeaderState, SaveResult } from './lib/types';

const AUTO_OFF_ALARM = 'm-header-auto-off';
const TAB_SCOPE_REFRESH_DEBOUNCE_MS = 100;
let lastAppliedFingerprint = '';
let dynamicBrowserScopeActive: boolean | null = null;
let browserScopeRefreshTimer: ReturnType<typeof setTimeout> | undefined;
let applyQueue = Promise.resolve<SaveResult>({ ok: true, ruleCount: 0 });

const refreshDynamicRules = createRuleSynchronizer({
  loadState: loadHeaderState,
  getDynamicRules: () => chrome.declarativeNetRequest.getDynamicRules(),
  updateDynamicRules: (options) => chrome.declarativeNetRequest.updateDynamicRules(options),
  getSessionRules: () => chrome.declarativeNetRequest.getSessionRules(),
  updateSessionRules: (options) => chrome.declarativeNetRequest.updateSessionRules(options),
  setBadgeText: (details) => chrome.action.setBadgeText(details),
  setBadgeBackgroundColor: (details) => chrome.action.setBadgeBackgroundColor(details),
  resolveContext: async (state) => {
    const [tabIdsByGroup, regexFiltersByGroup] = await Promise.all([
      resolveTabIdsByGroup(state, (query) => chrome.tabs.query(query)),
      resolveRegexFiltersByGroup(state, (options) =>
        chrome.declarativeNetRequest.isRegexSupported(options),
      ),
    ]);
    return { tabIdsByGroup, regexFiltersByGroup };
  },
});

const promoteHeaderDraft = createDraftPromoter({
  applyState,
  clearDraft: (draft) => discardMatchingHeaderDraft(draft.state, draft.sourceId),
  getCurrentDraft: loadHeaderDraft,
  loadCommittedState: loadHeaderState,
  persistCommitted: (draft) =>
    persistCommittedHeaderState(draft.state, { sourceId: draft.sourceId }),
});

const editorPorts = createEditorPortGate({
  onLastDisconnect: () => {
    void promoteHeaderDraft();
  },
});

chrome.runtime.onConnect?.addListener((port) => {
  editorPorts.handleConnect(port);
});

chrome.runtime.onInstalled.addListener(() => {
  void refreshAndPromoteDraft();
});

chrome.runtime.onStartup.addListener(() => {
  void refreshAndPromoteDraft();
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== 'M_HEADER_REFRESH_RULES' && message?.type !== 'M_HEADER_APPLY_STATE') {
    return false;
  }

  const state =
    message.type === 'M_HEADER_APPLY_STATE' ? (message.state as HeaderState) : undefined;
  applyState(state)
    .then(sendResponse)
    .catch((error: unknown) => {
      sendResponse({
        ok: false,
        ruleCount: 0,
        error: error instanceof Error ? error.message : String(error),
      } satisfies SaveResult);
    });

  return true;
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === AUTO_OFF_ALARM) void refreshAndSchedule();
});

chrome.tabs.onCreated.addListener(() => {
  scheduleBrowserScopeRefresh();
});
chrome.tabs.onRemoved.addListener(() => {
  scheduleBrowserScopeRefresh();
});
chrome.tabs.onAttached.addListener(() => {
  scheduleBrowserScopeRefresh();
});
chrome.tabs.onDetached.addListener(() => {
  scheduleBrowserScopeRefresh();
});
chrome.tabs.onUpdated.addListener((_tabId, changeInfo) => {
  if (changeInfo.groupId === undefined) return;
  scheduleBrowserScopeRefresh();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'local') {
    if (changes[HEADER_DRAFT_STORAGE_KEY]?.newValue && !editorPorts.hasActiveEditors()) {
      void promoteHeaderDraft();
    }

    if (!changes[HEADER_STATE_STORAGE_KEY]) return;
    if (!changes[HEADER_STATE_STORAGE_KEY].newValue) {
      dynamicBrowserScopeActive = null;
      void refreshAndSchedule();
      return;
    }

    const stored = changes[HEADER_STATE_STORAGE_KEY].newValue as { state?: HeaderState };
    const state = stored.state ?? (changes[HEADER_STATE_STORAGE_KEY].newValue as HeaderState);
    if (JSON.stringify(state) === lastAppliedFingerprint) return;
    void applyState(state);
    return;
  }

  if (areaName === 'sync' && hasActiveSyncStateChange(changes)) {
    void handleSyncStorageChange(changes);
  }
});

function applyState(state?: HeaderState): Promise<SaveResult> {
  const operation = applyQueue.then(() => applyStateNow(state));
  applyQueue = operation.catch(() => ({ ok: false, ruleCount: 0 }));
  return operation;
}

async function applyStateNow(state?: HeaderState): Promise<SaveResult> {
  const nextState = state ?? (await loadHeaderState());
  const issue = validateHeaderState(nextState)[0];
  if (issue) {
    return { ok: false, ruleCount: 0, error: issue.message };
  }
  const regexIssue = await validateChromeRegexes(nextState, (options) =>
    chrome.declarativeNetRequest.isRegexSupported(options),
  );
  if (regexIssue) return { ok: false, ruleCount: 0, error: regexIssue };

  const result = await refreshDynamicRules(nextState);
  lastAppliedFingerprint = JSON.stringify(nextState);
  dynamicBrowserScopeActive = hasDynamicBrowserScope(nextState);
  await scheduleAutoOff(nextState);
  return result;
}

async function handleSyncStorageChange(changes: Record<string, chrome.storage.StorageChange>) {
  const resolved = await resolveSyncedStateFromChanges(changes);
  if (!resolved) return;

  const fingerprint = JSON.stringify(resolved.state);
  if (fingerprint !== lastAppliedFingerprint) {
    await applyState(resolved.state);
  }
  await chrome.storage.local
    .set({ [HEADER_STATE_STORAGE_KEY]: resolved.stored })
    .catch(() => undefined);
}

async function refreshAndSchedule() {
  await applyState();
}

async function refreshAndPromoteDraft() {
  await refreshAndSchedule();
  await promoteHeaderDraft();
}

function scheduleBrowserScopeRefresh() {
  if (dynamicBrowserScopeActive === false) return;
  if (browserScopeRefreshTimer !== undefined) {
    clearTimeout(browserScopeRefreshTimer);
  }
  browserScopeRefreshTimer = setTimeout(() => {
    browserScopeRefreshTimer = undefined;
    void refreshForBrowserScope();
  }, TAB_SCOPE_REFRESH_DEBOUNCE_MS);
}

async function refreshForBrowserScope() {
  if (dynamicBrowserScopeActive === false) return;
  if (dynamicBrowserScopeActive === null) {
    const state = await loadHeaderState();
    dynamicBrowserScopeActive = hasDynamicBrowserScope(state);
    if (!dynamicBrowserScopeActive) return;
    await applyState(state);
    return;
  }
  await refreshAndSchedule();
}

async function scheduleAutoOff(state: HeaderState) {
  await chrome.alarms.clear(AUTO_OFF_ALARM);
  const now = Date.now();
  const next = state.groups
    .filter((group) => group.enabled && group.autoOffAt && group.autoOffAt > now)
    .map((group) => group.autoOffAt as number)
    .sort((left, right) => left - right)[0];
  if (next) await chrome.alarms.create(AUTO_OFF_ALARM, { when: next });
}
