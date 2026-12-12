import { afterEach, describe, expect, it, vi } from 'vitest';
import { deferred, stubChromeStorage } from './test-helpers';
import {
  getCachedThemePreference,
  loadThemePreference,
  normalizeThemePreference,
  persistThemePreference,
  resolveTheme,
  THEME_STORAGE_KEY,
} from './theme';

describe('theme', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('does not cache a failed Chrome theme change', async () => {
    const { local } = stubChromeStorage();
    vi.stubGlobal('window', { localStorage: new MapStorage() });
    await persistThemePreference('light');
    local.set.mockRejectedValueOnce(new Error('Storage unavailable'));
    await expect(persistThemePreference('dark')).rejects.toThrow('Storage unavailable');
    expect(getCachedThemePreference()).toBe('light');
  });

  it('keeps a newer theme when a slow initial read finishes', async () => {
    const { local } = stubChromeStorage();
    vi.stubGlobal('window', { localStorage: new MapStorage() });
    const read = deferred<Record<string, unknown>>();
    local.get.mockReturnValueOnce(read.promise);
    const pending = loadThemePreference();
    await persistThemePreference('dark');
    read.resolve({ [THEME_STORAGE_KEY]: 'light' });
    await pending;
    expect(getCachedThemePreference()).toBe('dark');
  });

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

class MapStorage extends Map<string, string> {
  getItem = (key: string) => this.get(key) ?? null;
  setItem = (key: string, value: string) => this.set(key, value);
}
