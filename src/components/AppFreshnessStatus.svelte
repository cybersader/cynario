<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { appFreshness } from '@/stores/appFreshness';
  import { activeConfirm, confirmAction } from '@/stores/confirmStore';
  import { acquireTransfer, transferBusy } from '@/lib/exportConsent';
  import { libraryIsIdle } from '@/lib/appRefresh';

  let {
    library = false,
    placement = 'menu',
  }: { library?: boolean; placement?: 'menu' | 'banner' | 'footer' } = $props();
  const actionable = $derived(
    $appFreshness.status === 'different' || $appFreshness.status === 'unable'
  );
  const visible = $derived(
    placement === 'menu' || (placement === 'banner' ? actionable : !actionable)
  );
  let idle = $state(false);
  const labels = {
    checking: 'Checking app…',
    current: 'App up to date',
    different: 'App update available',
    unable: 'Unable to check app',
  };
  const refreshDisabled = $derived(!idle || $transferBusy || !!$activeConfirm);
  const actionClass =
    'inline-flex min-h-[44px] min-w-[44px] items-center justify-center underline sm:min-h-0 sm:min-w-0 [@media(pointer:coarse)]:min-h-[44px] [@media(pointer:coarse)]:min-w-[44px]';
  onMount(() => {
    if (!library) return;
    const update = () => {
      idle = libraryIsIdle(document, window.location.pathname);
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-app-refresh-idle', 'aria-busy', 'aria-modal', 'role'],
    });
    return () => observer.disconnect();
  });
  async function refresh() {
    if (!library || refreshDisabled || !libraryIsIdle(document, window.location.pathname)) return;
    const release = acquireTransfer();
    if (!release) return;
    try {
      const ok = await confirmAction({
        title: 'Refresh the app?',
        message:
          'This reloads this idle library tab to load the deployed app. Your local scenarios and media are not cleared. Finish and save any work before refreshing.',
        confirmLabel: 'Refresh app',
        cancelLabel: 'Cancel',
        explicitActivation: true,
      });
      await tick();
      if (ok && libraryIsIdle(document, window.location.pathname) && !$activeConfirm)
        window.location.reload();
    } finally {
      release();
    }
  }
</script>

<div
  class={[
    'flex flex-wrap items-center gap-x-2 gap-y-1 text-fg-muted',
    placement === 'menu' ? 'text-[10px]' : 'text-xs',
    visible && placement === 'banner' && 'mx-auto w-full max-w-7xl px-5 py-1',
    visible && placement === 'footer' && 'mt-3',
  ]}
  data-app-freshness={visible ? $appFreshness.status : undefined}
>
  <span role="status" title={visible ? $appFreshness.reason : undefined}
    >{visible ? labels[$appFreshness.status] : ''}</span
  >
  {#if visible && $appFreshness.status === 'unable'}
    <button
      type="button"
      class={actionClass}
      onclick={() => appFreshness.check()}
      title="Checks are limited to once per minute">Check again</button
    >
  {:else if visible && $appFreshness.status === 'different'}
    {#if library}
      <button
        type="button"
        class={`${actionClass} disabled:opacity-50`}
        disabled={refreshDisabled}
        onclick={refresh}
        title={refreshDisabled
          ? 'Finish imports, exports and other active work before refreshing.'
          : 'Reload this idle library tab without clearing local data.'}>Refresh app</button
      >
    {:else}
      <span>Finish/save work, then return to My scenarios to refresh.</span>
    {/if}
  {/if}
</div>
