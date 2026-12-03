import type { HeaderDraft } from './storage';
import type { HeaderState, SaveResult } from './types';

export const EDITOR_PORT_NAME = 'm-header-editor';

export type EditorPortLike = {
  name: string;
  onDisconnect: {
    addListener: (listener: () => void) => void;
  };
};

type EditorPortGateOptions = {
  onLastDisconnect?: () => void;
};

export function createEditorPortGate(options: EditorPortGateOptions = {}) {
  const activePorts = new Set<EditorPortLike>();

  function handleConnect(port: EditorPortLike): boolean {
    if (port.name !== EDITOR_PORT_NAME) return false;
    activePorts.add(port);
    port.onDisconnect.addListener(() => {
      if (!activePorts.delete(port)) return;
      if (activePorts.size === 0) {
        options.onLastDisconnect?.();
      }
    });
    return true;
  }

  function hasActiveEditors(): boolean {
    return activePorts.size > 0;
  }

  function activeCount(): number {
    return activePorts.size;
  }

  return {
    handleConnect,
    hasActiveEditors,
    activeCount,
  };
}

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
