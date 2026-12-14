import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';
import { activeConfirm, confirmAction } from '@/stores/confirmStore';
import { confirmAction as sharedConfirmAction } from '@/lib/confirmation';
import ConfirmDialog from './ConfirmDialog.svelte';

let cleanup: (() => void) | null = null;

function renderDialog() {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(ConfirmDialog as never, { target });
  cleanup = () => {
    unmount(component);
    target.remove();
    activeConfirm.set(null);
  };
  return target;
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
  document.body.replaceChildren();
});

describe('ConfirmDialog focus', () => {
  it('moves focus into the dialog, traps Tab, and restores the invoking control on cancel', async () => {
    const trigger = document.createElement('button');
    trigger.textContent = 'Delete region';
    document.body.appendChild(trigger);
    trigger.focus();
    const target = renderDialog();

    const result = confirmAction({
      title: 'Delete connected region?',
      message: 'The connected Path is removed too.',
      danger: true,
    });
    flushSync();
    await tick();

    const dialog = target.querySelector<HTMLElement>('[role="dialog"]')!;
    const buttons = [...dialog.querySelectorAll<HTMLButtonElement>('button')];
    expect(dialog.tabIndex).toBe(-1);
    expect(document.activeElement).toBe(buttons[0]);

    buttons[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(document.activeElement).toBe(buttons[1]);
    buttons[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(document.activeElement).toBe(buttons[0]);

    buttons[0].click();
    flushSync();
    await tick();
    expect(await result).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });
});

describe('explicit export consent', () => {
  it('keeps Cancel focused; generic Enter cannot approve; focused rescue permits native activation', async () => {
    const target = renderDialog();
    const result = sharedConfirmAction({
      title: 'Unavailable media',
      explicitActivation: true,
      confirmLabel: 'Export without these files',
      details: ['Scene “Start” — video.src — Unavailable on this device'],
    });
    flushSync();
    await tick();
    const buttons = [...target.querySelectorAll<HTMLButtonElement>('button')];
    expect(document.activeElement).toBe(buttons[0]);
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    window.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    expect(target.textContent).toContain('Unavailable on this device');
    buttons[1].focus();
    const focused = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    buttons[1].dispatchEvent(focused);
    expect(focused.defaultPrevented).toBe(false);
    // jsdom does not synthesize native keyboard clicks; the browser gate does.
    buttons[1].click();
    expect(await result).toBe(true);
  });
  it('does not replace a competing confirmation or leak Escape into its parent dialog', async () => {
    const target = renderDialog();
    const first = confirmAction({ title: 'First', explicitActivation: true });
    expect(await confirmAction({ title: 'Competing' })).toBe(false);
    flushSync();
    await tick();
    expect(target.textContent).toContain('First');
    const parentEscape = vi.fn();
    window.addEventListener('keydown', parentEscape);
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    );
    expect(await first).toBe(false);
    expect(parentEscape).not.toHaveBeenCalled();
    window.removeEventListener('keydown', parentEscape);
  });
});

describe('ConfirmDialog keeps / hides / removes', () => {
  it('renders Hides with its neutral icon and restore note, and Removes with the x icon', async () => {
    const target = renderDialog();
    void confirmAction({
      title: 'Switch?',
      diff: {
        keeps: ['Your paths.'],
        hides: ['Quiz grading presentation.'],
        removes: ['The old draft.'],
      },
    });
    flushSync();
    await tick();
    const dialog = target.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Keeps:');
    const hides = dialog.querySelector<HTMLElement>('[data-confirm-section="hides"]')!;
    expect(hides.textContent).toContain('Hides:');
    expect(hides.textContent).toContain('restored if you switch back');
    expect(hides.querySelector('[data-confirm-icon="hides"]')?.getAttribute('class')).toContain(
      'text-fg-muted'
    );
    const removes = dialog.querySelector<HTMLElement>('[data-confirm-section="removes"]')!;
    expect(removes.textContent).toContain('Removes:');
    expect(removes.textContent).not.toContain('restored if you switch back');
    expect(removes.querySelector('[data-confirm-icon="removes"]')?.getAttribute('class')).toContain(
      'text-failure'
    );
  });

  it('omits empty Hides and Removes sections', async () => {
    const target = renderDialog();
    void confirmAction({
      title: 'Switch?',
      diff: { keeps: ['Everything.'], hides: [], removes: [] },
    });
    flushSync();
    await tick();
    const dialog = target.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Keeps:');
    expect(dialog.querySelector('[data-confirm-section="hides"]')).toBeNull();
    expect(dialog.querySelector('[data-confirm-section="removes"]')).toBeNull();
    expect(dialog.textContent).not.toContain('Hides:');
    expect(dialog.textContent).not.toContain('Removes:');
  });
});
