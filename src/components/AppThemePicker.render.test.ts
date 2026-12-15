import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, it } from 'vitest';
import { APP_THEME_KEY, APP_THEME_OPTIONS } from '@/lib/theme/appTheme';
import { setTheme } from '@/stores/themeStore';
import AppThemePicker from './AppThemePicker.svelte';

let component: Record<string, unknown> | undefined;
afterEach(async () => {
  if (component) await unmount(component);
  document.body.replaceChildren();
  document.documentElement.classList.remove('dark');
  delete document.documentElement.dataset.appTheme;
  localStorage.clear();
});

it('renders six selectable previews and the browser-only scope note', () => {
  setTheme('system');
  // Astro wraps the imported component type with its client directive props.
  component = mount(AppThemePicker as never, { target: document.body });
  flushSync();
  const picker = document.querySelector('fieldset')!;
  expect(picker.querySelector('legend')?.textContent).toContain('Color theme');
  const radios = [...picker.querySelectorAll<HTMLInputElement>('input[type=radio]')];
  expect(radios.map((radio) => radio.value)).toEqual(APP_THEME_OPTIONS.map((item) => item.value));
  expect(
    radios.map((radio) => radio.labels?.[0]?.querySelector('.pick-name')?.textContent?.trim())
  ).toEqual(APP_THEME_OPTIONS.map((item) => item.label));
  expect(radios[0].labels?.[0]?.querySelectorAll('[data-theme-swatch]')).toHaveLength(2);
  expect(radios.filter((radio) => radio.checked).map((radio) => radio.value)).toEqual(['system']);
  expect(picker.textContent?.replace(/\s+/g, ' ')).toContain(
    'Only on this browser. Scenario colors chosen by the author stay as they are.'
  );
  radios.find((radio) => radio.value === 'dusk')!.click();
  flushSync();
  expect(localStorage.getItem(APP_THEME_KEY)).toBe('dusk');
  expect(document.documentElement.dataset.appTheme).toBe('dusk');
  expect(radios.filter((radio) => radio.checked).map((radio) => radio.value)).toEqual(['dusk']);
});
