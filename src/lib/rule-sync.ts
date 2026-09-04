import { compileDynamicRules, type RuleCompilationContext } from './dnr';
import type { HeaderState, SaveResult } from './types';

type RuleSynchronizerDependencies = {
  loadState: () => Promise<HeaderState>;
  getDynamicRules: () => Promise<chrome.declarativeNetRequest.Rule[]>;
  updateDynamicRules: (options: chrome.declarativeNetRequest.UpdateRuleOptions) => Promise<void>;
  getSessionRules?: () => Promise<chrome.declarativeNetRequest.Rule[]>;
  updateSessionRules?: (options: chrome.declarativeNetRequest.UpdateRuleOptions) => Promise<void>;
  setBadgeText: (details: { text: string }) => Promise<void>;
  setBadgeBackgroundColor: (details: { color: string }) => Promise<void>;
  setIcon: (details: { enabled: boolean }) => Promise<void>;
  resolveContext?: (state: HeaderState) => Promise<RuleCompilationContext>;
};

export function hasEnabledProfile(state: HeaderState): boolean {
  return state.groups.some((group) => group.enabled);
}

export function createRuleSynchronizer(dependencies: RuleSynchronizerDependencies) {
  let pending: Promise<void> = Promise.resolve();

  return function synchronizeRules(state?: HeaderState): Promise<SaveResult> {
    const refresh = pending.then(() => refreshDynamicRules(dependencies, state));
    pending = refresh.then(
      () => undefined,
      () => undefined,
    );
    return refresh;
  };
}

async function refreshDynamicRules(
  dependencies: RuleSynchronizerDependencies,
  providedState?: HeaderState,
): Promise<SaveResult> {
  const state = providedState ?? (await dependencies.loadState());
  const context = await dependencies.resolveContext?.(state);
  const rules = compileDynamicRules(state, context);
  const dynamicRules = rules.filter((rule) => !rule.condition.tabIds?.length);
  const sessionRules = rules.filter((rule) => rule.condition.tabIds?.length);
  const enabledRuleCount = rules.length;
  const currentRules = await dependencies.getDynamicRules();

  await dependencies.updateDynamicRules({
    removeRuleIds: currentRules.map((rule) => rule.id),
    addRules: dynamicRules,
  });
  if (dependencies.getSessionRules && dependencies.updateSessionRules) {
    const currentSessionRules = await dependencies.getSessionRules();
    await dependencies.updateSessionRules({
      removeRuleIds: currentSessionRules.map((rule) => rule.id),
      addRules: sessionRules,
    });
  } else if (sessionRules.length) {
    throw new Error('Browser scope filters require session rule support.');
  }
  await dependencies.setBadgeText({
    text: enabledRuleCount ? String(enabledRuleCount) : '',
  });
  await dependencies.setBadgeBackgroundColor({ color: '#0f62fe' });
  await dependencies.setIcon({ enabled: hasEnabledProfile(state) });

  return { ok: true, ruleCount: enabledRuleCount };
}
