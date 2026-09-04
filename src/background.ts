import { createDraftPromoter } from './lib/draft-sync';
import { createToolbarIconImageData } from './lib/action-icon';
import {
  discardMatchingHeaderDraft,
  HEADER_DRAFT_STORAGE_KEY,
  HEADER_STATE_STORAGE_KEY,
  loadHeaderDraft,
  loadHeaderState,
  persistCommittedHeaderState,
} from './lib/storage';
import { createRuleSynchronizer } from './lib/rule-sync';
import { resolveTabIdsByGroup } from './lib/browser-scope';
import { validateHeaderState } from './lib/validation';
import type { HeaderState, SaveResult } from './lib/types';

const AUTO_OFF_ALARM = 'm-header-auto-off';
let lastAppliedFingerprint = '';
let applyQueue = Promise.resolve<SaveResult>({ ok: true, ruleCount: 0 });

const refreshDynamicRules = createRuleSynchronizer({
  loadState: loadHeaderState,
  getDynamicRules: () => chrome.declarativeNetRequest.getDynamicRules(),
  updateDynamicRules: (options) => chrome.declarativeNetRequest.updateDynamicRules(options),
  getSessionRules: () => chrome.declarativeNetRequest.getSessionRules(),
  updateSessionRules: (options) => chrome.declarativeNetRequest.updateSessionRules(options),
  setBadgeText: (details) => chrome.action.setBadgeText(details),
  setBadgeBackgroundColor: (details) => chrome.action.setBadgeBackgroundColor(details),
  setIcon: ({ enabled }) =>
    chrome.action.setIcon({ imageData: createToolbarIconImageData(enabled) }),
  resolveContext: async (state) => ({
    tabIdsByGroup: await resolveTabIdsByGroup(state, (query) => chrome.tabs.query(query)),
  }),
});

const promoteHeaderDraft = createDraftPromoter({
  applyState,
  clearDraft: (draft) => discardMatchingHeaderDraft(draft.state, draft.sourceId),
  getCurrentDraft: loadHeaderDraft,
  loadCommittedState: loadHeaderState,
  persistCommitted: (draft) =>
    persistCommittedHeaderState(draft.state, { sourceId: draft.sourceId }),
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

chrome.tabs.onCreated.addListener(refreshForBrowserScope);
chrome.tabs.onRemoved.addListener(refreshForBrowserScope);
chrome.tabs.onAttached.addListener(refreshForBrowserScope);
chrome.tabs.onDetached.addListener(refreshForBrowserScope);
chrome.tabs.onUpdated.addListener(refreshForBrowserScope);
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'local' && changes[HEADER_DRAFT_STORAGE_KEY]?.newValue) {
    void promoteHeaderDraft();
  }

  if ((areaName !== 'local' && areaName !== 'sync') || !changes[HEADER_STATE_STORAGE_KEY]) {
    return;
  }
  if (!changes[HEADER_STATE_STORAGE_KEY].newValue) {
    if (areaName === 'local') void refreshAndSchedule();
    return;
  }
  if (areaName === 'sync') {
    void chrome.storage.local.set({
      [HEADER_STATE_STORAGE_KEY]: changes[HEADER_STATE_STORAGE_KEY].newValue,
    });
  }
  const stored = changes[HEADER_STATE_STORAGE_KEY].newValue as { state?: HeaderState };
  const state = stored.state ?? (changes[HEADER_STATE_STORAGE_KEY].newValue as HeaderState);
  if (JSON.stringify(state) === lastAppliedFingerprint) return;
  void applyState(state);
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
  const regexIssue = await validateChromeRegexes(nextState);
  if (regexIssue) return { ok: false, ruleCount: 0, error: regexIssue };

  const result = await refreshDynamicRules(nextState);
  lastAppliedFingerprint = JSON.stringify(nextState);
  await scheduleAutoOff(nextState);
  return result;
}

async function validateChromeRegexes(state: HeaderState): Promise<string | undefined> {
  const patterns = state.groups.flatMap((group) => [
    ...group.filters
      .filter((filter) => filter.enabled && filter.matchType === 'regex')
      .map((filter) => ({ pattern: filter.pattern, item: 'URL filter' })),
    ...group.redirects
      .filter((redirect) => redirect.enabled && redirect.sourceType === 'regex')
      .map((redirect) => ({ pattern: redirect.sourcePattern || '', item: 'redirect' })),
  ]);

  for (const { pattern, item } of patterns) {
    const result = await chrome.declarativeNetRequest.isRegexSupported({
      regex: pattern,
      isCaseSensitive: false,
    });
    if (!result.isSupported) {
      return `${item} regex is not supported by Chrome: ${result.reason || 'unsupported RE2 syntax'}`;
    }
  }
  return undefined;
}

async function refreshAndSchedule() {
  await applyState();
}

async function refreshAndPromoteDraft() {
  await refreshAndSchedule();
  await promoteHeaderDraft();
}

function refreshForBrowserScope() {
  void refreshAndSchedule();
}

async function scheduleAutoOff(state: HeaderState) {
  await chrome.alarms.clear(AUTO_OFF_ALARM);
  const now = Date.now();
  const next = state.groups
    .filter((group) => group.enabled && group.autoOffAt && group.autoOffAt > now)
    .map((group) => group.autoOffAt as number)
    .sort((left, right) => left - right)[0];
  if (next) chrome.alarms.create(AUTO_OFF_ALARM, { when: next });
}
