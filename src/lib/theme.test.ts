import { describe, expect, it } from 'vitest';
import { normalizeThemePreference, resolveTheme } from './theme';

describe('normalizeThemePreference', () => {
  it.each(['light', 'dark', 'system'] as const)('accepts %s', (preference) => {
    expect(normalizeThemePreference(preference)).toBe(preference);
  });

  it('falls back to the system preference for missing or invalid values', () => {
    expect(normalizeThemePreference(undefined)).toBe('system');
    expect(normalizeThemePreference('sepia')).toBe('system');
  });
});

describe('resolveTheme', () => {
  it('keeps an explicit theme regardless of the system preference', () => {
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });

  it('resolves system from prefers-color-scheme', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
  });
});
