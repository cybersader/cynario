<script lang="ts">
  import type { Scenario } from '@/types/scenario';

  // Marketplace owns its picker button. Saved entries mount this once, outside
  // the card or disclosure, with the selected Scenario already in hand.
  let {
    scenario = null,
    onclose,
    actionClass,
  }: { scenario?: Scenario | null; onclose?: () => void; actionClass?: string } = $props();
  let pickerOpen = $state(false);

  function close() {
    pickerOpen = false;
    onclose?.();
  }
</script>

{#if !scenario}
  <button
    type="button"
    aria-haspopup="dialog"
    class={actionClass}
    onclick={() => (pickerOpen = true)}
  >
    <svg
      class="h-3.5 w-3.5"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"><path d="m21 3-7 18-3-8-8-3zM11 13 21 3" /></svg
    >
    Submit a scenario
  </button>
{/if}
{#if pickerOpen || scenario}
  {#await import('./ScenarioSubmission.svelte')}
    <span role="status" class="sr-only">Loading submission form…</span>
  {:then { default: ScenarioSubmission }}
    <ScenarioSubmission open {scenario} onclose={close} />
  {:catch}
    <div
      class="fixed inset-x-4 bottom-4 z-[80] mx-auto flex max-w-sm items-center gap-3 rounded-xl border border-border bg-surface px-4 py-2 text-sm text-fg shadow-lg"
      role="alert"
    >
      The submission form could not load.
      <button type="button" class="min-h-11 text-accent-strong" onclick={close}>Dismiss</button>
    </div>
  {/await}
{/if}
