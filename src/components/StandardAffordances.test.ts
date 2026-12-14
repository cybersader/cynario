/**
 * Focused render/interaction pins for StandardAffordances — the SHARED standard
 * affordance surface extracted in Slice C (mode/render-pipeline modularization).
 * The component mounts cleanly in isolation (pure props), so these exercise the
 * two mounts directly:
 *   • preview mode → inert controls (every control disabled, no handler);
 *   • play mode → live handlers fire (choice → advanceVia, continue, submit),
 *     plus the outcome/completion block.
 * The full player/preview integration is already pinned by startScene.render and
 * guardedPathsPlacement.render; this covers the component's own seam.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import type { Output } from '@/types/scenario';
import { outcomePresentation } from '@/lib/outcomePresentation';
import StandardAffordances from './StandardAffordances.svelte';

let mounted: { target: HTMLElement; cleanup: () => void } | null = null;

function mountComp(props: Record<string, unknown>) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const comp = mount(StandardAffordances as never, { target, props });
  flushSync();
  mounted = {
    target,
    cleanup: () => {
      unmount(comp);
      target.remove();
    },
  };
  return mounted;
}

afterEach(() => {
  mounted?.cleanup();
  mounted = null;
});

function btn(root: HTMLElement, text: string): HTMLButtonElement | null {
  return (
    [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      (b.textContent ?? '').includes(text)
    ) ?? null
  );
}

// ── preview mode: inert ───────────────────────────────────────────────────────

describe('StandardAffordances — preview mode is inert', () => {
  const controls: Output[] = [
    { id: 'o1', type: 'button', label: 'Pick me' },
    { id: 'o2', type: 'text', label: 'Your name', input: { var: 'name', placeholder: 'name…' } },
  ];

  it('renders the control list with every control disabled', () => {
    const { target } = mountComp({ mode: 'preview', controls });
    const choice = btn(target, 'Pick me');
    expect(choice).toBeTruthy();
    expect(choice!.disabled).toBe(true);
    const input = target.querySelector<HTMLInputElement>('input[type="text"]');
    expect(input).toBeTruthy();
    expect(input!.disabled).toBe(true);
  });

  it('renders nothing when there are no controls', () => {
    const { target } = mountComp({ mode: 'preview', controls: [] });
    expect(target.querySelector('button')).toBeNull();
    expect(target.querySelector('input')).toBeNull();
    // no unplaced-section label when there is nothing appended
    expect(target.textContent).not.toContain('unplaced');
  });

  it('marks the appended-unplaced section with an honest preview-only label', () => {
    const { target } = mountComp({ mode: 'preview', controls });
    // the quiet hairline label that tells the author these are auto-appended
    expect(target.textContent).toContain('unplaced (renders at the end)');
  });

  it('never renders the unplaced label in play mode (player untouched)', () => {
    const output: Output = { id: 'o-go', type: 'button', label: 'Go forward' };
    const { target } = mountComp({
      mode: 'play',
      buttonOutputs: [{ output, gate: { visible: true, enabled: true } }],
    });
    expect(target.textContent).not.toContain('unplaced');
  });

  it('never renders the live completion actions in preview', () => {
    const { target } = mountComp({
      mode: 'preview',
      controls,
      // play-only props are ignored in preview
      isComplete: true,
      canContinue: true,
    });
    expect(btn(target, 'Play again')).toBeNull();
    expect(btn(target, 'Continue')).toBeNull();
  });

  it('renders an explicitly provided node-local terminal presentation without live actions', () => {
    const { target } = mountComp({
      mode: 'preview',
      controls: [],
      presentation: outcomePresentation({
        terminalOutcome: { type: 'failure', feedback: 'Node-local feedback.' },
      }),
    });
    expect(target.textContent).toContain('Unsuccessful outcome');
    expect(target.textContent).toContain('Scenario complete');
    expect(target.textContent).toContain('Node-local feedback.');
    expect(btn(target, 'Play again')).toBeNull();
  });
});

// ── play mode: live handlers ──────────────────────────────────────────────────

describe('StandardAffordances — play mode fires live handlers', () => {
  it('a choice button routes through advanceVia with its output', () => {
    const advanceVia = vi.fn();
    const output: Output = { id: 'o-go', type: 'button', label: 'Go forward' };
    const { target } = mountComp({
      mode: 'play',
      buttonOutputs: [{ output, gate: { visible: true, enabled: true } }],
      advanceVia,
    });
    btn(target, 'Go forward')!.click();
    flushSync();
    expect(advanceVia).toHaveBeenCalledWith(output);
  });

  it('a gated-disabled choice is disabled and shows its reason', () => {
    const advanceVia = vi.fn();
    const output: Output = { id: 'o-locked', type: 'button', label: 'Locked door' };
    const { target } = mountComp({
      mode: 'play',
      buttonOutputs: [{ output, gate: { visible: true, enabled: false, reason: 'Need the key' } }],
      advanceVia,
    });
    const b = btn(target, 'Locked door')!;
    expect(b.disabled).toBe(true);
    expect(target.textContent).toContain('Need the key');
  });

  it('the continue passthrough fires handleContinue', () => {
    const handleContinue = vi.fn();
    const { target } = mountComp({ mode: 'play', canContinue: true, handleContinue });
    btn(target, 'Continue')!.click();
    flushSync();
    expect(handleContinue).toHaveBeenCalled();
  });

  it('gates every routable standard exit while preserving the completion surface', () => {
    const output: Output = { id: 'exit', type: 'button', label: 'Leave slides' };
    let current = mountComp({
      mode: 'play',
      standardExitAvailable: false,
      buttonOutputs: [{ output, gate: { visible: true, enabled: false, reason: 'Wait' } }],
      canContinue: true,
    });
    expect(btn(current.target, 'Leave slides')).toBeNull();
    expect(btn(current.target, 'Continue')).toBeNull();
    current.cleanup();

    current = mountComp({
      mode: 'play',
      standardExitAvailable: false,
      inputOutputs: [
        {
          output: { id: 'text', type: 'text', label: 'Text' },
          gate: { visible: true, enabled: true },
        },
        {
          output: { id: 'number', type: 'number', label: 'Number' },
          gate: { visible: true, enabled: true },
        },
        {
          output: { id: 'enum', type: 'enum', label: 'Enum', input: { options: ['A'] } },
          gate: { visible: true, enabled: true },
        },
        {
          output: { id: 'multi', type: 'multi', label: 'Multi', input: { options: ['A'] } },
          gate: { visible: true, enabled: true },
        },
        {
          output: { id: 'boolean', type: 'boolean', label: 'Boolean' },
          gate: { visible: true, enabled: true },
        },
      ],
    });
    expect(current.target.querySelector('form')).toBeNull();
    expect(current.target.querySelector('input')).toBeNull();
    expect(btn(current.target, 'Submit')).toBeNull();
    current.cleanup();

    current = mountComp({
      mode: 'play',
      standardExitAvailable: false,
      isComplete: true,
      presentation: outcomePresentation(),
    });
    expect(btn(current.target, 'Play again')).not.toBeNull();
  });

  it('the outcome block shows Play again (allowReplay) + fires handleRestart', () => {
    const handleRestart = vi.fn();
    const { target } = mountComp({
      mode: 'play',
      isComplete: true,
      allowReplay: true,
      presentation: outcomePresentation({
        matchedOutcome: { id: 'r', ending: 'You survived' },
        finalScore: 42,
      }),
      handleRestart,
    });
    expect(target.textContent).toContain('You survived');
    expect(target.textContent).toContain('Score: 42');
    btn(target, 'Play again')!.click();
    flushSync();
    expect(handleRestart).toHaveBeenCalled();
  });

  it('the outcome block hides Play again when allowReplay is false', () => {
    const { target } = mountComp({
      mode: 'play',
      isComplete: true,
      allowReplay: false,
      presentation: outcomePresentation(),
    });
    expect(btn(target, 'Play again')).toBeNull();
    // the Back link is still present
    expect(target.querySelector('a')).toBeTruthy();
  });

  it('locks choices, inputs, Continue, and Play again without firing handlers', () => {
    const advanceVia = vi.fn();
    const output: Output = { id: 'locked-choice', type: 'button', label: 'Locked choice' };
    let mounted = mountComp({
      mode: 'play',
      interactionLocked: true,
      buttonOutputs: [{ output, gate: { visible: true, enabled: true } }],
      advanceVia,
    });
    expect(btn(mounted.target, 'Locked choice')?.disabled).toBe(true);
    btn(mounted.target, 'Locked choice')?.click();
    expect(advanceVia).not.toHaveBeenCalled();
    mounted.cleanup();

    const submitInput = vi.fn();
    mounted = mountComp({
      mode: 'play',
      interactionLocked: true,
      inputOutputs: [
        {
          output: { id: 'locked-input', type: 'text', label: 'Locked input' },
          gate: { visible: true, enabled: true },
        },
      ],
      submitInput,
    });
    expect(mounted.target.querySelector<HTMLInputElement>('input')?.disabled).toBe(true);
    expect(btn(mounted.target, 'Submit')?.disabled).toBe(true);
    mounted.cleanup();

    const handleContinue = vi.fn();
    mounted = mountComp({
      mode: 'play',
      interactionLocked: true,
      canContinue: true,
      handleContinue,
    });
    expect(btn(mounted.target, 'Continue')?.disabled).toBe(true);
    mounted.cleanup();

    const handleRestart = vi.fn();
    mounted = mountComp({
      mode: 'play',
      interactionLocked: true,
      isComplete: true,
      presentation: outcomePresentation(),
      handleRestart,
    });
    expect(btn(mounted.target, 'Play again')?.disabled).toBe(true);
    btn(mounted.target, 'Play again')?.click();
    expect(handleRestart).not.toHaveBeenCalled();
  });

  it('an input field submits through submitInput when its gate is enabled', () => {
    const submitInput = vi.fn();
    const output: Output = {
      id: 'o-name',
      type: 'text',
      label: 'Your name',
      input: { var: 'name' },
    };
    const { target } = mountComp({
      mode: 'play',
      inputOutputs: [{ output, gate: { visible: true, enabled: true } }],
      submitInput,
    });
    const form = target.querySelector('form')!;
    form.requestSubmit();
    flushSync();
    expect(submitInput).toHaveBeenCalledWith(output);
  });
});

// ── affordance band surface: canvas continuity ────────────────────────────────

/**
 * The band sits on the Scenario's authored canvas (PresentationCanvas paints
 * `bg-canvas`). An after-content band must paint nothing, so the canvas reads
 * continuously; a docked band is sticky over live prose, so it must be OPAQUE
 * in that same canvas colour. The old `bg-surface-2` / `bg-surface-2/95` +
 * `backdrop-blur-sm` broke both: a lighter enclosure when static, and prose
 * bleeding through when docked. These pin the surface without pinning the
 * padding/sticky classes that the layout owns.
 */
describe('StandardAffordances — affordance bands sit on the authored canvas', () => {
  const choice: Output = { id: 'c1', type: 'button', label: 'Review the information' };
  const enumInput: Output = {
    id: 'i1',
    type: 'enum',
    label: 'Which system is affected?',
    input: { var: 'system', options: ['Mail relay', 'Domain controller'], required: true },
  };

  function band(target: HTMLElement, placement: 'docked' | 'after-content'): HTMLElement {
    return target.querySelector<HTMLElement>(`[data-decision-choice-band="${placement}"]`)!;
  }

  it('paints no surface of its own after content, in play and preview', () => {
    const play = mountComp({
      mode: 'play',
      choicePlacement: 'after-content',
      buttonOutputs: [{ output: choice, gate: { visible: true, enabled: true } }],
    });
    const playBand = band(play.target, 'after-content');
    expect(playBand.className).not.toContain('bg-surface-2');
    expect(playBand.className).not.toContain('bg-canvas');
    expect(playBand.className).not.toContain('backdrop-blur');
    // the separator hairline and the reading padding are unchanged
    expect(playBand.className).toContain('border-t');
    expect(playBand.className).toContain('px-4');
    play.cleanup();

    const { target } = mountComp({
      mode: 'preview',
      choicePlacement: 'after-content',
      controls: [choice],
    });
    const previewBand = band(target, 'after-content');
    expect(previewBand.className).not.toContain('bg-surface-2');
    expect(previewBand.className).not.toContain('backdrop-blur');
  });

  it('docks opaque in the canvas colour, keeping sticky mechanics and the safe area', () => {
    const play = mountComp({
      mode: 'play',
      choicePlacement: 'docked',
      buttonOutputs: [{ output: choice, gate: { visible: true, enabled: true } }],
    });
    const playBand = band(play.target, 'docked');
    expect(playBand.className).toContain('bg-canvas');
    // opaque: no alpha suffix, no blur standing in for opacity
    expect(playBand.className).not.toContain('bg-surface-2');
    expect(playBand.className).not.toMatch(/bg-\S+\/\d/);
    expect(playBand.className).not.toContain('backdrop-blur');
    expect(playBand.className).toContain('sticky');
    expect(playBand.className).toContain('bottom-0');
    expect(playBand.className).toContain('mt-auto');
    // no visible band: the page canvas only, with no hairline box around it
    expect(playBand.className).not.toMatch(/(^|\s)border(-[tb])?(\s|$)/);
    expect(playBand.className).not.toContain('border-border');
    // The safe-area padding is a `max(…, env(…))` declaration, which jsdom drops
    // on assignment — it is asserted against a real engine in the browser gate.
    play.cleanup();

    const { target } = mountComp({
      mode: 'preview',
      choicePlacement: 'docked',
      controls: [choice],
    });
    const previewBand = band(target, 'docked');
    expect(previewBand.className).toContain('bg-canvas');
    expect(previewBand.className).toContain('sticky');
    expect(previewBand.className).not.toContain('backdrop-blur');
    expect(previewBand.className).toContain('px-3');
  });

  it('treats the input page as the same band and keeps its error readable', () => {
    const { target } = mountComp({
      mode: 'play',
      inputOutputs: [{ output: enumInput, gate: { visible: true, enabled: true } }],
      inputError: 'Pick an option before continuing.',
    });
    const inputBand = target.querySelector<HTMLElement>('[data-standard-affordance="input"]')!;
    expect(inputBand).toBeTruthy();
    expect(inputBand.className).not.toContain('bg-surface-2');
    expect(inputBand.className).toContain('border-t');
    // the enum options and the required-input error still render inside it
    expect(inputBand.querySelectorAll('input[type="radio"]').length).toBe(2);
    expect(inputBand.textContent).toContain('Which system is affected?');
    const error = inputBand.querySelector('[role="alert"]')!;
    expect(error.textContent).toContain('Pick an option before continuing.');
    expect(error.className).toContain('text-failure');
  });

  it('treats the Continue passthrough as the same band', () => {
    const { target } = mountComp({ mode: 'play', canContinue: true });
    const continueBand = target.querySelector<HTMLElement>(
      '[data-standard-affordance="continue"]'
    )!;
    expect(continueBand).toBeTruthy();
    expect(continueBand.className).not.toContain('bg-surface-2');
    expect(btn(continueBand, 'Continue')).not.toBeNull();
  });

  it('leaves the choice buttons themselves individually distinct', () => {
    const { target } = mountComp({
      mode: 'play',
      choicePlacement: 'docked',
      buttonOutputs: [
        { output: choice, gate: { visible: true, enabled: true } },
        {
          output: { id: 'c2', type: 'button', label: 'Escalate' },
          gate: { visible: true, enabled: false, reason: 'Needs the triage note first' },
        },
      ],
    });
    const buttons = [...band(target, 'docked').querySelectorAll('button')];
    expect(buttons.length).toBe(2);
    for (const button of buttons) {
      expect(button.className).toContain('min-h-[44px]');
      // outline choice: border only, transparent until hover/focus fills it
      expect(button.className).toContain('bg-transparent');
      expect(button.className).not.toMatch(/(^|\s)bg-surface/);
      expect(button.className).toContain('border-border-strong');
      expect(button.className).toContain('enabled:hover:bg-accent/10');
      expect(button.className).toContain('enabled:focus-visible:bg-accent/10');
      expect(button.className).toContain('focus-visible:ring-2');
    }
    expect(buttons[1].disabled).toBe(true);
    expect(buttons[1].textContent).toContain('Needs the triage note first');
  });
});

// ── play mode: multi-field form owned by one `submit` Output ────────────────────

describe('StandardAffordances — play mode multi-field form', () => {
  const gate = { visible: true, enabled: true };
  const fields = [
    { output: { id: 'a', type: 'text', label: 'A', input: { var: 'a' } } as Output, gate },
    { output: { id: 'b', type: 'text', label: 'B', input: { var: 'b' } } as Output, gate },
  ];
  const formSubmit = { output: { id: 's', type: 'submit', label: 'File it' } as Output, gate };

  it('renders one form with one button labelled by the submit output', () => {
    const submitForm = vi.fn();
    const submitInput = vi.fn();
    const { target } = mountComp({
      mode: 'play',
      inputOutputs: fields,
      formSubmit,
      submitForm,
      submitInput,
    });
    expect(target.querySelectorAll('form').length).toBe(1);
    const buttons = [...target.querySelectorAll('button')];
    expect(buttons.map((b) => b.textContent?.trim())).toEqual(['File it']);
    target.querySelector('form')!.requestSubmit();
    flushSync();
    expect(submitForm).toHaveBeenCalledTimes(1);
    expect(submitInput).not.toHaveBeenCalled();
  });

  it('falls back to "Submit" for an unlabelled submit output', () => {
    const { target } = mountComp({
      mode: 'play',
      inputOutputs: fields,
      formSubmit: { ...formSubmit, output: { id: 's', type: 'submit' } as Output },
    });
    expect(target.querySelector('button')?.textContent?.trim()).toBe('Submit');
  });

  it('a disabled submit gate or a participant lock blocks the form', () => {
    const submitForm = vi.fn();
    const { target } = mountComp({
      mode: 'play',
      inputOutputs: fields,
      formSubmit: {
        ...formSubmit,
        gate: { visible: true, enabled: false, reason: 'Not yet' },
      },
      submitForm,
    });
    expect(target.querySelector('button')!.disabled).toBe(true);
    expect(target.textContent).toContain('Not yet');
    target.querySelector('form')!.requestSubmit();
    flushSync();
    expect(submitForm).not.toHaveBeenCalled();
  });

  it('without a submit output each field keeps its own Submit', () => {
    const { target } = mountComp({ mode: 'play', inputOutputs: fields });
    expect(target.querySelectorAll('form').length).toBe(2);
    expect([...target.querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual([
      'Submit',
      'Submit',
    ]);
  });
});

describe('StandardAffordances — opt-in Cards', () => {
  const outputs = [
    {
      output: {
        id: 'one',
        type: 'button',
        label: 'First choice with a long wrapped label',
      } as Output,
      gate: { visible: true, enabled: true },
    },
    {
      output: { id: 'two', type: 'button', label: 'Second choice' } as Output,
      gate: { visible: true, enabled: false, reason: 'Not yet' },
    },
    {
      output: { id: 'three', type: 'button', label: 'Third choice' } as Output,
      gate: { visible: true, enabled: true },
    },
  ];

  it.each([
    { choiceLayout: undefined, choicePlacement: 'after-content' },
    { choiceLayout: undefined, choicePlacement: 'docked' },
    { choiceLayout: 'list', choicePlacement: 'after-content' },
    { choiceLayout: 'list', choicePlacement: 'docked' },
  ])(
    'preserves native List labels and separate gate reasons with $choiceLayout / $choicePlacement',
    (layout) => {
      const { target } = mountComp({ mode: 'play', buttonOutputs: outputs, ...layout });
      expect(target.querySelector('[data-choice-layout="list"]')?.className).toContain(
        'flex flex-col'
      );
      expect(target.querySelector('[data-choice-number]')).toBeNull();
      const buttons = [...target.querySelectorAll<HTMLButtonElement>('[data-standard-choice]')];
      expect(buttons.map((button) => button.querySelector(':scope > span')?.textContent)).toEqual(
        outputs.map(({ output }) => output.label)
      );
      expect(buttons.map((button) => button.children.length)).toEqual([1, 2, 1]);
      expect(buttons.every((button) => button.firstElementChild?.className === 'text-fg')).toBe(
        true
      );
      expect(buttons.every((button) => button.firstElementChild?.children.length === 0)).toBe(true);
      expect(buttons[1].children[1].textContent).toBe('🔒 Not yet');
      expect(buttons[1].children[1].className).toBe('mt-0.5 block text-xs text-fg-faint');
      expect(buttons[1].disabled).toBe(true);
      expect(buttons.every((button) => !button.classList.contains('min-w-0'))).toBe(true);
    }
  );

  it.each(['after-content', 'docked'])(
    'preserves reading, focus and routing order with Cards %s',
    (choicePlacement) => {
      const advanceVia = vi.fn();
      const { target } = mountComp({
        mode: 'play',
        choiceLayout: 'cards',
        choicePlacement,
        buttonOutputs: outputs,
        advanceVia,
      });
      expect(target.querySelector('[data-choice-layout="cards"]')?.className).toContain('grid');
      const buttons = [...target.querySelectorAll<HTMLButtonElement>('[data-standard-choice]')];
      const markers = [...target.querySelectorAll('[data-choice-number]')];
      expect(markers.map((marker) => marker.textContent?.trim())).toEqual(['1', '2', '3']);
      expect(markers.every((marker) => marker.getAttribute('aria-hidden') === 'true')).toBe(true);
      expect(buttons.map((button) => button.querySelector('.text-fg')?.textContent)).toEqual(
        outputs.map(({ output }) => output.label)
      );
      expect(
        buttons.every(
          (button) => button.tabIndex === 0 && !button.hasAttribute('aria-keyshortcuts')
        )
      ).toBe(true);
      expect(buttons[1].disabled).toBe(true);
      expect(buttons[1].textContent).toContain('Not yet');
      buttons[0].focus();
      expect(document.activeElement).toBe(buttons[0]);
      buttons[2].focus();
      expect(document.activeElement).toBe(buttons[2]);
      expect([...target.querySelectorAll('[data-standard-choice]')]).toEqual(buttons);
      buttons[2].click();
      expect(advanceVia).toHaveBeenCalledExactlyOnceWith(outputs[2].output);
    }
  );
});
