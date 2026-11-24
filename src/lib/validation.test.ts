import { describe, expect, it } from 'vitest';
import { validateHeaderState } from './validation';
import { DEFAULT_RESOURCE_TYPES } from './resource-types';
import type { HeaderState } from './types';

describe('validateHeaderState', () => {
  it('returns row-addressable errors for invalid enabled rules', () => {
    const state: HeaderState = {
      activeGroupId: 'g1',
      groups: [
        {
          id: 'g1',
          name: 'Profile',
          enabled: true,
          requestHeaders: [
            { id: 'h1', enabled: true, name: 'Bad Header', value: '', operation: 'set' },
          ],
          responseHeaders: [],
          filters: [{ id: 'f1', enabled: true, pattern: '(', matchType: 'regex' }],
          domainFilters: [
            {
              id: 'd1',
              enabled: true,
              domain: 'https://wrong.example/path',
              excluded: false,
              target: 'request',
            },
          ],
          redirects: [
            {
              id: 'r1',
              enabled: true,
              sourcePattern: '^https://',
              sourceType: 'regex',
              targetUrl: 'relative',
            },
          ],
          resourceTypes: DEFAULT_RESOURCE_TYPES,
        },
      ],
    };

    const issues = validateHeaderState(state);

    expect(issues.map((issue) => issue.itemId)).toEqual(
      expect.arrayContaining(['h1', 'f1', 'd1', 'r1']),
    );
  });

  it('rejects whitespace-only header values unless allowEmptyValue is enabled', () => {
    const state: HeaderState = {
      activeGroupId: 'g1',
      groups: [
        {
          id: 'g1',
          name: 'Profile',
          enabled: true,
          requestHeaders: [
            { id: 'h-blank', enabled: true, name: 'X-Blank', value: '   ', operation: 'set' },
            {
              id: 'h-allowed',
              enabled: true,
              name: 'X-Allowed',
              value: '   ',
              operation: 'set',
              allowEmptyValue: true,
            },
          ],
          responseHeaders: [],
          filters: [],
          redirects: [],
          resourceTypes: DEFAULT_RESOURCE_TYPES,
        },
      ],
    };

    const issues = validateHeaderState(state);

    expect(issues.map((issue) => issue.itemId)).toEqual(['h-blank']);
  });
});
