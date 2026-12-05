import { hasDynamicBrowserScope, resolveTabIdsByGroup } from './lib/browser-scope';
import {
  createDraftPromoter,
  createEditorPortGate,
  createRuleSynchronizer,
} from './lib/background-sync';
import { resolveRegexFiltersByGroup, validateChromeRegexes } from './lib/regex-filters';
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
import type { HeaderState, SaveResult } from './lib/types';
import { validateHeaderState } from './lib/validation';

const AUTO_OFF_ALARM = 'm-header-auto-off';
const dnr = chrome.declarativeNetRequest;
let lastAppliedFingerprint = '';
let dynamicBrowserScopeActive: boolean | null = null;
let browserScopeRefreshTimer: ReturnType<typeof setTimeout> | undefined;
let applyQueue = Promise.resolve<SaveResult>({ ok: true, ruleCount: 0 });

const fail = (error: unknown): SaveResult => ({
  ok: false,
  ruleCount: 0,
  error: error instanceof Error ? error.message : String(error),
});

const refreshDynamicRules = createRuleSynchronizer({
  loadState: loadHeaderState,
  getDynamicRules: () => dnr.getDynamicRules(),
  updateDynamicRules: (o) => dnr.updateDynamicRules(o),
  getSessionRules: () => dnr.getSessionRules(),
  updateSessionRules: (o) => dnr.updateSessionRules(o),
  setBadgeText: (d) => chrome.action.setBadgeText(d),
  setBadgeBackgroundColor: (d) => chrome.action.setBadgeBackgroundColor(d),
  resolveContext: async (state) => {
    const [tabIdsByGroup, regexFiltersByGroup] = await Promise.all([
      resolveTabIdsByGroup(state, (q) => chrome.tabs.query(q)),
      resolveRegexFiltersByGroup(state, (o) => dnr.isRegexSupported(o)),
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

const editorPorts = createEditorPortGate({ onLastDisconnect: () => void promoteHeaderDraft() });

chrome.runtime.onConnect?.addListener((port) => editorPorts.handleConnect(port));
for (const ev of [chrome.runtime.onInstalled, chrome.runtime.onStartup]) {
  ev.addListener(() => void applyState().then(() => promoteHeaderDraft()));
}
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === AUTO_OFF_ALARM) void applyState();
});
for (const ev of [
  chrome.tabs.onCreated,
  chrome.tabs.onRemoved,
  chrome.tabs.onAttached,
  chrome.tabs.onDetached,
]) {
  ev.addListener(scheduleBrowserScopeRefresh);
}
chrome.tabs.onUpdated.addListener(
  (_id, info) => info.groupId !== undefined && scheduleBrowserScopeRefresh(),
);

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== 'M_HEADER_REFRESH_RULES' && message?.type !== 'M_HEADER_APPLY_STATE') {
    return false;
  }
  const state =
    message.type === 'M_HEADER_APPLY_STATE' ? (message.state as HeaderState) : undefined;
  applyState(state).then(sendResponse, (error) => sendResponse(fail(error)));
  return true;
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'local') {
    if (changes[HEADER_DRAFT_STORAGE_KEY]?.newValue && !editorPorts.hasActiveEditors()) {
      void promoteHeaderDraft();
    }
    const stateChange = changes[HEADER_STATE_STORAGE_KEY];
    if (!stateChange) return;
    if (!stateChange.newValue) {
      dynamicBrowserScopeActive = null;
      return void applyState();
    }
    const stored = stateChange.newValue as { state?: HeaderState };
    const state = stored.state ?? (stateChange.newValue as HeaderState);
    if (JSON.stringify(state) !== lastAppliedFingerprint) void applyState(state);
    return;
  }
  if (areaName === 'sync' && hasActiveSyncStateChange(changes))
    void handleSyncStorageChange(changes);
});

function applyState(state?: HeaderState): Promise<SaveResult> {
  const op = applyQueue.then(() => applyStateNow(state));
  applyQueue = op.catch(() => ({ ok: false, ruleCount: 0 }));
  return op;
}

async function applyStateNow(state?: HeaderState): Promise<SaveResult> {
  const nextState = state ?? (await loadHeaderState());
  const issue =
    validateHeaderState(nextState)[0]?.message ??
    (await validateChromeRegexes(nextState, (o) => dnr.isRegexSupported(o)));
  if (issue) return fail(issue);
  const result = await refreshDynamicRules(nextState);
  lastAppliedFingerprint = JSON.stringify(nextState);
  dynamicBrowserScopeActive = hasDynamicBrowserScope(nextState);
  await scheduleAutoOff(nextState);
  return result;
}

async function handleSyncStorageChange(changes: Record<string, chrome.storage.StorageChange>) {
  const resolved = await resolveSyncedStateFromChanges(changes);
  if (!resolved) return;
  if (JSON.stringify(resolved.state) !== lastAppliedFingerprint) await applyState(resolved.state);
  await chrome.storage.local
    .set({ [HEADER_STATE_STORAGE_KEY]: resolved.stored })
    .catch(() => undefined);
}

function scheduleBrowserScopeRefresh() {
  if (dynamicBrowserScopeActive === false) return;
  clearTimeout(browserScopeRefreshTimer);
  browserScopeRefreshTimer = setTimeout(async () => {
    browserScopeRefreshTimer = undefined;
    if (dynamicBrowserScopeActive === false) return;
    if (dynamicBrowserScopeActive === null) {
      const state = await loadHeaderState();
      dynamicBrowserScopeActive = hasDynamicBrowserScope(state);
      if (dynamicBrowserScopeActive) await applyState(state);
      return;
    }
    await applyState();
  }, 100);
}

async function scheduleAutoOff(state: HeaderState) {
  await chrome.alarms.clear(AUTO_OFF_ALARM);
  const now = Date.now();
  const times = state.groups
    .filter((g) => g.enabled && g.autoOffAt && g.autoOffAt > now)
    .map((g) => g.autoOffAt!);
  if (times.length) await chrome.alarms.create(AUTO_OFF_ALARM, { when: Math.min(...times) });
}
