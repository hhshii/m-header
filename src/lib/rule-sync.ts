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
  resolveContext?: (state: HeaderState) => Promise<RuleCompilationContext>;
};

const BADGE_BACKGROUND_COLOR = '#0f62fe';

type BadgeCache = {
  text: string | undefined;
  color: string | undefined;
};

export function createRuleSynchronizer(dependencies: RuleSynchronizerDependencies) {
  let pending: Promise<void> = Promise.resolve();
  const badgeCache: BadgeCache = {
    text: undefined,
    color: undefined,
  };

  return function synchronizeRules(state?: HeaderState): Promise<SaveResult> {
    const refresh = pending.then(() => refreshDynamicRules(dependencies, badgeCache, state));
    pending = refresh.then(
      () => undefined,
      () => undefined,
    );
    return refresh;
  };
}

async function refreshDynamicRules(
  dependencies: RuleSynchronizerDependencies,
  badgeCache: BadgeCache,
  providedState?: HeaderState,
): Promise<SaveResult> {
  const state = providedState ?? (await dependencies.loadState());
  const context = await dependencies.resolveContext?.(state);
  const rules = compileDynamicRules(state, context);
  const dynamicRules = rules.filter((rule) => !rule.condition.tabIds?.length);
  const sessionRules = rules.filter((rule) => rule.condition.tabIds?.length);
  const enabledRuleCount = rules.length;
  const currentRules = await dependencies.getDynamicRules();

  if (!areRuleSetsEqual(currentRules, dynamicRules)) {
    await dependencies.updateDynamicRules({
      removeRuleIds: currentRules.map((rule) => rule.id),
      addRules: dynamicRules,
    });
  }

  if (dependencies.getSessionRules && dependencies.updateSessionRules) {
    const currentSessionRules = await dependencies.getSessionRules();
    if (!areRuleSetsEqual(currentSessionRules, sessionRules)) {
      await dependencies.updateSessionRules({
        removeRuleIds: currentSessionRules.map((rule) => rule.id),
        addRules: sessionRules,
      });
    }
  } else if (sessionRules.length) {
    throw new Error('Browser scope filters require session rule support.');
  }

  const nextBadgeText = enabledRuleCount ? String(enabledRuleCount) : '';
  if (nextBadgeText !== badgeCache.text) {
    await dependencies.setBadgeText({ text: nextBadgeText });
    badgeCache.text = nextBadgeText;
  }
  if (badgeCache.color !== BADGE_BACKGROUND_COLOR) {
    await dependencies.setBadgeBackgroundColor({ color: BADGE_BACKGROUND_COLOR });
    badgeCache.color = BADGE_BACKGROUND_COLOR;
  }

  return { ok: true, ruleCount: enabledRuleCount };
}

function areRuleSetsEqual(
  current: chrome.declarativeNetRequest.Rule[],
  next: chrome.declarativeNetRequest.Rule[],
): boolean {
  if (current.length !== next.length) return false;
  if (current.length === 0) return true;

  const sortedCurrent = [...current].sort((left, right) => left.id - right.id);
  const sortedNext = [...next].sort((left, right) => left.id - right.id);
  return (
    JSON.stringify(canonicalizeValue(sortedCurrent)) ===
    JSON.stringify(canonicalizeValue(sortedNext))
  );
}

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entryValue]) => entryValue !== undefined)
      .sort(([leftKey], [rightKey]) => leftKey.localeCompare(rightKey))
      .map(([key, entryValue]) => [key, canonicalizeValue(entryValue)] as const);
    return Object.fromEntries(entries);
  }
  return value;
}
