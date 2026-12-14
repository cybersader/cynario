import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount, type Component } from 'svelte';
import { readFileSync } from 'node:fs';
import AudienceDisplayControls, {
  type AudienceDisplayControlsProps,
} from './AudienceDisplayControls.svelte';

// Adapt Astro's diagnostic call shape to the actual Svelte runtime, retaining exact props.
const DisplayComponent =
  AudienceDisplayControls as unknown as Component<AudienceDisplayControlsProps>;

const mounted: Array<{ component: ReturnType<typeof mount>; target: HTMLElement }> = [];
function render(props: Omit<AudienceDisplayControlsProps, 'onchange'> = {}) {
  const target = document.createElement('div');
  document.body.append(target);
  const onchange = vi.fn<AudienceDisplayControlsProps['onchange']>();
  const component = mount(DisplayComponent, { target, props: { onchange, ...props } });
  mounted.push({ component, target });
  flushSync();
  (target.querySelector('button') as HTMLButtonElement).click();
  flushSync();
  return { target, onchange };
}
function button(target: HTMLElement, label: string) {
  const result = [...target.querySelectorAll('button')].find(
    (b) => b.getAttribute('aria-label') === label || b.textContent?.trim() === label
  );
  if (!result) throw new Error(`Missing control ${label}`);
  return result;
}
afterEach(async () => {
  for (const item of mounted.splice(0)) {
    await unmount(item.component);
    item.target.remove();
  }
});

describe('Audience Display controls', () => {
  it('starts with Fit slide and exposes only local display callbacks', () => {
    const { target, onchange } = render();
    expect(button(target, 'Fit slide').getAttribute('aria-pressed')).toBe('true');
    button(target, 'Fit width').click();
    button(target, 'Zoom in').click();
    button(target, 'Zoom out').click();
    button(target, 'Reset').click();
    expect(onchange.mock.calls).toEqual([
      ['width', 100],
      ['manual', 110],
      ['manual', 90],
      ['slide', 100],
    ]);
    expect(target.textContent).toContain("facilitator's view and navigation stay unchanged");
  });

  it('keeps Decision text enlargement separate from slide fit and never reduces it below 100%', () => {
    const { target, onchange } = render({ kind: 'decision', percentage: 100 });
    expect(target.textContent).not.toContain('Fit slide');
    expect(target.textContent).not.toContain('Fit width');
    expect(button(target, 'Reduce text size').disabled).toBe(true);
    button(target, 'Enlarge text').click();
    expect(onchange).toHaveBeenCalledWith('manual', 110);
  });

  it('caps Decision text at 200% and slide zoom at 400%', () => {
    const decision = render({ kind: 'decision', percentage: 200 });
    expect(button(decision.target, 'Enlarge text').disabled).toBe(true);
    const slides = render({ percentage: 400 });
    expect(button(slides.target, 'Zoom in').disabled).toBe(true);
  });

  it('closes Display on Escape and restores the trigger focus', () => {
    const { target } = render();
    button(target, 'Fit slide').focus();
    button(target, 'Fit slide').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    );
    flushSync();
    expect(button(target, 'Display').getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(button(target, 'Display'));
  });

  it('declares 44px targets, wrapping controls, native zoom and no global scaling', () => {
    const source = readFileSync('src/components/presenter/AudienceDisplayControls.svelte', 'utf8');
    expect(source).toMatch(/min-height:\s*44px/);
    expect(source).toMatch(/min-width:\s*44px/);
    expect(source).toMatch(/flex-wrap:\s*wrap/);
    expect(source).not.toMatch(/(?:^|[;{])\s*zoom\s*:/m);
    expect(source).toContain('Browser zoom and pinch zoom remain available');
  });
});
