export const APP_THEME_OPTIONS = [
  { value: 'system', label: 'System', description: 'Follow this device' },
  { value: 'soft-light', label: 'Soft light', description: 'Warm paper' },
  { value: 'light', label: 'Light', description: 'Bright white' },
  { value: 'dusk', label: 'Dusk', description: 'Blue grey' },
  { value: 'dark', label: 'Dark', description: 'Near black' },
  { value: 'high-contrast', label: 'High contrast', description: 'Strong outlines' },
] as const;

export type AppTheme = (typeof APP_THEME_OPTIONS)[number]['value'];
export type ResolvedAppTheme = Exclude<AppTheme, 'system'>;
export const APP_THEME_KEY = 'cynario_theme';
export const SYSTEM_DARK_QUERY = '(prefers-color-scheme: dark)';
export const SYSTEM_THEME = { light: 'soft-light', dark: 'dusk' } as const;

export function parseAppTheme(value: string | null): AppTheme {
  return APP_THEME_OPTIONS.find((option) => option.value === value)?.value ?? 'system';
}

export function resolveAppTheme(theme: AppTheme, prefersDark: boolean): ResolvedAppTheme {
  return theme === 'system' ? SYSTEM_THEME[prefersDark ? 'dark' : 'light'] : theme;
}

export function isDarkAppTheme(theme: ResolvedAppTheme): boolean {
  return theme === 'dark' || theme === 'dusk' || theme === 'high-contrast';
}

// Give System users the opposite color mode on the first tap, while still
// letting every choice be reached through the same one-click control.
export function nextAppTheme(theme: AppTheme, prefersDark: boolean): AppTheme {
  const cycle: readonly AppTheme[] = prefersDark
    ? ['system', 'soft-light', 'dark', 'light', 'dusk', 'high-contrast']
    : ['system', 'dark', 'soft-light', 'dusk', 'light', 'high-contrast'];
  return cycle[(cycle.indexOf(theme) + 1) % cycle.length];
}
