<script module lang="ts">
  export interface AudienceDisplayControlsProps {
    kind?: 'slides' | 'decision';
    fit?: 'slide' | 'width' | 'manual';
    percentage?: number;
    disabled?: boolean;
    onchange: (fit: 'slide' | 'width' | 'manual', percentage: number) => void;
  }
</script>

<script lang="ts">
  let {
    kind = 'slides',
    fit = 'slide',
    percentage = 100,
    disabled = false,
    onchange,
  }: AudienceDisplayControlsProps = $props();

  let open = $state(false);
  let trigger = $state<HTMLButtonElement | null>(null);
  let root = $state<HTMLElement | null>(null);

  function close(event: KeyboardEvent) {
    if (
      open &&
      !event.defaultPrevented &&
      event.key === 'Escape' &&
      event.target instanceof Node &&
      root?.contains(event.target)
    ) {
      event.preventDefault();
      event.stopPropagation();
      open = false;
      trigger?.focus();
    }
  }
</script>

<svelte:window onkeydown={close} />

<div bind:this={root} class="display-control" role="group" aria-label="Participant display">
  <button bind:this={trigger} type="button" aria-expanded={open} onclick={() => (open = !open)}
    >Display</button
  >
  {#if open}
    <div class="display-options">
      <p>Only your display changes. The facilitator's view and navigation stay unchanged.</p>
      <div
        class="display-actions"
        role="group"
        aria-label={kind === 'slides' ? 'Fit and zoom' : 'Reading text size'}
      >
        {#if kind === 'slides'}
          <button
            type="button"
            {disabled}
            aria-pressed={fit === 'slide'}
            onclick={() => onchange('slide', 100)}>Fit slide</button
          >
          <button
            type="button"
            {disabled}
            aria-pressed={fit === 'width'}
            onclick={() => onchange('width', 100)}>Fit width</button
          >
        {/if}
        <button
          type="button"
          disabled={disabled || percentage <= (kind === 'slides' ? 25 : 100)}
          aria-label={kind === 'slides' ? 'Zoom out' : 'Reduce text size'}
          onclick={() =>
            onchange('manual', Math.max(kind === 'slides' ? 25 : 100, Math.round(percentage) - 10))}
          >−</button
        >
        <output aria-label={kind === 'slides' ? 'Display zoom' : 'Reading text size'}
          >{Math.round(percentage)}%</output
        >
        <button
          type="button"
          disabled={disabled || percentage >= (kind === 'slides' ? 400 : 200)}
          aria-label={kind === 'slides' ? 'Zoom in' : 'Enlarge text'}
          onclick={() =>
            onchange(
              'manual',
              Math.min(
                kind === 'slides' ? 400 : 200,
                Math.max(kind === 'slides' ? 25 : 100, Math.round(percentage) + 10)
              )
            )}>+</button
        >
        <button type="button" {disabled} onclick={() => onchange('slide', 100)}>Reset</button>
      </div>
      <p>
        Use the view's scroll area when zoomed in. Browser zoom and pinch zoom remain available.
      </p>
    </div>
  {/if}
</div>

<style>
  .display-control {
    min-width: 0;
  }
  button {
    min-width: 44px;
    min-height: 44px;
    padding: 0.5rem 0.75rem;
    border: 1px solid rgb(var(--border));
    border-radius: 0.5rem;
    background: rgb(var(--surface));
    color: inherit;
    cursor: pointer;
  }
  button[aria-pressed='true'] {
    border-color: rgb(var(--accent));
    background: rgb(var(--surface-2));
  }
  button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  button:focus-visible {
    outline: 2px solid rgb(var(--accent));
    outline-offset: 2px;
  }
  .display-options {
    margin-top: 0.5rem;
    max-width: 38rem;
    padding: 0.75rem;
    border: 1px solid rgb(var(--border));
    border-radius: 0.5rem;
  }
  .display-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    align-items: center;
  }
  p {
    margin: 0.25rem 0 0.75rem;
    font-size: 0.875rem;
    line-height: 1.5;
  }
  p:last-child {
    margin: 0.75rem 0 0;
  }
  output {
    min-width: 4ch;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }
</style>
