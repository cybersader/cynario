import { get } from 'svelte/store';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { APP_THEME_KEY, APP_THEME_OPTIONS, SYSTEM_DARK_QUERY } from '@/lib/theme/appTheme';

async function boot(prefersDark: boolean, saved: string | null = null) {
  const media = new EventTarget();
  const addListener = vi.spyOn(media, 'addEventListener');
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => Object.assign(media, { matches: prefersDark }))
  );
  if (saved !== null) localStorage.setItem(APP_THEME_KEY, saved);
  vi.resetModules();
  const store = await import('./themeStore');
  store.initTheme();
  return {
    ...store,
    addListener,
    deviceChange(matches: boolean) {
      media.dispatchEvent(Object.assign(new Event('change'), { matches }));
    },
  };
}

const root = document.documentElement;
afterEach(() => {
  localStorage.clear();
  delete root.dataset.appTheme;
  root.classList.remove('dark');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('app theme preferences', () => {
  it('uses Soft light by default, follows the device and listens only once', async () => {
    const store = await boot(false);
    expect(window.matchMedia).toHaveBeenCalledWith(SYSTEM_DARK_QUERY);
    expect(get(store.theme)).toBe('system');
    expect(get(store.resolvedTheme)).toBe('soft-light');
    expect(root.dataset.appTheme).toBe('soft-light');
    store.initTheme();
    expect(store.addListener).toHaveBeenCalledTimes(1);
    store.deviceChange(true);
    expect(root.dataset.appTheme).toBe('dusk');
    expect(root.classList.contains('dark')).toBe(true);
    store.deviceChange(false);
    expect(root.dataset.appTheme).toBe('soft-light');
    expect(root.classList.contains('dark')).toBe(false);
    expect(localStorage.getItem(APP_THEME_KEY)).toBeNull();
  });

  it.each([
    ['light', true, 'light', 'light'],
    ['dark', false, 'dark', 'dark'],
    ['system', false, 'soft-light', 'light'],
    ['system', true, 'dusk', 'dark'],
    ['soft-light', true, 'soft-light', 'light'],
    ['dusk', false, 'dusk', 'dark'],
    ['high-contrast', false, 'high-contrast', 'dark'],
  ] as const)(
    'respects saved %s with device dark=%s',
    async (saved, deviceDark, expected, mode) => {
      const store = await boot(deviceDark, saved);
      expect(get(store.theme)).toBe(saved);
      expect(get(store.appColorMode)).toBe(mode);
      expect(root.dataset.appTheme).toBe(expected);
      store.applyDeployThemeDefault({ defaults: { theme: 'dark' } });
      expect(localStorage.getItem(APP_THEME_KEY)).toBe(saved);
      if (saved !== 'system') {
        store.deviceChange(!deviceDark);
        expect(root.dataset.appTheme).toBe(expected);
      }
    }
  );

  it('falls back on invalid storage without silently overwriting it', async () => {
    const store = await boot(false, 'invalid');
    expect(get(store.theme)).toBe('system');
    expect(root.dataset.appTheme).toBe('soft-light');
    expect(localStorage.getItem(APP_THEME_KEY)).toBe('invalid');
  });

  it('applies a deployment default on a fresh visit and preserves a later choice', async () => {
    const store = await boot(false);
    store.applyDeployThemeDefault({ defaults: { theme: 'dark' } });
    expect(localStorage.getItem(APP_THEME_KEY)).toBe('dark');
    store.setTheme('dusk');
    store.applyDeployThemeDefault({ defaults: { theme: 'light' } });
    expect(localStorage.getItem(APP_THEME_KEY)).toBe('dusk');
    expect(root.dataset.appTheme).toBe('dusk');
  });

  it.each([false, true])(
    'site switch flips between Soft light and Dusk (device dark=%s)',
    async (deviceDark) => {
      const store = await boot(deviceDark);
      store.toggleLightDark();
      expect(get(store.theme)).toBe(deviceDark ? 'soft-light' : 'dusk');
      store.toggleLightDark();
      expect(get(store.theme)).toBe(deviceDark ? 'dusk' : 'soft-light');
      store.setTheme('high-contrast');
      store.toggleLightDark();
      expect(get(store.theme)).toBe('soft-light');
    }
  );

  it.each([false, true])('cycles every preference with device dark=%s', async (deviceDark) => {
    const store = await boot(deviceDark);
    expect(get(store.nextTheme)).toBe(deviceDark ? 'soft-light' : 'dark');
    const visited = new Set();
    for (const _ of APP_THEME_OPTIONS) {
      store.toggleTheme();
      visited.add(get(store.theme));
    }
    expect(visited).toEqual(new Set(APP_THEME_OPTIONS.map((item) => item.value)));
    expect(get(store.theme)).toBe('system');
  });
});
