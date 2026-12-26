import { hasChromeStorage } from './utils';

export const THEME_STORAGE_KEY = 'mHeaderTheme';
const key = THEME_STORAGE_KEY;
export type ThemePreference = 'light' | 'dark' | 'system';
export const normalizeThemePreference = (v: unknown): ThemePreference =>
  v === 'light' || v === 'dark' ? v : 'system';
export const resolveTheme = (pref: ThemePreference, dark: boolean) =>
  pref === 'system' ? (dark ? 'dark' : 'light') : pref;

let rev = 0;
function cache(value?: ThemePreference) {
  try {
    if (value) window.localStorage.setItem(key, value);
    return normalizeThemePreference(window.localStorage.getItem(key));
  } catch {
    return value ?? 'system';
  }
}
export const getCachedThemePreference = () => cache();
export function applyThemePreference(pref: ThemePreference) {
  const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.dataset.theme = resolveTheme(pref, dark);
  document.documentElement.dataset.themePreference = pref;
}
export async function loadThemePreference() {
  if (!hasChromeStorage()) return cache();
  const start = rev;
  const value = (await chrome.storage.local.get(key))[key];
  return start === rev ? cache(normalizeThemePreference(value)) : cache();
}
export async function persistThemePreference(pref: ThemePreference) {
  const change = ++rev;
  if (hasChromeStorage()) await chrome.storage.local.set({ [key]: pref });
  if (change === rev) cache(pref);
}
export function watchTheme(listener: (pref: ThemePreference) => void) {
  const sys = window.matchMedia('(prefers-color-scheme: dark)');
  const events = hasChromeStorage() && chrome.storage.onChanged;
  const show = (p: ThemePreference) => {
    applyThemePreference(p);
    listener(p);
  };
  const refresh = () => show(cache());
  const onChange = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'local' && key in changes) {
      rev++;
      show(cache(normalizeThemePreference(changes[key].newValue)));
    }
  };
  const ac = new AbortController();
  sys.addEventListener('change', refresh, { signal: ac.signal });
  if (events) events.addListener(onChange);
  else window.addEventListener('storage', refresh, { signal: ac.signal });
  const start = rev;
  void loadThemePreference().then((v) => start === rev && show(v), refresh);
  return () => {
    rev++;
    ac.abort();
    if (events) events.removeListener(onChange);
  };
}
