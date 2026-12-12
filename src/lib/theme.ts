import { hasChromeStorage } from './utils';

export const THEME_STORAGE_KEY = 'mHeaderTheme';
const THEME_PREFERENCES = ['light', 'dark', 'system'] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];
type ResolvedTheme = Exclude<ThemePreference, 'system'>;

export const normalizeThemePreference = (value: unknown): ThemePreference =>
  typeof value === 'string' && (THEME_PREFERENCES as readonly string[]).includes(value)
    ? (value as ThemePreference)
    : 'system';

export const resolveTheme = (pref: ThemePreference, systemDark: boolean): ResolvedTheme =>
  pref === 'system' ? (systemDark ? 'dark' : 'light') : pref;

let themeRevision = 0;

function cacheTheme(pref: ThemePreference): void {
  themeRevision++;
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, pref);
  } catch {
    // Chrome storage remains source of truth.
  }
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
  pref: ThemePreference,
  systemDark = typeof window !== 'undefined' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches,
): ResolvedTheme {
  const resolved = resolveTheme(pref, systemDark);
  document.documentElement.dataset.theme = resolved;
  document.documentElement.dataset.themePreference = pref;
  return resolved;
}

export async function loadThemePreference(): Promise<ThemePreference> {
  if (!hasChromeStorage()) return getCachedThemePreference();
  const revision = themeRevision;
  const pref = normalizeThemePreference(
    (await chrome.storage.local.get(THEME_STORAGE_KEY))[THEME_STORAGE_KEY],
  );
  if (revision !== themeRevision) return getCachedThemePreference();
  cacheTheme(pref);
  return pref;
}

export async function persistThemePreference(pref: ThemePreference): Promise<void> {
  if (hasChromeStorage()) await chrome.storage.local.set({ [THEME_STORAGE_KEY]: pref });
  cacheTheme(pref);
}

export function subscribeThemePreference(listener: (pref: ThemePreference) => void): () => void {
  const onStorage = (e: StorageEvent) =>
    e.key === THEME_STORAGE_KEY && listener(normalizeThemePreference(e.newValue));
  if (!hasChromeStorage() || !chrome.storage.onChanged) {
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }
  const onChrome = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area !== 'local' || !(THEME_STORAGE_KEY in changes)) return;
    const pref = normalizeThemePreference(changes[THEME_STORAGE_KEY].newValue);
    cacheTheme(pref);
    listener(pref);
  };
  chrome.storage.onChanged.addListener(onChrome);
  return () => chrome.storage.onChanged.removeListener(onChrome);
}
