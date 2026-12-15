<script lang="ts">
  let { scenarioId, reserveSpace = true }: { scenarioId: string | null; reserveSpace?: boolean } =
    $props();
  let visible = $state(false);
  let focused = $state(false);

  $effect(() => {
    visible = !!scenarioId;
    if (!scenarioId) return;
    const timeout = window.setTimeout(() => (visible = false), 6000);
    return () => window.clearTimeout(timeout);
  });
</script>

<div
  role="status"
  aria-live="polite"
  aria-atomic="true"
  class:min-h-11={reserveSpace}
  class="relative z-[2] flex flex-wrap items-center gap-x-1 text-xs text-fg-muted"
  data-mp-add-confirmation
>
  {#if scenarioId && (visible || focused)}
    <span>Added to My scenarios.{' '}</span><a
      href="/scenarios"
      class="pointer-events-auto inline-flex min-h-11 items-center font-medium text-accent-strong underline underline-offset-2"
      onfocus={() => (focused = true)}
      onblur={() => (focused = false)}>Open library</a
    >
  {/if}
</div>
