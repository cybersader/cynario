import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { SourceLifecycleObservation } from '@/lib/sourceLifecycleObservation';
import SourceLifecycleNotice from './SourceLifecycleNotice.svelte';

let component: ReturnType<typeof mount> | null = null;
let target: HTMLDivElement | null = null;

function render(observation: SourceLifecycleObservation, showActive = true): HTMLDivElement {
  target = document.createElement('div');
  document.body.appendChild(target);
  component = mount(SourceLifecycleNotice as never, { target, props: { observation, showActive } });
  flushSync();
  return target;
}

function declared(
  state: 'active' | 'deprecated' | 'replaced' | 'withdrawn',
  claimBasis: 'verified-publisher' | 'source-address' = 'source-address'
): SourceLifecycleObservation {
  return {
    format: 'source-lifecycle-observation/1',
    sourceUrl: 'https://example.test/index.json',
    status: 'declared',
    state,
    observedAt: '2026-08-02T20:00:00.000Z',
    claimBasis,
    ...(state === 'replaced'
      ? { successorUrl: 'https://next.example.test/index.json?tenant=alpha' }
      : {}),
  };
}

afterEach(() => {
  if (component) unmount(component);
  target?.remove();
  component = null;
  target = null;
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe('SourceLifecycleNotice', () => {
  it('renders Active only when the parent requests it', () => {
    expect(render(declared('active')).textContent).toContain('Active');
    unmount(component!);
    target!.replaceChildren();
    component = mount(SourceLifecycleNotice as never, {
      target: target!,
      props: { observation: declared('active'), showActive: false },
    });
    flushSync();
    expect(target!.textContent?.trim()).toBe('');
  });

  it('renders basis-aware plain-language state and invalid diagnostics', () => {
    expect(render(declared('withdrawn')).textContent).toContain(
      'The file at this source address says this source was withdrawn'
    );
    unmount(component!);
    target!.replaceChildren();
    component = mount(SourceLifecycleNotice as never, {
      target: target!,
      props: { observation: declared('deprecated', 'verified-publisher') },
    });
    flushSync();
    expect(target!.textContent).toContain(
      'The publisher says this source is no longer recommended'
    );
  });

  it('renders an explicit replacement action without fetching the successor', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const view = render(declared('replaced'));
    expect(view.querySelector('[data-open-source-replacement]')?.textContent).toContain(
      'Open replacement'
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
