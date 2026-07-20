import { compileDynamicRules, countEnabledRules } from './dnr';
import type { HeaderState, SaveResult } from './types';

type RuleSynchronizerDependencies = {
  loadState: () => Promise<HeaderState>;
  getDynamicRules: () => Promise<chrome.declarativeNetRequest.Rule[]>;
  updateDynamicRules: (options: chrome.declarativeNetRequest.UpdateRuleOptions) => Promise<void>;
  setBadgeText: (details: { text: string }) => Promise<void>;
  setBadgeBackgroundColor: (details: { color: string }) => Promise<void>;
};

export function createRuleSynchronizer(dependencies: RuleSynchronizerDependencies) {
  let pending: Promise<void> = Promise.resolve();

  return function synchronizeRules(): Promise<SaveResult> {
    const refresh = pending.then(() => refreshDynamicRules(dependencies));
    pending = refresh.then(
      () => undefined,
      () => undefined,
    );
    return refresh;
  };
}

async function refreshDynamicRules(
  dependencies: RuleSynchronizerDependencies,
): Promise<SaveResult> {
  const state = await dependencies.loadState();
  const rules = compileDynamicRules(state);
  const enabledRuleCount = countEnabledRules(state);
  const currentRules = await dependencies.getDynamicRules();

  await dependencies.updateDynamicRules({
    removeRuleIds: currentRules.map((rule) => rule.id),
    addRules: rules,
  });
  await dependencies.setBadgeText({
    text: enabledRuleCount ? String(enabledRuleCount) : '',
  });
  await dependencies.setBadgeBackgroundColor({ color: '#0f62fe' });

  return { ok: true, ruleCount: enabledRuleCount };
}
