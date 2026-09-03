import { describe, expect, it } from 'vitest';
import { parsePortableState, stringifyPortableState } from './portable-state';
import { mergePortableState } from './portable-state';
import { DEFAULT_RESOURCE_TYPES } from './resource-types';
import type { HeaderState } from './types';

const state: HeaderState = {
  activeGroupId: 'g1',
  groups: [
    {
      id: 'g1',
      name: 'Local Backup',
      enabled: true,
      requestHeaders: [
        {
          id: 'h1',
          enabled: true,
          name: 'X-Local',
          value: 'yes',
          operation: 'set',
        },
      ],
      responseHeaders: [],
      filters: [],
      redirects: [],
      resourceTypes: DEFAULT_RESOURCE_TYPES,
    },
  ],
};

describe('portable header state', () => {
  it('stringifies and parses a local backup payload', () => {
    const text = stringifyPortableState(state, '2026-07-07T00:00:00.000Z');

    expect(text).toContain('"schema": "m-header.local-state"');
    expect(text).toContain('"exportedAt": "2026-07-07T00:00:00.000Z"');

    const result = parsePortableState(text);

    expect(result).toEqual({
      ok: true,
      state: expect.objectContaining({
        activeGroupId: state.activeGroupId,
        groups: expect.arrayContaining([expect.objectContaining({ name: 'Local Backup' })]),
      }),
    });
  });

  it('imports a bare local HeaderState object for manual backups', () => {
    const result = parsePortableState(JSON.stringify(state));

    expect(result).toEqual({
      ok: true,
      state: expect.objectContaining({
        activeGroupId: state.activeGroupId,
        groups: expect.arrayContaining([expect.objectContaining({ name: 'Local Backup' })]),
      }),
    });
  });

  it('rejects invalid JSON', () => {
    expect(parsePortableState('{not-json')).toEqual({
      ok: false,
      error: 'Invalid JSON',
    });
  });

  it('rejects unsupported backup schemas', () => {
    expect(
      parsePortableState(
        JSON.stringify({
          schema: 'other-extension',
          state,
        }),
      ),
    ).toEqual({
      ok: false,
      error: 'Unsupported backup schema',
    });
  });

  it('rejects JSON without profiles', () => {
    expect(parsePortableState(JSON.stringify({ groups: [] }))).toEqual({
      ok: false,
      error: 'Backup does not contain profiles',
    });
  });
});

describe('mergePortableState', () => {
  it('keeps existing profiles and remaps imported colliding ids', () => {
    const current = createState('current');
    const incoming = createState('incoming');

    const merged = mergePortableState(current, incoming);

    expect(merged.groups.map((group) => group.name)).toEqual(['current', 'incoming']);
    expect(new Set(merged.groups.map((group) => group.id)).size).toBe(2);
    expect(merged.activeGroupId).toBe(merged.groups[1].id);
  });
});

function createState(name: string): HeaderState {
  return {
    ...state,
    groups: state.groups.map((group) => ({ ...group, name })),
  };
}
