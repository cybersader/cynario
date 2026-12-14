<script lang="ts">
  import { onMount } from 'svelte';

  let { ondismiss }: { ondismiss: () => void } = $props();
  let notice: HTMLElement;
  let previousFocus: HTMLElement | null = null;
  let hovered = false;
  let focused = false;
  let remaining = 6000;
  let started = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function stopTimer() {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    remaining = Math.max(0, remaining - (performance.now() - started));
  }

  function updateTimer() {
    if (hovered || focused) return stopTimer();
    if (timer !== undefined) return;
    started = performance.now();
    timer = setTimeout(ondismiss, remaining);
  }

  function handleFocus(event: FocusEvent) {
    const from = event.relatedTarget;
    if (!focused) {
      previousFocus = from instanceof HTMLElement && from !== document.body ? from : null;
    }
    focused = true;
    updateTimer();
  }

  function handleBlur(event: FocusEvent) {
    if (event.relatedTarget instanceof Node && notice.contains(event.relatedTarget)) return;
    focused = false;
    updateTimer();
  }

  function dismiss() {
    stopTimer();
    if (notice.contains(document.activeElement)) {
      // A pointer user may enter directly from the page body. In that case the
      // player header's exit is the nearest persistent navigation target.
      const target = previousFocus?.isConnected
        ? previousFocus
        : notice.closest('header')?.querySelector<HTMLElement>('a[href]');
      target?.focus({ preventScroll: true });
    }
    ondismiss();
  }

  onMount(() => {
    updateTimer();
    return stopTimer;
  });
</script>

<section
  bind:this={notice}
  data-marketplace-add-complete
  aria-label="Save confirmation"
  class="saved-copy-notice absolute right-2 top-full mt-2 flex w-max max-w-[calc(100%-1rem)] items-center gap-2 rounded-lg border border-border bg-surface py-1 pl-3 pr-1 text-sm text-fg shadow-lg sm:right-5"
  onmouseenter={() => {
    hovered = true;
    updateTimer();
  }}
  onmouseleave={() => {
    hovered = false;
    updateTimer();
  }}
  onfocusin={handleFocus}
  onfocusout={handleBlur}
>
  <span role="status" class="font-medium">Saved to My scenarios</span>
  <a
    href="/scenarios"
    class="inline-flex min-h-11 items-center font-medium underline underline-offset-2 hover:text-accent"
    >Open library</a
  >
  <button
    type="button"
    aria-label="Dismiss save confirmation"
    onclick={dismiss}
    class="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-surface-2 hover:text-fg"
  >
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.75"
      class="size-4"
    >
      <path stroke-linecap="round" d="m6 6 12 12M18 6 6 18" />
    </svg>
  </button>
</section>

<style>
  /* On touch screens and narrow windows the notice is a row under the title bar, so it
     pushes the scenario down instead of covering the slide or intercepting a tap. */
  @media (max-width: 639px), (pointer: coarse) {
    .saved-copy-notice {
      position: static;
      width: auto;
      max-width: none;
      margin: 0 0.5rem 0.5rem;
      box-shadow: none;
    }
    .saved-copy-notice > button {
      margin-left: auto;
    }
  }
</style>
