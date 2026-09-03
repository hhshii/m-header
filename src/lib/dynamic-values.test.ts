import { describe, expect, it } from 'vitest';
import { resolveDynamicValues } from './dynamic-values';

describe('resolveDynamicValues', () => {
  it('resolves supported tokens deterministically and leaves unknown tokens visible', () => {
    const value = resolveDynamicValues(
      '{{uuid}}|{{timestamp}}|{{iso_date}}|{{utc_date}}|{{ip_v4}}|{{unknown}}',
      {
        now: 1_700_000_000_000,
        uuid: () => 'fixed-uuid',
        random: () => 0.5,
      },
    );

    expect(value).toBe(
      'fixed-uuid|1700000000|2023-11-14T22:13:20.000Z|Tue, 14 Nov 2023 22:13:20 GMT|128.128.128.128|{{unknown}}',
    );
  });
});
