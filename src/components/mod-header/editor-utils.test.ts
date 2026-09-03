import { describe, expect, it } from 'vitest';
import { DEFAULT_RESOURCE_TYPES } from '@/lib/resource-types';
import type { HeaderGroup } from '@/lib/types';
import {
  createGroup,
  duplicateGroup,
  isResourceFilterVisible,
  isStateReadyToApply,
  sortHeaders,
} from './editor-utils';

describe('Svelte editor utilities', () => {
  it('creates a complete empty profile with default resource types', () => {
    const group = createGroup(3);

    expect(group.name).toBe('Profile 3');
    expect(group.enabled).toBe(true);
    expect(group.resourceTypes).toEqual(DEFAULT_RESOURCE_TYPES);
    expect(group.requestHeaders).toEqual([]);
    expect(group.browserFilters).toEqual([]);
  });

  it('duplicates nested rows with fresh identities', () => {
    const source: HeaderGroup = {
      ...createGroup(1),
      id: 'source',
      requestHeaders: [
        { id: 'header-1', enabled: true, name: 'X-Test', value: 'yes', operation: 'set' },
      ],
      filters: [{ id: 'filter-1', enabled: true, pattern: 'example.test' }],
    };

    const copy = duplicateGroup(source);

    expect(copy.id).not.toBe(source.id);
    expect(copy.requestHeaders[0].id).not.toBe(source.requestHeaders[0].id);
    expect(copy.filters[0].id).not.toBe(source.filters[0].id);
    expect(copy.requestHeaders[0].name).toBe('X-Test');
  });

  it('recognizes default resource visibility and sorts header names naturally', () => {
    expect(isResourceFilterVisible([...DEFAULT_RESOURCE_TYPES])).toBe(false);
    expect(isResourceFilterVisible(['main_frame'])).toBe(true);

    const headers = [
      { id: '2', enabled: true, name: 'X-Header-10', value: 'b', operation: 'set' as const },
      { id: '1', enabled: true, name: 'X-Header-2', value: 'a', operation: 'set' as const },
    ];
    expect(sortHeaders(headers).map((header) => header.id)).toEqual(['1', '2']);
  });

  it('keeps incomplete enabled rows as drafts until they are ready to apply', () => {
    const group = createGroup(1);
    group.requestHeaders = [
      { id: 'new-header', enabled: true, name: '', value: '', operation: 'set' },
    ];
    const state = { activeGroupId: group.id, groups: [group] };

    expect(isStateReadyToApply(state)).toBe(false);
    expect(
      isStateReadyToApply({
        ...state,
        groups: [
          {
            ...group,
            requestHeaders: [
              {
                ...group.requestHeaders[0],
                name: 'X-Debug',
                value: 'enabled',
              },
            ],
          },
        ],
      }),
    ).toBe(true);
  });
});
