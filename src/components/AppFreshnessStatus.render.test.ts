import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';
import { get } from 'svelte/store';
import { isFreshnessSurface } from '@/lib/appRefresh';
import { activeConfirm } from '@/stores/confirmStore';
import { transferBusy } from '@/lib/exportConsent';
const mocks = vi.hoisted(() => ({ check: vi.fn(), setStatus: vi.fn() }));
vi.mock('@/stores/appFreshness', async () => {
  const { writable } = await import('svelte/store');
  const state = writable({ status: 'different' });
  mocks.setStatus.mockImplementation((status: string) => state.set({ status }));
  return { appFreshness: { ...state, check: mocks.check } };
});
import Status from './AppFreshnessStatus.svelte';
let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  document.body.replaceChildren();
  activeConfirm.set(null);
  transferBusy.set(false);
  mocks.setStatus('different');
  history.replaceState(null, '', '/');
});
async function render(library = true, ready = 'true') {
  history.replaceState(null, '', '/scenarios');
  const marker = document.createElement('div');
  marker.dataset.appRefreshIdle = ready;
  document.body.appendChild(marker);
  const component = mount(Status as never, { target: marker, props: { library } });
  dispose = () => {
    unmount(component);
    marker.remove();
  };
  flushSync();
  await tick();
  return marker;
}
describe('authoring-only app status and fail-closed refresh', () => {
  it('excludes Player, Presenter, audience and participant surfaces', () => {
    for (const path of [
      '/player',
      '/presenter',
      '/presenter/audit',
      '/audience',
      '/live',
      '/campaign',
      '/shared',
      '/scenario',
    ])
      expect(isFreshnessSurface(path)).toBe(false);
    expect(isFreshnessSurface('/scenarios')).toBe(true);
    expect(isFreshnessSurface('/builder')).toBe(true);
  });
  it('routes routine site status to the footer and only actionable notices to the banner', async () => {
    const banner = document.createElement('div');
    const footer = document.createElement('div');
    document.body.append(banner, footer);
    const top = mount(Status as never, {
      target: banner,
      props: { placement: 'banner', library: true },
    });
    const bottom = mount(Status as never, { target: footer, props: { placement: 'footer' } });
    dispose = () => {
      unmount(top);
      unmount(bottom);
    };
    for (const state of ['checking', 'current', 'different', 'unable', 'current']) {
      mocks.setStatus(state);
      flushSync();
      const routine = state === 'checking' || state === 'current';
      const active = routine ? footer : banner;
      const inactive = routine ? banner : footer;
      expect(active.querySelector('[data-app-freshness]')?.getAttribute('data-app-freshness')).toBe(
        state
      );
      expect(active.querySelector('[role="status"]')?.textContent).toBeTruthy();
      expect(inactive.textContent?.trim()).toBe('');
      expect(inactive.querySelector('[data-app-freshness], button')).toBeNull();
      expect(!!active.querySelector('button')).toBe(!routine);
    }
  });

  it.each(['unable', 'different'])(
    'keeps %s actions at least 44px for mobile and coarse pointers',
    async (status) => {
      mocks.setStatus(status);
      const target = await render();
      const button = target.querySelector<HTMLButtonElement>('button')!;
      expect(button.textContent).toContain(status === 'unable' ? 'Check again' : 'Refresh app');
      for (const token of [
        'min-h-[44px]',
        'min-w-[44px]',
        '[@media(pointer:coarse)]:min-h-[44px]',
        '[@media(pointer:coarse)]:min-w-[44px]',
        'sm:min-h-0',
        'sm:min-w-0',
      ])
        expect(button.classList.contains(token)).toBe(true);
    }
  );

  it('shows guidance instead of a reload control in the builder', async () => {
    const target = await render(false);
    expect(target.textContent).toContain('Finish/save work');
    expect(target.querySelector('button')).toBeNull();
  });
  it('disables refresh for unavailable readiness, active work and a modal', async () => {
    const target = await render(true, 'false');
    const button = target.querySelector<HTMLButtonElement>('button')!;
    expect(button.disabled).toBe(true);
    target.dataset.appRefreshIdle = 'true';
    await tick();
    flushSync();
    await tick();
    expect(button.disabled).toBe(false);
    transferBusy.set(true);
    flushSync();
    expect(button.disabled).toBe(true);
    transferBusy.set(false);
    flushSync();
    const modal = document.createElement('div');
    modal.setAttribute('role', 'dialog');
    document.body.appendChild(modal);
    await tick();
    flushSync();
    await tick();
    expect(button.disabled).toBe(true);
  });
  it('requests explicit confirmation and Cancel releases the lease without touching storage', async () => {
    const target = await render();
    localStorage.setItem('keep-scenario', 'keep');
    target.querySelector<HTMLButtonElement>('button')!.click();
    flushSync();
    const confirm = get(activeConfirm)!;
    expect(confirm.title).toBe('Refresh the app?');
    expect(confirm.explicitActivation).toBe(true);
    activeConfirm.set(null);
    confirm.resolve(false);
    await tick();
    await vi.waitFor(() => expect(get(transferBusy)).toBe(false));
    expect(localStorage.getItem('keep-scenario')).toBe('keep');
  });
});
