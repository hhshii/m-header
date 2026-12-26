import * as store from './lib/storage';
import * as worker from './lib/background-sync';
import { hasDynamicBrowserScope } from './lib/browser-scope';
import { resolveRuleContext } from './lib/dnr';
import { nextExpiry, type HeaderState } from './lib/types';
import { createSerialQueue, sameValue } from './lib/utils';
import { validateHeaderState } from './lib/validation';

const { runtime, alarms, tabs, declarativeNetRequest: dnr, action, storage } = chrome;
const alarm = 'm-header-auto-off';
const key = store.HEADER_STATE_STORAGE_KEY;
const enqueue = createSerialQueue();
const committed = () => store.loadHeaderState(true);
let applied: HeaderState | undefined;
let trackTabs = true;
let timer: ReturnType<typeof setTimeout> | undefined;

const refresh = worker.createRuleSynchronizer({
  loadState: committed,
  resolveContext: resolveRuleContext,
  getDynamicRules: () => dnr.getDynamicRules(),
  getSessionRules: () => dnr.getSessionRules(),
  updateDynamicRules: (c) => dnr.updateDynamicRules(c),
  updateSessionRules: (c) => dnr.updateSessionRules(c),
  setBadgeText: (d) => action.setBadgeText(d),
  setBadgeBackgroundColor: (d) => action.setBadgeBackgroundColor(d),
  async scheduleAutoOff(state, now) {
    const when = nextExpiry(state, now, true);
    await (when ? alarms.create(alarm, { when }) : alarms.clear(alarm));
  },
});

async function install(state: HeaderState) {
  const issue = validateHeaderState(state)[0];
  if (issue) return store.failure(issue.message);
  const res = await refresh(state);
  applied = state;
  trackTabs = hasDynamicBrowserScope(state);
  return res;
}

async function restore(changes?: Record<string, chrome.storage.StorageChange>) {
  const local = await store.readLocalProfiles();
  const remote =
    local?.syncEnabled !== false &&
    (await (changes ? store.resolveSyncedStateFromChanges(changes) : store.loadSyncedProfiles()));
  if (!remote) return changes ? undefined : install(store.normalizeHeaderState(local));
  const prev = store.normalizeHeaderState(local);
  const mirrored = !!local && sameValue(remote.state, prev);
  if (changes && mirrored && sameValue(applied, remote.state)) return;
  const res = await install(remote.state).catch(store.failure);
  if (!res.ok) return changes ? res : (await install(prev), res);
  if (!mirrored) {
    try {
      await storage.local.set({ [key]: remote.stored });
    } catch (e) {
      await install(prev);
      throw e;
    }
  }
  return res;
}

const promote = worker.createDraftPromoter({
  applyState: install,
  getCurrentDraft: store.loadHeaderDraft,
  loadCommittedState: committed,
  clearDraft: (d) => store.discardMatchingHeaderDraft(d.state, d.sourceId),
  persistCommitted: (d) => store.persistCommittedHeaderState(d.state, d),
});
const run = (fn: () => Promise<unknown>) => enqueue(fn).catch(store.failure);
const resumeDraft = () =>
  void run(async () => {
    if (!ports.hasActiveEditors()) await promote();
  });
const ports = worker.createEditorPortGate({ onLastDisconnect: resumeDraft });
runtime.onConnect?.addListener(ports.handleConnect);
for (const ev of [runtime.onInstalled, runtime.onStartup])
  ev.addListener(() => void run(() => restore()).then(resumeDraft));

runtime.onMessage.addListener((msg, _sender, respond) => {
  const { type, state, sourceId } = msg ?? {};
  const save = type === 'M_HEADER_SAVE_STATE';
  const apply = type === 'M_HEADER_APPLY_STATE';
  if (!save && !apply && type !== 'M_HEADER_REFRESH_RULES') return false;
  void run(() =>
    save
      ? store.applyAndPersistHeaderState(state, { sourceId }, install)
      : apply && state
        ? install(state)
        : restore(),
  ).then(respond);
  return true;
});

storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && store.hasActiveSyncStateChange(changes)) void run(() => restore(changes));
  if (area !== 'local') return;
  if (changes[store.HEADER_DRAFT_STORAGE_KEY]?.newValue && !ports.hasActiveEditors()) resumeDraft();
  if (!(key in changes)) return;
  const raw = changes[key].newValue;
  if (raw && sameValue(store.unwrapStored(raw).state, applied)) return;
  void run(async () => {
    if (!raw) return restore();
    const latest = await committed();
    if (!sameValue(latest, applied)) await install(latest);
  });
});

alarms.onAlarm.addListener((ev) => {
  if (ev.name === alarm) void run(async () => install(await committed()));
});
function updateScopes() {
  if (!trackTabs) return;
  clearTimeout(timer);
  timer = setTimeout(
    () =>
      void run(async () => {
        const state = await committed();
        if ((trackTabs = hasDynamicBrowserScope(state))) await install(state);
      }),
    100,
  );
}
for (const ev of [
  tabs.onCreated,
  tabs.onRemoved,
  tabs.onAttached,
  tabs.onDetached,
  tabs.onReplaced,
])
  ev.addListener(updateScopes);
tabs.onUpdated.addListener((_id, change) => change.groupId !== undefined && updateScopes());
