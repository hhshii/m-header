import { loadHeaderState } from './lib/storage';
import { createRuleSynchronizer } from './lib/rule-sync';
import type { SaveResult } from './lib/types';

const refreshDynamicRules = createRuleSynchronizer({
  loadState: loadHeaderState,
  getDynamicRules: () => chrome.declarativeNetRequest.getDynamicRules(),
  updateDynamicRules: (options) => chrome.declarativeNetRequest.updateDynamicRules(options),
  setBadgeText: (details) => chrome.action.setBadgeText(details),
  setBadgeBackgroundColor: (details) => chrome.action.setBadgeBackgroundColor(details),
});

chrome.runtime.onInstalled.addListener(() => {
  void refreshDynamicRules();
});

chrome.runtime.onStartup.addListener(() => {
  void refreshDynamicRules();
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== 'M_HEADER_REFRESH_RULES') return false;

  refreshDynamicRules()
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
