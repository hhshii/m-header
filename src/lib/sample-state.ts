import type { HeaderState } from './types';

export const DEFAULT_STATE: HeaderState = {
  activeGroupId: 'profile-1',
  groups: [
    {
      id: 'profile-1',
      name: 'Profile 1',
      enabled: true,
      headers: [
        {
          id: 'header-debug',
          enabled: false,
          name: 'X-Debug-Mode',
          value: 'true',
          operation: 'set',
        },
      ],
      filters: [
        {
          id: 'filter-example',
          enabled: false,
          pattern: '||example.com/',
        },
      ],
    },
  ],
};
