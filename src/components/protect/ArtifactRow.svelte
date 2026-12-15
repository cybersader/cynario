<script lang="ts">
  import { Button } from '@/lib/ui';

  let {
    label,
    value,
    action,
    copied = false,
    secret = false,
    oncopy,
  }: {
    label: string;
    value: string;
    action: string;
    copied?: boolean;
    secret?: boolean;
    oncopy: () => void | Promise<void>;
  } = $props();
</script>

<div class="rounded-xl border border-border bg-inset/50 p-3.5">
  <div class="mb-2 flex items-center justify-between gap-2">
    <p class="text-[11px] font-bold uppercase tracking-wider text-fg-faint">{label}</p>
    {#if secret}
      <span class="text-[10px] font-semibold text-warning">Keep separate</span>
    {/if}
  </div>
  <div class="flex flex-col gap-2 sm:flex-row sm:items-center">
    <code
      class="min-w-0 flex-1 break-all rounded-lg border border-border bg-surface px-3 py-2 text-xs text-fg-muted"
    >
      {value}
    </code>
    <Button class="min-h-[44px] sm:min-h-0" variant="secondary" size="sm" onclick={oncopy}
      >{copied ? 'Copied' : action}</Button
    >
  </div>
</div>
