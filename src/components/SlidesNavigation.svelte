<script lang="ts">
  import { slideStepCount } from '@/lib/slides/steps';
  import type { Snippet } from 'svelte';
  import type { Deck } from '@/lib/slides/parseDeck';
  import {
    getDirectionalSlidesTarget,
    getSlidesPositionState,
    type SlidesDirection,
    type SlidesPosition,
  } from '@/lib/slides/presenterAdapter';
  import { slidesKeyboardAction, SLIDES_TOUCH_QUERY } from '@/lib/slides/keyboard';
  import SlidesProgress from './SlidesProgress.svelte';

  let {
    deck,
    position,
    disabled = false,
    pageShortcuts = false,
    docked = false,
    progressOnly = false,
    navElement = $bindable(),
    onSelect,
    leading,
  }: {
    deck: Deck;
    position: SlidesPosition;
    disabled?: boolean;
    pageShortcuts?: boolean;
    docked?: boolean;
    /** Facilitated participants can read progress, but never command the deck. */
    progressOnly?: boolean;
    navElement?: HTMLElement;
    onSelect?: (target: SlidesPosition) => void;
    /** Host movement that shares the rail, such as Player Back. */
    leading?: Snippet;
  } = $props();
  const state = $derived(getSlidesPositionState(deck, position));
  const canSelect = $derived(!progressOnly && !disabled && !!onSelect);
  const vertical = $derived(deck.slides.some((slide) => slide.stack.length > 1));
  const directions: { key: SlidesDirection; glyph: string; label: string }[] = [
    { key: 'left', glyph: '←', label: 'Slide left' },
    { key: 'up', glyph: '↑', label: 'Slide up' },
    { key: 'down', glyph: '↓', label: 'Slide down' },
    { key: 'right', glyph: '→', label: 'Slide right' },
  ];
  function select(target: SlidesPosition | null | undefined) {
    if (canSelect && target) onSelect?.({ ...target });
  }
  let shortcuts = $state<HTMLDetailsElement>();
  function keydown(event: KeyboardEvent, pageShortcut = false) {
    if (!pageShortcut && event.key === 'Escape' && shortcuts?.open) {
      shortcuts.open = false;
      shortcuts.querySelector('summary')?.focus();
      event.preventDefault();
      return;
    }
    if (!canSelect) return;
    const action = slidesKeyboardAction(event, pageShortcut);
    if (!action) return;
    const target =
      action === 'previous'
        ? state?.previous
        : action === 'next'
          ? state?.next
          : getDirectionalSlidesTarget(deck, position, action);
    if (pageShortcut && !target) return;
    event.preventDefault();
    select(target);
  }
  // A local region handles its own key first; the window listener ignores prevented events.
  $effect(() => {
    if (!pageShortcuts || !canSelect) return;
    const listener = (event: KeyboardEvent) => keydown(event, true);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  });
  let touch = $state(false);
  $effect(() => {
    if (!window.matchMedia) return;
    const media = window.matchMedia(SLIDES_TOUCH_QUERY);
    const sync = () => (touch = media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  });
</script>

{#if state && progressOnly}
  {#if state.total > 8}
    <div class="slides-navigation progress-only">
      <SlidesProgress {deck} positionState={state} {touch} />
    </div>
  {/if}
{:else if state}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
  <nav
    bind:this={navElement}
    class:touch-dock={docked}
    class="slides-navigation"
    aria-label="Slide navigation"
    data-slides-navigation
    tabindex={canSelect ? 0 : -1}
    onkeydown={keydown}
    onfocusout={(e) => {
      if (shortcuts?.open && !e.currentTarget.contains(e.relatedTarget as Node | null)) {
        shortcuts.open = false;
      }
    }}
  >
    <div class="linear">
      {#if leading}<div class="leading" data-slides-rail-leading>{@render leading()}</div>{/if}
      <button
        type="button"
        class="min-h-11 min-w-11"
        aria-label="Previous slide"
        title="Previous slide"
        disabled={!canSelect || !state.previous}
        onclick={() => select(state?.previous)}
        ><svg
          width="16"
          height="16"
          viewBox="0 0 16 16"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"><path d="m11 3-6 5 6 5" /></svg
        ><span class="sr-only">Previous slide</span></button
      >
      <SlidesProgress
        {deck}
        positionState={state}
        touch={docked || touch}
        onSelect={canSelect ? select : undefined}
      />
      <button
        type="button"
        class="min-h-11 min-w-11"
        aria-label="Next slide"
        title="Next slide"
        disabled={!canSelect || !state.next}
        onclick={() => select(state?.next)}
        ><svg
          width="16"
          height="16"
          viewBox="0 0 16 16"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"><path d="m5 3 6 5-6 5" /></svg
        ><span class="sr-only">Next slide</span></button
      >
      {#if slideStepCount(state.current) > 0}<span class="text-xs tabular-nums" aria-live="polite"
          >Step {(position.step ?? 0) + 1} of {slideStepCount(state.current) + 1}</span
        >{/if}
      <details bind:this={shortcuts} data-slide-shortcuts>
        <summary aria-label="Keyboard shortcuts" title="Keyboard shortcuts"
          ><svg
            aria-hidden="true"
            width="18"
            height="14"
            viewBox="0 0 20 14"
            fill="none"
            stroke="currentColor"
            stroke-width="1.3"
            ><rect x="1" y="1" width="18" height="12" rx="2" /><path
              d="M4 5h2m2 0h2m2 0h2m1 0h1M5 9h10"
            /></svg
          ></summary
        >
        <div class="help">
          <strong>Keyboard shortcuts</strong>
          <p>
            {pageShortcuts
              ? '→ ↓ Space, Page Down, Enter, N'
              : 'With navigation focused: → ↓ Space, Page Down, Enter, N'}
            to show the next step, then the next slide
          </p>
          <p>
            {pageShortcuts
              ? '← ↑ Shift+Space, Page Up, Backspace, P'
              : 'With navigation focused: ← ↑ Shift+Space, Page Up, Backspace, P'}
            to go back
          </p>
          {#if vertical}<p>
              ← → move across stacks and ↑ ↓ within a stack once a slide's steps are shown
            </p>{/if}
        </div>
      </details>
    </div>
    {#if vertical}
      <div class="directions" role="group" aria-label="Slide directions">
        {#each directions as direction}
          {@const target = getDirectionalSlidesTarget(deck, position, direction.key)}
          <button
            type="button"
            class="min-h-11 min-w-11"
            aria-label={direction.label}
            title={`${direction.key === 'left' || direction.key === 'up' ? 'Previous' : 'Next'} step, then ${
              direction.key === 'left' || direction.key === 'right'
                ? 'the adjacent horizontal stack'
                : 'within this vertical stack'
            }`}
            disabled={!canSelect || !target}
            onclick={() => select(target)}>{direction.glyph}</button
          >
        {/each}
        <span>H{position.horizontal + 1} / V{position.vertical + 1}</span>
      </div>
    {/if}
  </nav>
{/if}

<style>
  .slides-navigation {
    min-width: 0;
    max-width: var(--slides-rail-width, none);
    margin: 0.75rem auto 0;
  }
  .linear {
    display: flex;
    align-items: center;
    gap: 0.25rem;
  }
  /* Back and slide movement read as one group, split by a hairline; only the
     shortcuts help sits apart at the far edge. */
  .leading {
    display: flex;
    align-items: center;
    min-width: 0;
    margin-right: 0.25rem;
    padding-right: 0.5rem;
    border-right: 1px solid rgb(var(--border));
  }
  /* The docked touch rail keeps every control on one row; the hint is optional detail. */
  .touch-dock .leading :global(.hint) {
    display: none;
  }
  button,
  summary {
    display: inline-grid;
    place-items: center;
    min-width: 44px;
    min-height: 44px;
    border: 0;
    border-radius: 0.5rem;
    background: transparent;
    color: inherit;
    cursor: pointer;
  }
  button {
    font-size: 1.15rem;
  }
  summary {
    list-style: none;
  }
  summary::-webkit-details-marker {
    display: none;
  }
  button:disabled {
    opacity: 0.35;
    cursor: default;
  }
  button:hover:not(:disabled),
  summary:hover {
    background: rgb(var(--surface-2));
  }
  :is(button, summary, nav):focus-visible {
    outline: 2px solid rgb(var(--accent));
    outline-offset: 2px;
  }
  details {
    margin-left: auto;
    position: relative;
  }
  .help {
    position: absolute;
    z-index: 5;
    bottom: 100%;
    right: 0;
    width: min(15rem, 75vw);
    padding: 0.75rem;
    border: 1px solid rgb(var(--border));
    border-radius: 0.5rem;
    background: rgb(var(--surface));
    color: rgb(var(--fg));
    font-size: 0.78rem;
  }
  .help p {
    margin-top: 0.35rem;
  }
  .directions {
    display: flex;
    justify-content: center;
    align-items: center;
    gap: 0.375rem;
    margin-top: 0.5rem;
  }
  .directions button {
    padding: 0.5rem;
    font-size: 1.125rem;
  }
  .directions span {
    color: rgb(var(--fg-muted));
    font-size: 0.75rem;
    margin-left: 0.25rem;
  }
  .progress-only {
    display: flex;
    justify-content: center;
  }
  nav.touch-dock {
    margin: 0;
    max-width: none;
    position: fixed;
    inset: auto 0 0;
    z-index: 20;
    padding: 0 max(12px, env(safe-area-inset-right)) env(safe-area-inset-bottom, 0px)
      max(12px, env(safe-area-inset-left));
    border-top: 1px solid rgb(var(--border));
    background: rgb(var(--surface));
    color: rgb(var(--fg));
  }
  .touch-dock .linear,
  .touch-dock .directions {
    flex-wrap: wrap;
    gap: 4px;
  }
  .touch-dock .directions {
    margin: 0;
  }
  .touch-dock .directions button {
    line-height: 1;
    padding: 0 0.125rem;
  }
  .touch-dock .directions span {
    white-space: nowrap;
  }
  .touch-dock details {
    position: static;
  }
  .touch-dock .help {
    right: max(12px, env(safe-area-inset-right));
    max-height: calc(100dvh - var(--touch-slide-dock, 88px));
    overflow-y: auto;
  }
  /* In short landscape, preserve reading space without dropping a direction or
     shrinking its 44px target. Groups wrap intact when the text needs more room. */
  @media (orientation: landscape) and (max-height: 38rem) {
    .touch-dock:has(.directions) {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
    }
  }
</style>
