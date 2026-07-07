import { compileDynamicRules } from './lib/dnr';
import { loadHeaderState } from './lib/storage';
import type { SaveResult } from './lib/types';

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

async function refreshDynamicRules(): Promise<SaveResult> {
  const state = await loadHeaderState();
  const rules = compileDynamicRules(state);
  const currentRules = await chrome.declarativeNetRequest.getDynamicRules();

  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: currentRules.map((rule) => rule.id),
    addRules: rules,
  });

  await chrome.action.setBadgeText({ text: rules.length ? String(rules.length) : '' });
  await chrome.action.setBadgeBackgroundColor({ color: '#0f62fe' });

  return { ok: true, ruleCount: rules.length };
}
