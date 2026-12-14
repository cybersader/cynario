<script lang="ts" generics="T extends string">
  import { tick, type Snippet } from 'svelte';
  import ViewOptionIcon, { type ViewIcon } from './ViewOptionIcon.svelte';

  let {
    label,
    value,
    baseline,
    options,
    onchange,
    swatches = false,
    optionContent,
    note,
    reset: customReset,
    icons,
  }: {
    /** One icon per option, drawn above its label. */
    icons?: Partial<Record<T, ViewIcon>>;
    /** Quiet marker beside the label, such as an override set at a lower level. */
    note?: string;
    /** Replaces the baseline Reset with a level-specific one; null hides it. */
    reset?: { label: string; onreset: () => void } | null;
    label: string;
    value: T;
    baseline: T;
    options: readonly { value: T; label: string; help?: string }[];
    swatches?: boolean;
    optionContent?: Snippet<[T, string, boolean]>;
    onchange: (value: T) => void;
  } = $props();

  let buttons: HTMLDivElement;
  const resetLabel = $derived(
    `Reset ${label} to ${options.find((option) => option.value === baseline)?.label}`
  );

  const description = $derived(options.find((o) => o.value === value)?.help);
  const descriptionId = $props.id();

  function moveRadio(event: KeyboardEvent, index: number) {
    if (!swatches || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const direction = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
    if (!direction) return;
    event.preventDefault();
    event.stopPropagation();
    const next = (index + direction + options.length) % options.length;
    buttons.querySelectorAll<HTMLButtonElement>('button')[next].focus();
    onchange(options[next].value);
  }

  async function reset() {
    // Keep focus inside the nonmodal View panel while the reset button disappears.
    buttons?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
    if (customReset) customReset.onreset();
    else onchange(baseline);
    await tick();
    // A scoped reset inherits from the cascade, which need not equal the baseline.
    buttons
      ?.querySelector<HTMLButtonElement>('[aria-pressed="true"], [aria-checked="true"]')
      ?.focus({ preventScroll: true });
  }
</script>

<div class="relative">
  <fieldset
    aria-describedby={description ? descriptionId : undefined}
    class="m-0 min-w-0 border-0 p-0"
  >
    <legend
      class="mb-0.5 flex min-h-6 items-center gap-1.5 text-xs font-semibold text-fg-muted {customReset
        ? 'pr-28'
        : 'pr-14'}"
      >{label}{#if note}<span data-view-override class="inline-flex items-center gap-1 font-normal"
          ><svg aria-hidden="true" width="8" height="8" viewBox="0 0 8 8"
            ><circle cx="4" cy="4" r="3" fill="currentColor" class="text-accent" /></svg
          >{note}</span
        >{/if}</legend
    >
    <div
      bind:this={buttons}
      role={swatches ? 'radiogroup' : undefined}
      aria-label={swatches ? label : undefined}
      class={swatches
        ? 'grid grid-cols-3 gap-x-1.5 gap-y-2'
        : 'segments grid gap-0.5 rounded-md border border-border bg-canvas p-0.5'}
      style:--count={options.length}
    >
      {#each options as option, index (option.value)}
        <button
          type="button"
          role={swatches ? 'radio' : undefined}
          tabindex={swatches ? (option.value === value ? 0 : -1) : undefined}
          aria-checked={swatches ? option.value === value : undefined}
          aria-pressed={swatches ? undefined : option.value === value}
          onkeydown={(e) => moveRadio(e, index)}
          onclick={() => onchange(option.value)}
          class="min-w-0 rounded text-xs text-fg-muted hover:bg-surface-2 hover:text-fg aria-checked:font-semibold aria-checked:text-fg aria-pressed:font-semibold aria-pressed:text-fg focus-visible:outline-2 focus-visible:outline-accent {swatches
            ? 'grid min-h-11 grid-cols-1 gap-1 p-[3px] text-left'
            : 'px-1 py-1 aria-pressed:bg-surface-2'}"
        >
          {#if optionContent}
            {@render optionContent(option.value, option.label, option.value === value)}
          {:else if icons?.[option.value]}
            <span class="flex flex-col items-center gap-0.5 leading-tight">
              <ViewOptionIcon name={icons[option.value]!} />
              {option.label}
            </span>
          {:else}
            {option.label}
          {/if}
        </button>
      {/each}
    </div>
    {#if description}
      <p id={descriptionId} class="mt-1 text-xs leading-snug text-fg-muted">{description}</p>
    {/if}
  </fieldset>
  {#if customReset}
    <button
      type="button"
      data-view-reset
      aria-label={customReset.label}
      title={customReset.label}
      onclick={reset}
      class="reset absolute right-0 top-0 flex min-h-6 items-center rounded px-1 text-xs text-fg-muted underline-offset-2 hover:text-fg hover:underline focus-visible:outline-2 focus-visible:outline-accent"
      >Reset to default</button
    >
  {:else if customReset === undefined && value !== baseline}
    <button
      type="button"
      aria-label={resetLabel}
      title={resetLabel}
      onclick={reset}
      class="reset absolute right-0 top-0 flex min-h-6 items-center rounded px-1 text-xs text-fg-muted hover:text-fg hover:underline focus-visible:outline-2 focus-visible:outline-accent"
      >Reset</button
    >
  {/if}
</div>

<style>
  .segments {
    grid-template-columns: repeat(var(--count), minmax(0, 1fr));
  }
  .segments button {
    min-height: 1.75rem;
    overflow-wrap: anywhere;
  }
  @media (pointer: coarse) {
    .segments button,
    .reset,
    legend {
      min-height: 44px;
    }
    .reset {
      min-width: 44px;
    }
  }
</style>
