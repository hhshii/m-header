import { DEFAULT_RESOURCE_TYPES } from './resource-types';
import type { HeaderState } from './types';

export const DEFAULT_STATE: HeaderState = {
  activeGroupId: 'profile-1',
  groups: [
    {
      id: 'profile-1',
      name: 'Profile 1',
      enabled: true,
      requestHeaders: [
        {
          id: 'header-debug',
          enabled: false,
          name: 'X-Debug-Mode',
          value: 'true',
          operation: 'set',
        },
      ],
      responseHeaders: [],
      filters: [
        {
          id: 'filter-example',
          enabled: false,
          pattern: 'example.com/',
          matchType: 'contains',
        },
      ],
      redirects: [],
      resourceTypes: DEFAULT_RESOURCE_TYPES,
    },
  ],
};
