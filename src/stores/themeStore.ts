import { derived, get, writable } from 'svelte/store';
import { safeSetItem } from '@/lib/safeStorage';
import {
  APP_THEME_KEY,
  SYSTEM_DARK_QUERY,
  isDarkAppTheme,
  nextAppTheme,
  parseAppTheme,
  resolveAppTheme,
  type AppTheme,
} from '@/lib/theme/appTheme';

function readSavedTheme(): string | null {
  try {
    return window.localStorage.getItem(APP_THEME_KEY);
  } catch {
    return null;
  }
}

export const theme = writable<AppTheme>('system');
const systemDark = writable(true);
export const resolvedTheme = derived([theme, systemDark], ([$theme, $systemDark]) =>
  resolveAppTheme($theme, $systemDark)
);
export const appColorMode = derived(resolvedTheme, ($resolvedTheme) =>
  isDarkAppTheme($resolvedTheme) ? ('dark' as const) : ('light' as const)
);
export const nextTheme = derived([theme, systemDark], ([$theme, $systemDark]) =>
  nextAppTheme($theme, $systemDark)
);

let initialized = false;
let chosen = false;

export function initTheme(): void {
  if (typeof window === 'undefined' || initialized) return;
  initialized = true;
  const media = window.matchMedia?.(SYSTEM_DARK_QUERY);
  systemDark.set(media?.matches ?? false);
  theme.set(parseAppTheme(readSavedTheme()));
  resolvedTheme.subscribe((resolved) => {
    const root = document.documentElement;
    root.dataset.appTheme = resolved;
    root.classList.toggle('dark', isDarkAppTheme(resolved));
  });
  media?.addEventListener?.('change', (event) => systemDark.set(event.matches));
}

export function setTheme(newTheme: AppTheme): void {
  if (typeof window === 'undefined') return;
  initTheme();
  chosen = true;
  theme.set(newTheme);
  safeSetItem(APP_THEME_KEY, newTheme);
}

// Keep deploy defaults for fresh visits. A user choice still wins when storage
// is blocked and the configuration request completes late.
export function applyDeployThemeDefault(
  cfg: { defaults?: { theme?: 'light' | 'dark' } } | null
): void {
  const wanted = cfg?.defaults?.theme;
  if (typeof window === 'undefined' || !wanted || chosen || readSavedTheme() !== null) return;
  setTheme(wanted);
}

export function toggleTheme(): void {
  initTheme();
  setTheme(get(nextTheme));
}

/** The public site's simple switch: flip between one light and one dark theme.
 * The full theme choice lives in the app menu and Settings. */
export const SITE_LIGHT_THEME = 'soft-light' satisfies AppTheme;
export const SITE_DARK_THEME = 'dusk' satisfies AppTheme;
export function toggleLightDark(): void {
  initTheme();
  setTheme(get(appColorMode) === 'dark' ? SITE_LIGHT_THEME : SITE_DARK_THEME);
}
