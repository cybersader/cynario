/**
 * What a logic-chip click means, behind the Lab setting.
 *
 * Owner report: "click = builder, but reveal-raw = cursor-adjacent — a user who
 * CLICKS a chip to 'see what's inside' gets the right-panel logic-block
 * BUILDER, while seeing the chip's RAW text requires placing the cursor next to
 * it." Two mutually exclusive readings of one gesture, and only real use
 * settles which is right — so all three ship side by side (owner, 2026-08-19:
 * "do both of those as experimental options").
 *
 * The widget resolves gesture + click-count into an INTENT; the host obeys it.
 * That split is what these tests pin, because it is where the ambiguity used to
 * live.
 */
import { describe, it, expect, vi } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { logicChips, type ChipClick } from './logicChips';
import { CHIP_CLICK_GESTURES, normalizeChipClickGesture } from '@/stores/settingsStore';

const DOC = 'Before {% if score > 1 %}inside{% endif %} after';

function mountEditor(gesture: 'builder' | 'raw' | 'dual', onChipClick: (c: ChipClick) => void) {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: DOC,
      extensions: [logicChips({ engine: 'markdoc', onChipClick, clickGesture: gesture })],
    }),
  });
  return {
    view,
    chip: () => parent.querySelector<HTMLElement>('.cy-chip'),
    destroy: () => {
      view.destroy();
      parent.remove();
    },
  };
}

/** A mousedown carrying a real click count, which is what the widget reads. */
function press(el: HTMLElement, clicks: number) {
  el.dispatchEvent(
    new MouseEvent('mousedown', { bubbles: true, cancelable: true, detail: clicks })
  );
}

describe('the setting itself', () => {
  it('offers three readings and defaults to today’s', () => {
    expect([...CHIP_CLICK_GESTURES]).toEqual(['builder', 'raw', 'dual']);
    expect(normalizeChipClickGesture(undefined)).toBe('builder');
    for (const bad of ['nope', 7, null, {}, 'BUILDER']) {
      expect(normalizeChipClickGesture(bad)).toBe('builder');
    }
  });
});

describe('each reading resolves the gesture its own way', () => {
  it.each([
    ['builder', 1, 'builder'],
    ['builder', 2, 'builder'],
    ['raw', 1, 'raw'],
    ['raw', 2, 'builder'],
    ['dual', 1, 'builder'],
    ['dual', 2, 'raw'],
  ] as const)('%s + %s click(s) → %s', (gesture, clicks, expected) => {
    const onChipClick = vi.fn();
    const { chip, destroy } = mountEditor(gesture, onChipClick);
    const el = chip();
    expect(el, 'no chip rendered').not.toBeNull();

    press(el!, clicks);

    expect(onChipClick).toHaveBeenCalledTimes(1);
    expect(onChipClick.mock.calls[0][0].intent).toBe(expected);
    destroy();
  });
});

describe('what stays true whichever reading is picked', () => {
  it('reports the token span, so the host can act on the real text', () => {
    const onChipClick = vi.fn();
    const { chip, destroy } = mountEditor('builder', onChipClick);
    press(chip()!, 1);

    const click = onChipClick.mock.calls[0][0] as ChipClick;
    expect(DOC.slice(click.from, click.to)).toBe(click.token);
    expect(click.token).toContain('if score');
    destroy();
  });

  it('never lets the click park the cursor by accident', () => {
    // preventDefault on mousedown is what stops a click revealing the token as
    // a side effect — the behaviour the owner was seeing as inconsistent.
    const { chip, destroy } = mountEditor('builder', () => {});
    const el = chip()!;
    const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true, detail: 1 });
    el.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    destroy();
  });
});
