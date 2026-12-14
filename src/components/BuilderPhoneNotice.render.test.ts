import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { readFileSync } from 'node:fs';
import BuilderPhoneNotice from './BuilderPhoneNotice.svelte';

const storageKey = 'cynario:builder-phone-notice:dismissed';
const mounted: Array<{ component: ReturnType<typeof mount>; target: HTMLElement }> = [];

function renderNotice() {
  const target = document.createElement('div');
  document.body.append(target);
  const component = mount(BuilderPhoneNotice, { target });
  mounted.push({ component, target });
  flushSync();
  return target;
}

beforeEach(() => sessionStorage.clear());
afterEach(async () => {
  for (const { component, target } of mounted.splice(0)) {
    await unmount(component);
    target.remove();
  }
  vi.restoreAllMocks();
  sessionStorage.clear();
});

describe('phone Builder notice', () => {
  it('renders quiet beta guidance with a narrow-only breakpoint and accessible dismissal', () => {
    const target = renderNotice();
    const notice = target.querySelector('[role="region"]')!;
    expect(target.querySelector('aside')).toBeNull();
    expect(notice.classList.contains('md:hidden')).toBe(true);
    expect(notice.getAttribute('aria-label')).toBe('Builder on phones');
    expect(notice.textContent?.replace(/\s+/g, ' ')).toContain(
      "Cynario's Player and Presenter are built for phones. The Builder is desktop-first during beta while a touch-first editor is planned."
    );
    const button = target.querySelector('button')!;
    expect(button.getAttribute('aria-label')).toBe('Dismiss phone Builder notice');
    expect(button.classList.contains('min-h-11')).toBe(true);
    expect(button.classList.contains('min-w-11')).toBe(true);
    expect(document.activeElement).not.toBe(button);
    expect(notice.getAttribute('role')).not.toBe('alert');
  });

  it('remembers dismissal across mounts in the same session', () => {
    const target = renderNotice();
    target.querySelector('button')!.click();
    flushSync();
    expect(target.querySelector('[role="region"]')).toBeNull();
    expect(sessionStorage.getItem(storageKey)).toBe('1');
    expect(renderNotice().querySelector('[role="region"]')).toBeNull();
  });

  it('shows again in a fresh session', () => {
    sessionStorage.setItem(storageKey, '1');
    expect(renderNotice().querySelector('[role="region"]')).toBeNull();
    sessionStorage.clear();
    expect(renderNotice().querySelector('[role="region"]')).not.toBeNull();
  });

  it('still shows and dismisses when reading and writing storage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Storage disabled', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage disabled', 'SecurityError');
    });
    const target = renderNotice();
    expect(target.querySelector('[role="region"]')).not.toBeNull();
    target.querySelector('button')!.click();
    flushSync();
    expect(target.querySelector('[role="region"]')).toBeNull();
  });

  it('is mounted in both the Lite and Full Builder branches', () => {
    const source = readFileSync('src/components/ScenarioBuilder.svelte', 'utf8');
    const branches = source.split('{#if isLiteMode}')[1].split('{:else}');
    expect(branches[0]).toContain('<BuilderPhoneNotice />');
    expect(branches[1]).toContain('<BuilderPhoneNotice />');
  });
});
