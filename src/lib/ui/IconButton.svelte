<script lang="ts">
  // Icon-only button (the north-star control — icon buttons over text links).
  // active = toggled-on state (cyan tint). Requires an aria-label via ...rest.
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';

  type Size = 'sm' | 'md';

  let {
    active = false,
    size = 'md',
    type = 'button',
    class: klass = '',
    children,
    ...rest
  }: {
    active?: boolean;
    size?: Size;
    class?: string;
    children?: Snippet;
  } & HTMLButtonAttributes = $props();

  const sizes: Record<Size, string> = { sm: 'h-7 w-7', md: 'h-8 w-8' };
</script>

<button
  {type}
  class="inline-flex items-center justify-center rounded-md transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50 disabled:cursor-not-allowed {sizes[
    size
  ]} {active
    ? 'bg-accent/10 text-accent-strong'
    : 'text-fg-faint hover:bg-surface-2 hover:text-fg'} {klass}"
  {...rest}
>
  {@render children?.()}
</button>
