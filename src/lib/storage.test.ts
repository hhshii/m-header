import { describe, expect, it } from 'vitest';
import { DEFAULT_RESOURCE_TYPES } from './resource-types';
import { normalizeHeaderState } from './storage';

describe('normalizeHeaderState', () => {
  it('migrates legacy headers into requestHeaders and creates local responseHeaders', () => {
    const state = normalizeHeaderState({
      activeGroupId: 'g1',
      groups: [
        {
          id: 'g1',
          name: 'Legacy',
          enabled: true,
          headers: [
            {
              id: 'h1',
              enabled: true,
              name: 'X-Legacy',
              value: 'yes',
              operation: 'append',
            },
          ],
          filters: [],
        },
      ],
    });

    expect(state.groups[0].requestHeaders).toEqual([
      {
        id: 'h1',
        enabled: true,
        name: 'X-Legacy',
        value: 'yes',
        operation: 'append',
      },
    ]);
    expect(state.groups[0].responseHeaders).toEqual([]);
    expect(state.groups[0].resourceTypes).toEqual(DEFAULT_RESOURCE_TYPES);
  });

  it('keeps response header entries when loading new local state', () => {
    const state = normalizeHeaderState({
      activeGroupId: 'g1',
      groups: [
        {
          id: 'g1',
          name: 'Profile 1',
          enabled: true,
          requestHeaders: [],
          responseHeaders: [
            {
              id: 'rh1',
              enabled: false,
              name: 'X-Response',
              value: 'local',
              operation: 'set',
            },
          ],
          filters: [],
          redirects: [],
          resourceTypes: ['xmlhttprequest'],
        },
      ],
    });

    expect(state.groups[0].responseHeaders).toEqual([
      {
        id: 'rh1',
        enabled: false,
        name: 'X-Response',
        value: 'local',
        operation: 'set',
      },
    ]);
    expect(state.groups[0].resourceTypes).toEqual(['xmlhttprequest']);
  });

  it('keeps local redirect entries when loading new state', () => {
    const state = normalizeHeaderState({
      activeGroupId: 'g1',
      groups: [
        {
          id: 'g1',
          name: 'Profile 1',
          enabled: true,
          requestHeaders: [],
          responseHeaders: [],
          filters: [],
          redirects: [
            {
              id: 'r1',
              enabled: true,
              targetUrl: 'https://example.org/replacement',
            },
          ],
          resourceTypes: [],
        },
      ],
    });

    expect(state.groups[0].redirects).toEqual([
      {
        id: 'r1',
        enabled: true,
        targetUrl: 'https://example.org/replacement',
      },
    ]);
    expect(state.groups[0].resourceTypes).toEqual([]);
  });
});
