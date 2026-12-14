import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import PresenterWorldReference from './PresenterWorldReference.svelte';

const mounted: Array<ReturnType<typeof mount>> = [];

function render(props: Record<string, unknown> = {}) {
  const target = document.createElement('div');
  document.body.append(target);
  mounted.push(mount(PresenterWorldReference as never, { target, props }));
  flushSync();
  return target;
}

afterEach(async () => {
  while (mounted.length) await unmount(mounted.pop()!);
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('PresenterWorldReference', () => {
  it('offers a concise empty reference without redundant empty sections', () => {
    const target = render();
    expect(target.textContent).toContain('World reference');
    expect(target.textContent).toContain(
      'No world reference or current Scene guidance was supplied'
    );
    expect(target.querySelector('details')).toBeNull();
  });

  it('consults synthetic world and current guidance as escaped text with no transfer or authored elements', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const storageSpy = vi.spyOn(Storage.prototype, 'setItem');
    const target = render({
      sceneTitle: 'Synthetic briefing',
      perspective: 'Operations knows only the reported service loss.',
      guidance: '<script>throw new Error("unsafe")</script> Keep future facts private.',
      documents: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          title: 'Synthetic organization',
          content:
            '# Reference\n<img src="https://example.invalid/beacon">\nThe fictional team has two responders.',
        },
      ],
    });
    const disclosures = [...target.querySelectorAll('details')];
    expect(disclosures).toHaveLength(3);
    expect(disclosures.every((item) => !item.open)).toBe(true);
    for (const item of disclosures) item.open = true;
    expect(target.textContent).toContain('The fictional team has two responders');
    expect(target.textContent).toContain('<script>');
    expect(target.querySelector('script, img, iframe, a, input, textarea, button')).toBeNull();
    expect(target.textContent).toContain('does not send content to participants');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(storageSpy).not.toHaveBeenCalled();
  });
});
