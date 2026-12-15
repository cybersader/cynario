import { afterEach, describe, expect, it } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { get } from 'svelte/store';
import { settings, updateSetting } from '@/stores/settingsStore';
import BuilderSettings from './BuilderSettings.svelte';

let cleanup: (() => void) | null = null;

function mountSettings() {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(BuilderSettings as never, { target, props: {} });
  flushSync();
  cleanup = () => {
    unmount(component);
    target.remove();
  };
  return target;
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
  updateSetting('autoLoadRemoteVideos', null);
});

describe('BuilderSettings remote video loading', () => {
  it('renders all three privacy choices and reflects Ask first by default', () => {
    const target = mountSettings();
    expect(target.textContent).toContain('Remote video loading');
    expect(target.textContent).toContain('third-party video hosts');
    const ask = [...target.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent?.includes('Ask first')
    );
    expect(ask?.getAttribute('aria-pressed')).toBe('true');
  });

  it.each([
    ['Auto-load', true],
    ['Click to load', false],
    ['Ask first', null],
  ] as const)('persists %s', (label, expected) => {
    updateSetting('autoLoadRemoteVideos', null);
    const target = mountSettings();
    const button = [...target.querySelectorAll<HTMLButtonElement>('button')].find((candidate) =>
      candidate.textContent?.includes(label)
    )!;
    button.click();
    flushSync();
    expect(get(settings).autoLoadRemoteVideos).toBe(expected);
    expect(button.getAttribute('aria-pressed')).toBe('true');
  });
});
