<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLSelectAttributes } from 'svelte/elements';

  let {
    value,
    class: klass = '',
    children,
    ...rest
  }: {
    value?: string | number;
    class?: string;
    children?: Snippet;
  } & HTMLSelectAttributes = $props();
</script>

<select
  {value}
  class="rounded-md border border-border-strong bg-inset px-2.5 py-1.5 text-sm text-fg focus:outline-none focus:ring-2 focus:ring-accent {klass}"
  {...rest}
>
  {@render children?.()}
</select>
