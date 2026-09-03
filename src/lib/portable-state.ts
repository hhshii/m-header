import { normalizeHeaderState } from './storage';
import { createId } from './ids';
import type { HeaderState } from './types';

const PORTABLE_SCHEMA = 'm-header.local-state';
const PORTABLE_VERSION = 2;

type PortableHeaderState = {
  schema: typeof PORTABLE_SCHEMA;
  version: 1 | typeof PORTABLE_VERSION;
  exportedAt: string;
  state: HeaderState;
};

type ImportResult =
  | {
      ok: true;
      state: HeaderState;
    }
  | {
      ok: false;
      error: string;
    };

export function stringifyPortableState(
  state: HeaderState,
  exportedAt = new Date().toISOString(),
): string {
  const payload: PortableHeaderState = {
    schema: PORTABLE_SCHEMA,
    version: PORTABLE_VERSION,
    exportedAt,
    state: normalizeHeaderState(state),
  };

  return JSON.stringify(payload, null, 2);
}

export function parsePortableState(text: string): ImportResult {
  let parsed: unknown;

  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: 'Invalid JSON' };
  }

  const candidate = parsed as Partial<PortableHeaderState> | undefined;
  const stateCandidate =
    candidate?.schema === PORTABLE_SCHEMA ? candidate.state : (parsed as HeaderState);

  if (candidate?.schema && candidate.schema !== PORTABLE_SCHEMA) {
    return { ok: false, error: 'Unsupported backup schema' };
  }

  if (!isStateLike(stateCandidate)) {
    return { ok: false, error: 'Backup does not contain profiles' };
  }

  return {
    ok: true,
    state: normalizeHeaderState(stateCandidate),
  };
}

export function mergePortableState(current: HeaderState, incoming: HeaderState): HeaderState {
  const used = new Set(current.groups.map((group) => group.id));
  const imported = normalizeHeaderState(incoming).groups.map((group) => {
    const id = used.has(group.id) ? uniqueId(used) : group.id;
    used.add(id);
    return { ...group, id };
  });

  return normalizeHeaderState({
    ...current,
    activeGroupId: imported.at(-1)?.id || current.activeGroupId,
    groups: [...current.groups, ...imported],
  });
}

function uniqueId(used: Set<string>): string {
  let id = createId('profile');
  while (used.has(id)) id = createId('profile');
  return id;
}

function isStateLike(value: unknown): value is Partial<HeaderState> {
  const candidate = value as Partial<HeaderState> | undefined;
  return Boolean(candidate && Array.isArray(candidate.groups) && candidate.groups.length > 0);
}
