import type { HeaderDraft } from './storage';
import type { HeaderState, SaveResult } from './types';

type DraftPromoterDependencies = {
  applyState: (state: HeaderState) => Promise<SaveResult>;
  clearDraft: (draft: HeaderDraft) => Promise<void>;
  getCurrentDraft: () => Promise<HeaderDraft | undefined>;
  loadCommittedState: () => Promise<HeaderState>;
  persistCommitted: (draft: HeaderDraft) => Promise<void>;
};

export function createDraftPromoter(dependencies: DraftPromoterDependencies) {
  let queue = Promise.resolve<SaveResult | undefined>(undefined);

  return function promoteLatestDraft(): Promise<SaveResult | undefined> {
    const operation = queue.then(() => promoteDraft(dependencies));
    queue = operation.catch(() => undefined);
    return operation;
  };
}

async function promoteDraft({
  applyState,
  clearDraft,
  getCurrentDraft,
  loadCommittedState,
  persistCommitted,
}: DraftPromoterDependencies): Promise<SaveResult | undefined> {
  const draft = await getCurrentDraft();
  if (!draft) return undefined;

  const previousState = await loadCommittedState();
  const result = await applyState(draft.state);
  if (!result.ok) return result;

  const currentDraft = await getCurrentDraft();
  if (!isSameDraft(currentDraft, draft)) {
    await applyState(previousState);
    return {
      ok: false,
      ruleCount: 0,
      error: 'A newer edit replaced this draft before it finished applying.',
    };
  }

  try {
    await persistCommitted(draft);
  } catch (error) {
    await applyState(previousState);
    return {
      ok: false,
      ruleCount: 0,
      error: `Rules were rolled back because storage failed: ${toErrorMessage(error)}`,
    };
  }

  await clearDraft(draft).catch(() => undefined);
  return result;
}

function isSameDraft(left: HeaderDraft | undefined, right: HeaderDraft): boolean {
  return (
    left?.sourceId === right.sourceId && JSON.stringify(left?.state) === JSON.stringify(right.state)
  );
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  if (typeof error === 'string' && error.trim()) return error;
  if (typeof error === 'number' || typeof error === 'boolean') return String(error);
  return 'Unknown storage error';
}
