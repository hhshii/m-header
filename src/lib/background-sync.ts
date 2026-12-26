import { compileDynamicRules, type RuleCompilationContext } from './dnr';
import { failure, type HeaderDraft } from './storage';
import type { HeaderState, SaveResult } from './types';
import { createSerialQueue, sameValue, toErrorMessage } from './utils';

export const EDITOR_PORT_NAME = 'm-header-editor';
export type EditorPortLike = {
  name: string;
  onDisconnect: { addListener: (fn: () => void) => void };
};
export function createEditorPortGate({ onLastDisconnect }: { onLastDisconnect?: () => void } = {}) {
  const ports = new Set<EditorPortLike>();
  return {
    handleConnect: (port: EditorPortLike) => {
      if (port.name !== EDITOR_PORT_NAME) return false;
      ports.add(port);
      port.onDisconnect.addListener(() => {
        if (ports.delete(port) && !ports.size) onLastDisconnect?.();
      });
      return true;
    },
    hasActiveEditors: () => !!ports.size,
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
  const queue = createSerialQueue();
  return () =>
    queue(async () => {
      const draft = await deps.getCurrentDraft();
      if (!draft) return;
      const prev = await deps.loadCommittedState();
      const res = await deps.applyState(draft.state);
      if (!res.ok) return res;
      try {
        const cur = await deps.getCurrentDraft();
        if (cur?.sourceId !== draft.sourceId || !sameValue(cur?.state, draft.state))
          throw new Error('A newer edit replaced the draft.');
        await deps.persistCommitted(draft);
      } catch (e) {
        const latest = await deps.loadCommittedState().catch(() => prev);
        const rb = await deps.applyState(latest).catch(failure);
        const msg = 'Draft storage failed: ' + toErrorMessage(e);
        return failure(rb.ok ? msg : `${msg} Could not restore rules: ${rb.error}`);
      }
      await deps.clearDraft(draft).catch(() => undefined);
      return res;
    });
}

type Rule = chrome.declarativeNetRequest.Rule;
type WriteRules = (change: chrome.declarativeNetRequest.UpdateRuleOptions) => Promise<void>;
type RuleSyncDeps = {
  loadState: () => Promise<HeaderState>;
  getDynamicRules: () => Promise<Rule[]>;
  updateDynamicRules: WriteRules;
  getSessionRules?: () => Promise<Rule[]>;
  updateSessionRules?: WriteRules;
  setBadgeText: (details: { text: string }) => Promise<void>;
  setBadgeBackgroundColor: (details: { color: string }) => Promise<void>;
  resolveContext?: (state: HeaderState) => Promise<RuleCompilationContext>;
  scheduleAutoOff?: (state: HeaderState, now: number) => Promise<void>;
};

async function replace(current: Rule[], next: Rule[], write: WriteRules) {
  const old = new Map(current.map((r) => [r.id, r]));
  const added = next.filter((r) =>
    sameValue(old.get(r.id), r) ? (old.delete(r.id), false) : true,
  );
  if (!old.size && !added.length) return;
  await write({ removeRuleIds: [...old.keys()], addRules: added });
  return () => write({ removeRuleIds: added.map((r) => r.id), addRules: [...old.values()] });
}

export function createRuleSynchronizer(api: RuleSyncDeps) {
  const queue = createSerialQueue();
  let badge: string | undefined;
  let colored = false;
  return (input?: HeaderState) =>
    queue(async () => {
      const state = input ?? (await api.loadState());
      const [ctx, dynamic, session] = await Promise.all([
        api.resolveContext?.(state),
        api.getDynamicRules(),
        api.getSessionRules?.(),
      ]);
      const now = ctx?.now ?? Date.now();
      const rules = compileDynamicRules(state, { ...ctx, now });
      const global: Rule[] = [];
      const scoped: Rule[] = [];
      for (const r of rules) (r.condition.tabIds ? scoped : global).push(r);
      if (scoped.length && (!session || !api.updateSessionRules))
        throw new Error('Browser scope filters require session rule support.');
      const undo = await replace(dynamic, global, api.updateDynamicRules);
      let revert;
      try {
        if (session && api.updateSessionRules)
          revert = await replace(session, scoped, api.updateSessionRules);
        await api.scheduleAutoOff?.(state, now);
      } catch (e) {
        const res = await Promise.allSettled([undo?.(), revert?.()]);
        if (res.some((r) => r.status === 'rejected'))
          throw new Error('Could not restore previous rules after: ' + toErrorMessage(e));
        throw e;
      }
      const text = String(rules.length || '');
      try {
        if (badge !== text) await api.setBadgeText({ text });
        badge = text;
        if (!colored) await api.setBadgeBackgroundColor({ color: '#0f62fe' });
        colored = true;
      } catch {}
      return { ok: true, ruleCount: rules.length };
    });
}
