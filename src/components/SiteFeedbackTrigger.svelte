<script lang="ts">
  import { onMount } from 'svelte';
  import { initDeployConfig } from '@/lib/deployConfig';
  import { resolveIssueUrl } from '@/lib/issueLink';
  import FeedbackDialog from './FeedbackDialog.svelte';

  let open = $state(false);
  let trigger = $state<HTMLButtonElement>();
  let ready = $state(false);
  onMount(() => {
    let active = true;
    void initDeployConfig().then(() => {
      if (active) ready = true;
    });
    return () => {
      active = false;
    };
  });
</script>

<div class="flex flex-col items-start text-sm text-fg-muted">
  <div class="mb-1 text-xs font-semibold uppercase tracking-wider text-fg-faint sm:fine:mb-2">
    Feedback
  </div>
  <button
    bind:this={trigger}
    type="button"
    class="min-h-11 rounded text-left transition-colors hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:fine:min-h-8"
    onclick={() => (open = true)}>Send feedback</button
  >
  {#if ready}
    {#each [{ form: 'bug' as const, label: 'Report a bug' }, { form: 'feature' as const, label: 'Request a feature' }] as link}
      {@const href = resolveIssueUrl(link.form)}
      {#if href}
        <a
          {href}
          target="_blank"
          rel="noopener noreferrer"
          class="inline-flex min-h-11 items-center rounded transition-colors hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:fine:min-h-8"
          aria-label={`${link.label} (opens issue tracker; do not include private scenario content)`}
          >{link.label}</a
        >
      {/if}
    {/each}
  {/if}
</div>
{#if open}
  <FeedbackDialog onClose={() => (open = false)} returnFocusTo={trigger} />
{/if}
