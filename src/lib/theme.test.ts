import { describe, expect, it } from 'vitest';
import { normalizeThemePreference, resolveTheme } from './theme';

describe('theme', () => {
  it.each([
    ['light', 'light'],
    ['dark', 'dark'],
    ['system', 'system'],
    [undefined, 'system'],
    ['sepia', 'system'],
  ] as const)('normalizeThemePreference(%j) -> %s', (input, expected) => {
    expect(normalizeThemePreference(input)).toBe(expected);
  });

  it.each([
    ['light', true, 'light'],
    ['dark', false, 'dark'],
    ['system', true, 'dark'],
    ['system', false, 'light'],
  ] as const)('resolveTheme(%s, %s) -> %s', (pref, dark, expected) => {
    expect(resolveTheme(pref, dark)).toBe(expected);
  });
});
