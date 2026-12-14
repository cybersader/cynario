<script lang="ts">
  // Toggle switch primitive. Native checkbox kept for a11y/focus/label
  // association but visually hidden; a pill track + sliding thumb render the
  // state. Token-only — accent track when on, surface-2 (with border ring) when
  // off so it reads in both light and dark.
  import type { HTMLInputAttributes } from 'svelte/elements';

  let {
    checked = $bindable(false),
    class: klass = '',
    ...rest
  }: { checked?: boolean; class?: string } & HTMLInputAttributes = $props();
</script>

<label class="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center {klass}">
  <input type="checkbox" role="switch" bind:checked class="peer sr-only" {...rest} />
  <!-- track -->
  <span
    class="absolute inset-0 rounded-full bg-surface-2 ring-1 ring-inset ring-border
           transition-colors duration-150
           peer-checked:bg-accent peer-checked:ring-accent
           peer-focus-visible:ring-2 peer-focus-visible:ring-accent peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-surface"
  ></span>
  <!-- thumb -->
  <span
    class="pointer-events-none relative ml-0.5 h-5 w-5 rounded-full bg-surface shadow-sm
           transition-transform duration-150 peer-checked:translate-x-5"
  ></span>
</label>
