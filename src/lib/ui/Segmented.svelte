<script lang="ts">
  // Segmented control primitive. A pill well of equal-width buttons; exactly one
  // active. Token-only. Equal width via auto-cols-fr works for 2 or 3 options.
  //
  // `layout` is an OPTIONAL, backward-compatible escape hatch:
  //   • 'row' (default) — the original single-row `grid-flow-col auto-cols-fr`
  //     well. Existing consumers retain the original class tokens.
  //   • 'fit'           — intrinsic columns: as many `minItemRem`-wide cells as
  //     fit, wrapping to further rows instead of squeezing every option into one
  //     row. For a well whose labels are longer than its share of the container
  //     (a 4-option Width group in a 22rem popover: 74.5px cells for an 80px
  //     "Comfortable"), and for enlarged browser text, where a fixed row clips.
  // Option order, `role=group`, and the `aria-pressed` button semantics are the
  // same in both layouts — this is a wrapping rule, not a control-type change.
  type Opt = { value: string; label: string };

  let {
    value,
    options,
    onchange,
    disabled = false,
    class: klass = '',
    layout = 'row',
    minItemRem = 8,
  }: {
    value: string;
    options: Opt[];
    onchange: (_v: string) => void;
    disabled?: boolean;
    class?: string;
    /** Column strategy. 'row' keeps the original one-row well. */
    layout?: 'row' | 'fit';
    /** 'fit' only: minimum readable cell width, in rem (numeric — no CSS text). */
    minItemRem?: number;
  } = $props();

  const fit = $derived(layout === 'fit');
  // The default row layout retains its original class tokens.
  const wellClass = $derived(
    fit
      ? `grid min-w-0 gap-1 rounded-lg bg-inset p-1 ${klass}`
      : `grid grid-flow-col auto-cols-fr gap-1 overflow-x-auto rounded-lg bg-inset p-1 ${klass}`
  );
  // `min(...,100%)` keeps a cell from exceeding a container narrower than the
  // requested minimum, so a very narrow well degrades to one full-width column
  // rather than overflowing. Numeric interpolation only.
  const fitStyle = $derived(
    fit
      ? `grid-template-columns: repeat(auto-fit, minmax(min(${minItemRem}rem, 100%), 1fr));`
      : undefined
  );
  const optionClass = $derived(
    fit
      ? 'min-h-11 min-w-11 rounded-md px-2 py-1.5 text-xs font-medium transition-colors break-words focus:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50'
      : 'min-h-11 min-w-11 rounded-md px-2 py-1.5 text-xs font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50'
  );
</script>

<div class={wellClass} style={fitStyle} role="group">
  {#each options as o}
    <button
      type="button"
      aria-pressed={value === o.value}
      {disabled}
      onclick={() => !disabled && onchange(o.value)}
      class="{optionClass} {value === o.value
        ? 'bg-surface text-fg shadow-sm ring-1 ring-border'
        : 'text-fg-muted hover:text-fg'}">{o.label}</button
    >
  {/each}
</div>
