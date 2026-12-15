<script lang="ts">
  import { tick } from 'svelte';
  import type { Deck } from '@/lib/slides/parseDeck';
  import type { SlidesPosition, SlidesPositionState } from '@/lib/slides/presenterAdapter';
  import { extractAuthoredSlideTitle } from '@/lib/slides/presenterCollection';

  let {
    deck,
    positionState,
    touch,
    onSelect,
  }: {
    deck: Deck;
    positionState: SlidesPositionState;
    touch: boolean;
    onSelect?: (target: SlidesPosition) => void;
  } = $props();

  const showGrid = $derived(positionState.total > 8);
  const compact = $derived(positionState.total >= 50);
  const interactiveGrid = $derived(showGrid && !touch && !!onSelect);
  const progressLabel = $derived(`Slide ${positionState.ordinal} of ${positionState.total}`);
  const barLength = $derived(Math.min(positionState.total, 5));
  const activeSegment = $derived(
    Math.round(
      ((positionState.ordinal - 1) * (barLength - 1)) / Math.max(1, positionState.total - 1)
    )
  );

  const columns = $derived.by(() => {
    let ordinal = 0;
    return deck.slides.map((slide, horizontal) =>
      slide.stack.map((surface, vertical) => ({
        ordinal: ++ordinal,
        horizontal,
        vertical,
        title: extractAuthoredSlideTitle(surface.content),
      }))
    );
  });
  type Cell = (typeof columns)[number][number];
  const describe = (cell: Cell) => `Slide ${cell.ordinal} of ${positionState.total}: ${cell.title}`;
  const status = (cell: Cell) =>
    cell.ordinal === positionState.ordinal
      ? 'current'
      : cell.ordinal < positionState.ordinal
        ? 'seen'
        : 'ahead';

  let grid = $state<HTMLDivElement>();
  let focused = $state<Cell>();
  let hovered = $state<Cell>();
  let dismissed = $state(false);
  const tip = $derived(dismissed ? undefined : (hovered ?? focused));
  let picker = $state<HTMLDialogElement>();
  let trigger = $state<HTMLButtonElement>();
  let pickerOpen = $state(false);
  const pickerId = $props.id();
  const hasPicker = $derived(touch && positionState.total > 1 && (!!onSelect || showGrid));
  $effect(() => {
    if (!hasPicker) pickerOpen = false;
  });

  function focusCell(event: KeyboardEvent, cell: Cell) {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    )
      return;
    let target: Cell | undefined;
    const { horizontal, vertical } = cell;
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowRight': {
        const column = columns[horizontal + (event.key === 'ArrowLeft' ? -1 : 1)];
        target = column?.[Math.min(vertical, column.length - 1)];
        break;
      }
      case 'ArrowUp':
      case 'ArrowDown':
        target = columns[horizontal]?.[vertical + (event.key === 'ArrowUp' ? -1 : 1)];
        break;
      case 'Home':
        target = columns[0]?.[0];
        break;
      case 'End':
        target = columns.at(-1)?.at(-1);
        break;
      default:
        return;
    }
    // These keys explore the grid, not the deck. Enter and Space activate the button.
    event.preventDefault();
    if (target) grid?.querySelector<HTMLElement>(`[data-slide-cell="${target.ordinal}"]`)?.focus();
  }

  function select(cell: Cell) {
    onSelect?.({ horizontal: cell.horizontal, vertical: cell.vertical });
  }

  async function openPicker() {
    if (!picker || pickerOpen) return;
    const dialog = picker;
    pickerOpen = true;
    await tick();
    if (picker !== dialog || !dialog.isConnected) {
      pickerOpen = false;
      return;
    }
    dialog.showModal();
    dialog.querySelector<HTMLElement>('button[aria-current="step"]')?.focus();
  }

  function pickerClosed() {
    pickerOpen = false;
    trigger?.focus({ preventScroll: true });
  }
</script>

<svelte:window
  onkeydown={(event) => {
    if (event.key === 'Escape' && tip) dismissed = true;
  }}
/>

{#snippet count()}
  <span class="count" aria-hidden="true"
    >{String(positionState.ordinal).padStart(2, '0')}
    <span>/ {String(positionState.total).padStart(2, '0')}</span></span
  >
{/snippet}

<div class="progress" data-slides-progress>
  <p class="sr-only" aria-live="polite" aria-atomic="true">{progressLabel}</p>
  {#if hasPicker}
    <button
      type="button"
      bind:this={trigger}
      class="picker-trigger"
      data-slide-picker-trigger
      aria-label={`${progressLabel}. ${onSelect ? 'Choose a slide' : 'View slide progress'}`}
      aria-haspopup="dialog"
      aria-controls={pickerId}
      aria-expanded={pickerOpen}
      onclick={openPicker}>{@render count()}</button
    >
  {:else}
    {@render count()}
  {/if}

  {#if showGrid}
    {#if !touch || !compact}
      <div
        bind:this={grid}
        class="progress-grid"
        class:compact
        class:touch
        role={interactiveGrid ? 'group' : undefined}
        aria-label={interactiveGrid ? 'Slide progress' : undefined}
        aria-hidden={interactiveGrid ? undefined : 'true'}
        data-slide-progress-grid
        onmouseleave={() => (hovered = undefined)}
        onfocusout={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null))
            focused = undefined;
        }}
      >
        {#each columns as column, horizontal (horizontal)}
          <span class="column" data-slide-column>
            {#each column as cell (cell.ordinal)}
              {@const cellStatus = status(cell)}
              {#if interactiveGrid}
                <button
                  type="button"
                  class="square"
                  data-slide-cell={cell.ordinal}
                  data-slide-state={cellStatus}
                  aria-label={`${describe(cell)} (${cellStatus})`}
                  aria-current={cellStatus === 'current' ? 'step' : undefined}
                  tabindex={cell.ordinal === (focused?.ordinal ?? positionState.ordinal) ? 0 : -1}
                  onclick={() => select(cell)}
                  onkeydown={(event) => focusCell(event, cell)}
                  onfocus={() => {
                    focused = cell;
                    hovered = undefined;
                    dismissed = false;
                  }}
                  onmouseenter={() => {
                    hovered = cell;
                    dismissed = false;
                  }}
                ></button>
              {:else}
                <!-- svelte-ignore a11y_no_static_element_interactions (Hover-only detail for a decorative cell.) -->
                <span
                  class="square"
                  data-slide-cell={cell.ordinal}
                  data-slide-state={cellStatus}
                  onmouseenter={() => {
                    if (touch) return;
                    hovered = cell;
                    dismissed = false;
                  }}
                ></span>
              {/if}
            {/each}
          </span>
        {/each}
        {#if tip && !touch}
          <span class="tip" aria-hidden="true" data-slide-tooltip>{describe(tip)}</span>
        {/if}
      </div>
    {/if}
  {:else}
    <span class="rail" data-slide-progress-bar aria-hidden="true">
      {#each Array(barLength) as _, index (index)}
        <i class:active={index === activeSegment}></i>
      {/each}
    </span>
  {/if}
</div>

{#if hasPicker}
  <dialog
    bind:this={picker}
    id={pickerId}
    class="slide-picker"
    aria-labelledby={`${pickerId}-label`}
    onclose={pickerClosed}
  >
    {#if pickerOpen}
      <div class="picker-header">
        <div>
          <h2 id={`${pickerId}-label`}>{onSelect ? 'Choose a slide' : 'Slide progress'}</h2>
          <p>{progressLabel}</p>
        </div>
        <button type="button" class="picker-close" onclick={() => picker?.close()}>Close</button>
      </div>
      <div class="picker-cells">
        {#each columns as column, horizontal (horizontal)}
          <div class="column">
            {#each column as cell (cell.ordinal)}
              {@const cellStatus = status(cell)}
              {#if onSelect}
                <button
                  type="button"
                  class="picker-cell"
                  data-slide-picker-cell
                  data-slide-state={cellStatus}
                  aria-label={`${describe(cell)} (${cellStatus})`}
                  aria-current={cellStatus === 'current' ? 'step' : undefined}
                  title={describe(cell)}
                  onclick={() => {
                    select(cell);
                    picker?.close();
                  }}>{cell.ordinal}</button
                >
              {:else}
                <div
                  class="picker-cell"
                  data-slide-state={cellStatus}
                  aria-current={cellStatus === 'current' ? 'step' : undefined}
                >
                  <span class="sr-only">{describe(cell)} ({cellStatus})</span><span
                    aria-hidden="true">{cell.ordinal}</span
                  >
                </div>
              {/if}
            {/each}
          </div>
        {/each}
      </div>
    {/if}
  </dialog>
{/if}

<style>
  .progress,
  .rail {
    display: flex;
    align-items: center;
    gap: 0.25rem;
  }
  .progress {
    min-width: 0;
  }
  .count {
    font-size: 0.8rem;
    font-weight: 650;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .count span {
    color: rgb(var(--fg-muted));
    font-weight: 450;
  }
  .rail {
    margin-inline: 0.25rem;
    gap: 3px;
  }
  .rail i {
    width: 8px;
    height: 3px;
    border-radius: 2px;
    background: rgb(var(--fg-muted) / 0.45);
  }
  .rail i.active {
    width: 16px;
    background: currentColor;
  }
  .progress-grid,
  .picker-cells {
    --ahead: rgb(var(--fg-muted) / 0.2);
    --seen: rgb(var(--fg-muted) / 0.65);
    --current: rgb(var(--accent));
    display: flex;
    align-items: flex-start;
    flex-wrap: wrap;
  }
  .progress-grid {
    --mark: 7px;
    --gap: 2px;
    position: relative;
    gap: 4px 0;
    padding: 3px 1px;
    max-width: 180px;
  }
  .progress-grid.compact {
    --mark: 4px;
    --gap: 1px;
    max-width: 108px;
  }
  .progress-grid.touch {
    --mark: 6px;
    --gap: 1px;
  }
  .column {
    display: flex;
    flex-direction: column;
  }
  .square {
    position: relative;
    display: block;
    box-sizing: content-box;
    border: 0;
    width: var(--mark);
    height: var(--mark);
    background: none;
    padding: calc(var(--gap) / 2);
  }
  .square::before {
    content: '';
    display: block;
    width: 100%;
    height: 100%;
    border-radius: 1.5px;
  }
  .compact .square::before {
    border-radius: 1px;
  }
  .square[data-slide-state='ahead']::before,
  .picker-cell[data-slide-state='ahead'] {
    background: var(--ahead);
  }
  .square[data-slide-state='seen']::before {
    background: var(--seen);
  }
  .square[data-slide-state='current'] {
    z-index: 1;
  }
  .square[data-slide-state='current']::before {
    background: var(--current);
    box-shadow:
      0 0 0 1px rgb(var(--surface)),
      0 0 0 2px var(--current);
  }
  button.square {
    cursor: pointer;
  }
  button.square:focus-visible {
    outline: 1px dashed currentColor;
    outline-offset: 2px;
    z-index: 2;
  }
  .tip {
    position: absolute;
    z-index: 6;
    bottom: calc(100% + 3px);
    left: 50%;
    translate: -50%;
    width: max-content;
    max-width: min(16rem, 48vw);
    padding: 4px 7px;
    border-radius: 5px;
    background: rgb(var(--fg));
    color: rgb(var(--surface));
    font-size: 0.75rem;
    overflow-wrap: anywhere;
  }
  .tip::after {
    position: absolute;
    inset: 100% 0 auto;
    height: 3px;
    content: '';
  }
  .picker-trigger,
  .picker-close,
  .picker-cell {
    box-sizing: border-box;
    min-width: 44px;
    min-height: 44px;
    border: 0;
    border-radius: 0.5rem;
    background: transparent;
    color: inherit;
  }
  button.picker-trigger,
  button.picker-close,
  button.picker-cell {
    cursor: pointer;
  }
  .picker-trigger {
    padding: 0 4px;
    white-space: nowrap;
  }
  .picker-trigger:hover,
  .picker-close:hover {
    background: rgb(var(--surface-2));
  }
  :is(.picker-trigger, .picker-close, .picker-cell):focus-visible {
    outline: 2px solid currentColor;
    outline-offset: 2px;
  }
  .slide-picker {
    position: fixed;
    inset: auto 0 0;
    width: min(100%, 36rem);
    max-width: 100%;
    max-height: 75dvh;
    margin: 0 auto;
    padding: 12px 16px max(16px, env(safe-area-inset-bottom));
    border: 1px solid rgb(var(--border));
    border-radius: 1rem 1rem 0 0;
    background: rgb(var(--surface));
    color: rgb(var(--fg));
    overscroll-behavior: contain;
  }
  .slide-picker::backdrop {
    background: rgb(0 0 0 / 0.35);
  }
  .picker-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 0.5rem;
    margin-bottom: 0.75rem;
  }
  .picker-header h2 {
    font-weight: 650;
  }
  .picker-header p {
    font-size: 0.8rem;
    color: rgb(var(--fg-muted));
  }
  .picker-cells,
  .picker-cells .column {
    gap: 4px;
  }
  .picker-cell {
    display: grid;
    place-items: center;
    border-radius: 0.375rem;
    font-variant-numeric: tabular-nums;
  }
  .picker-cell[data-slide-state='seen'] {
    background: rgb(var(--fg-muted) / 0.35);
  }
  .picker-cell[data-slide-state='current'] {
    box-shadow: inset 0 0 0 2px var(--current);
    font-weight: 700;
  }
  @media (forced-colors: active) {
    .rail i,
    .square::before,
    .picker-cell {
      border: 1px solid GrayText;
    }
    .square[data-slide-state='seen']::before,
    .picker-cell[data-slide-state='seen'] {
      border-color: CanvasText;
    }
    .rail i.active,
    .square[data-slide-state='current']::before,
    .picker-cell[data-slide-state='current'] {
      border: 2px solid Highlight;
    }
  }
</style>
