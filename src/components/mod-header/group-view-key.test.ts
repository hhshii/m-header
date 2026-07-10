import { describe, expect, it } from 'vitest';
import { groupViewKey } from './group-view-key';

describe('groupViewKey', () => {
  it('changes the rule view identity when the selected group changes', () => {
    expect(groupViewKey('alpha')).not.toBe(groupViewKey('beta'));
  });
});
