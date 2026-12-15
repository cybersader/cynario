<script lang="ts">
  // Text/number field. Dark-well inset (field is darker than its panel).
  // Controlled: pass value + an oninput/onchange via ...rest, like the app does.
  import type { HTMLInputAttributes } from 'svelte/elements';

  let {
    value = '',
    class: klass = '',
    ...rest
  }: { value?: string | number; class?: string } & HTMLInputAttributes = $props();
</script>

<input
  {value}
  class="w-full rounded-md border border-border-strong bg-inset px-2.5 py-1.5 text-sm text-fg placeholder:text-fg-faint focus:outline-none focus:ring-2 focus:ring-accent {klass}"
  {...rest}
/>
