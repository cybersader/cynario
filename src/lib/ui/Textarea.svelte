<script lang="ts">
  import type { HTMLTextareaAttributes } from 'svelte/elements';

  let {
    value = '',
    class: klass = '',
    ...rest
  }: { value?: string; class?: string } & HTMLTextareaAttributes = $props();
</script>

<textarea
  {value}
  class="w-full resize-none rounded-md border border-border-strong bg-inset px-2.5 py-2 text-sm text-fg placeholder:text-fg-faint focus:outline-none focus:ring-2 focus:ring-accent {klass}"
  {...rest}
></textarea>
