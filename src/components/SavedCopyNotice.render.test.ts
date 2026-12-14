import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import SavedCopyNotice from './SavedCopyNotice.svelte';

function renderNotice() {
  const target = document.createElement('header');
  const outside = document.createElement('button');
  target.append(outside);
  document.body.appendChild(target);
  outside.focus();
  const ondismiss = vi.fn();
  const component = mount(SavedCopyNotice as never, { target, props: { ondismiss } });
  flushSync();
  const dispose = () => {
    unmount(component);
    target.remove();
  };
  cleanup = dispose;
  return {
    notice: target.querySelector('section')!,
    library: target.querySelector('a')!,
    dismiss: target.querySelector<HTMLButtonElement>('section button')!,
    outside,
    ondismiss,
    dispose,
  };
}

let cleanup: (() => void) | undefined;
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  vi.useRealTimers();
});

describe('saved copy confirmation', () => {
  it('does not take focus and expires after six seconds', () => {
    const { outside, ondismiss } = renderNotice();
    expect(document.activeElement).toBe(outside);
    vi.advanceTimersByTime(5999);
    expect(ondismiss).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(ondismiss).toHaveBeenCalledTimes(1);
  });

  it('waits for both hover and focus to leave before resuming its remaining time', () => {
    const { notice, library, dismiss, outside, ondismiss } = renderNotice();
    vi.advanceTimersByTime(4000);
    notice.dispatchEvent(new MouseEvent('mouseenter'));
    vi.advanceTimersByTime(10000);
    library.focus();
    notice.dispatchEvent(new MouseEvent('mouseleave'));
    dismiss.focus();
    vi.advanceTimersByTime(10000);
    outside.focus();
    vi.advanceTimersByTime(1999);
    expect(ondismiss).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(ondismiss).toHaveBeenCalledTimes(1);
  });

  it('restores keyboard focus to the control used before entering the notice', () => {
    const { library, dismiss, outside, ondismiss } = renderNotice();
    library.focus();
    dismiss.focus();
    dismiss.click();
    expect(document.activeElement).toBe(outside);
    expect(ondismiss).toHaveBeenCalledTimes(1);
  });

  it('cancels the pending dismissal when the player is removed', () => {
    const { dispose, ondismiss } = renderNotice();
    dispose();
    cleanup = undefined;
    vi.advanceTimersByTime(6000);
    expect(ondismiss).not.toHaveBeenCalled();
  });
});
