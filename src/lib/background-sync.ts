import { compileDynamicRules, type RuleCompilationContext } from './dnr';
import type { HeaderDraft } from './storage';
import type { HeaderState, SaveResult } from './types';
import { createSerialQueue, toErrorMessage } from './utils';

export const EDITOR_PORT_NAME = 'm-header-editor';
const BADGE_COLOR = '#0f62fe';

export type EditorPortLike = {
  name: string;
  onDisconnect: { addListener: (listener: () => void) => void };
};

export function createEditorPortGate(options: { onLastDisconnect?: () => void } = {}) {
  const ports = new Set<EditorPortLike>();
  return {
    handleConnect(port: EditorPortLike): boolean {
      if (port.name !== EDITOR_PORT_NAME) return false;
      ports.add(port);
      port.onDisconnect.addListener(() => {
        if (ports.delete(port) && ports.size === 0) options.onLastDisconnect?.();
      });
      return true;
    },
    hasActiveEditors: () => ports.size > 0,
    activeCount: () => ports.size,
  };
}

export function createDraftPromoter(deps: {
  applyState: (state: HeaderState) => Promise<SaveResult>;
  clearDraft: (draft: HeaderDraft) => Promise<void>;
  getCurrentDraft: () => Promise<HeaderDraft | undefined>;
  loadCommittedState: () => Promise<HeaderState>;
  persistCommitted: (draft: HeaderDraft) => Promise<void>;
}) {
  const enqueue = createSerialQueue();
  return (): Promise<SaveResult | undefined> =>
    enqueue(async () => {
      const draft = await deps.getCurrentDraft();
      if (!draft) return undefined;
      const previous = await deps.loadCommittedState();
      const result = await deps.applyState(draft.state);
      if (!result.ok) return result;

      const rollback = async (reason: string) => {
        const committed = await deps.loadCommittedState().catch(() => previous);
        const restored = await deps.applyState(committed);
        return {
          ok: false,
          ruleCount: 0,
          error: restored.ok ? reason : `${reason} Could not restore rules: ${restored.error}`,
        };
      };
      try {
        const current = await deps.getCurrentDraft();
        if (
          current?.sourceId !== draft.sourceId ||
          JSON.stringify(current?.state) !== JSON.stringify(draft.state)
        ) {
          return rollback('A newer edit replaced this draft before it finished applying.');
        }
        await deps.persistCommitted(draft);
      } catch (error) {
        return rollback(`Draft storage failed: ${toErrorMessage(error, 'Unknown storage error')}`);
      }
      await deps.clearDraft(draft).catch(() => undefined);
      return result;
    });
}

type RuleSyncDeps = {
  loadState: () => Promise<HeaderState>;
  getDynamicRules: () => Promise<chrome.declarativeNetRequest.Rule[]>;
  updateDynamicRules: (options: chrome.declarativeNetRequest.UpdateRuleOptions) => Promise<void>;
  getSessionRules?: () => Promise<chrome.declarativeNetRequest.Rule[]>;
  updateSessionRules?: (options: chrome.declarativeNetRequest.UpdateRuleOptions) => Promise<void>;
  setBadgeText: (details: { text: string }) => Promise<void>;
  setBadgeBackgroundColor: (details: { color: string }) => Promise<void>;
  resolveContext?: (state: HeaderState) => Promise<RuleCompilationContext>;
  scheduleAutoOff?: (state: HeaderState, compiledAt: number) => Promise<void>;
};

export function createRuleSynchronizer(deps: RuleSyncDeps) {
  const enqueue = createSerialQueue();
  const badge: { text?: string; color?: string } = {};

  const syncSet = async (
    get: () => Promise<chrome.declarativeNetRequest.Rule[]>,
    update: (o: chrome.declarativeNetRequest.UpdateRuleOptions) => Promise<void>,
    next: chrome.declarativeNetRequest.Rule[],
  ) => {
    const current = await get();
    if (areRuleSetsEqual(current, next)) return;
    await update({ removeRuleIds: current.map((r) => r.id), addRules: next });
    return () => update({ removeRuleIds: next.map((r) => r.id), addRules: current });
  };

  return (providedState?: HeaderState): Promise<SaveResult> =>
    enqueue(async () => {
      const state = providedState ?? (await deps.loadState());
      const context = await deps.resolveContext?.(state);
      const compiledAt = context?.now ?? Date.now();
      const rules = compileDynamicRules(state, { ...context, now: compiledAt });
      const dynamicRules = rules.filter((r) => !r.condition.tabIds?.length);
      const sessionRules = rules.filter((r) => r.condition.tabIds?.length);

      if (sessionRules.length && !(deps.getSessionRules && deps.updateSessionRules)) {
        throw new Error('Browser scope filters require session rule support.');
      }
      // Each Chrome update is atomic, but the two rule sets and the alarm are independent.
      const undoDynamic = await syncSet(
        deps.getDynamicRules,
        deps.updateDynamicRules,
        dynamicRules,
      );
      let undoSession;
      try {
        if (deps.getSessionRules && deps.updateSessionRules) {
          undoSession = await syncSet(deps.getSessionRules, deps.updateSessionRules, sessionRules);
        }
        await deps.scheduleAutoOff?.(state, compiledAt);
      } catch (error) {
        const rollback = await Promise.allSettled([undoSession?.(), undoDynamic?.()]);
        if (rollback.some((r) => r.status === 'rejected')) {
          throw new Error(`Could not restore previous rules after: ${toErrorMessage(error)}`);
        }
        throw error;
      }

      const nextText = rules.length ? String(rules.length) : '';
      try {
        if (nextText !== badge.text) {
          await deps.setBadgeText({ text: nextText });
          badge.text = nextText;
        }
        if (badge.color !== BADGE_COLOR) {
          await deps.setBadgeBackgroundColor({ color: BADGE_COLOR });
          badge.color = BADGE_COLOR;
        }
      } catch {
        // Retry on the next refresh. The installed rules still need to be persisted.
      }
      return { ok: true, ruleCount: rules.length };
    });
}

function areRuleSetsEqual(
  a: chrome.declarativeNetRequest.Rule[],
  b: chrome.declarativeNetRequest.Rule[],
): boolean {
  if (a.length !== b.length) return false;
  if (!a.length) return true;
  const norm = (rules: chrome.declarativeNetRequest.Rule[]) =>
    JSON.stringify(canonicalize([...rules].sort((l, r) => l.id - r.id)));
  return norm(a) === norm(b);
}

function canonicalize(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonicalize);
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>)
        .filter(([, val]) => val !== undefined)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, val]) => [k, canonicalize(val)]),
    );
  }
  return v;
}
