export const THEME_STORAGE_KEY = 'mHeaderTheme';

export const THEME_PREFERENCES = ['light', 'dark', 'system'] as const;

export type ThemePreference = (typeof THEME_PREFERENCES)[number];
export type ResolvedTheme = Exclude<ThemePreference, 'system'>;

export function normalizeThemePreference(value: unknown): ThemePreference {
  return typeof value === 'string' && THEME_PREFERENCES.includes(value as ThemePreference)
    ? (value as ThemePreference)
    : 'system';
}

export function resolveTheme(
  preference: ThemePreference,
  systemPrefersDark: boolean,
): ResolvedTheme {
  return preference === 'system' ? (systemPrefersDark ? 'dark' : 'light') : preference;
}

export function getCachedThemePreference(): ThemePreference {
  if (typeof window === 'undefined') return 'system';

  try {
    return normalizeThemePreference(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return 'system';
  }
}

export function applyThemePreference(
  preference: ThemePreference,
  systemPrefersDark = getSystemPrefersDark(),
): ResolvedTheme {
  const resolved = resolveTheme(preference, systemPrefersDark);
  document.documentElement.dataset.theme = resolved;
  document.documentElement.dataset.themePreference = preference;
  return resolved;
}

export async function loadThemePreference(): Promise<ThemePreference> {
  if (!hasChromeStorage()) return getCachedThemePreference();

  const stored = await chrome.storage.local.get(THEME_STORAGE_KEY);
  const preference = normalizeThemePreference(stored[THEME_STORAGE_KEY]);
  cacheThemePreference(preference);
  return preference;
}

export async function persistThemePreference(preference: ThemePreference): Promise<void> {
  cacheThemePreference(preference);
  if (hasChromeStorage()) {
    await chrome.storage.local.set({ [THEME_STORAGE_KEY]: preference });
  }
}

export function subscribeThemePreference(
  listener: (preference: ThemePreference) => void,
): () => void {
  const handleLocalStorage = (event: StorageEvent) => {
    if (event.key === THEME_STORAGE_KEY) listener(normalizeThemePreference(event.newValue));
  };
  window.addEventListener('storage', handleLocalStorage);

  if (!hasChromeStorage() || !chrome.storage.onChanged) {
    return () => window.removeEventListener('storage', handleLocalStorage);
  }

  const handleChromeStorage = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ) => {
    if (areaName !== 'local' || !(THEME_STORAGE_KEY in changes)) return;
    const preference = normalizeThemePreference(changes[THEME_STORAGE_KEY].newValue);
    cacheThemePreference(preference);
    listener(preference);
  };

  chrome.storage.onChanged.addListener(handleChromeStorage);
  return () => {
    window.removeEventListener('storage', handleLocalStorage);
    chrome.storage.onChanged.removeListener(handleChromeStorage);
  };
}

function getSystemPrefersDark(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function cacheThemePreference(preference: ThemePreference): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Chrome storage remains the source of truth when localStorage is unavailable.
  }
}

function hasChromeStorage(): boolean {
  return typeof chrome !== 'undefined' && Boolean(chrome.storage?.local);
}
