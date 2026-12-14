<script lang="ts">
  // Design-system primitive. Token-driven (see src/styles/tokens.css). All app
  // buttons should be this — no inline bg-cynario recipes.
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';

  type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
  type Size = 'sm' | 'md';

  let {
    variant = 'primary',
    size = 'md',
    type = 'button',
    class: klass = '',
    children,
    ...rest
  }: {
    variant?: Variant;
    size?: Size;
    class?: string;
    children?: Snippet;
  } & HTMLButtonAttributes = $props();

  const base =
    'inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 focus-visible:ring-offset-canvas disabled:opacity-50 disabled:cursor-not-allowed';
  const sizes: Record<Size, string> = {
    sm: 'text-xs px-2.5 py-1.5',
    md: 'text-sm px-3.5 py-2',
  };
  const variants: Record<Variant, string> = {
    primary: 'bg-cynario-600 text-white hover:bg-cynario-500',
    secondary:
      'border border-border-strong bg-surface/60 text-fg-muted hover:bg-surface hover:text-fg',
    ghost: 'text-fg-muted hover:bg-surface-2 hover:text-fg',
    danger: 'border border-border-strong text-failure hover:bg-failure/10',
  };
</script>

<button {type} class="{base} {sizes[size]} {variants[variant]} {klass}" {...rest}>
  {@render children?.()}
</button>
