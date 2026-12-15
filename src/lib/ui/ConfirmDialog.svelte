<script lang="ts">
  // Renders the active confirm request from confirmStore. Render ONCE near the
  // app root; any component triggers it via confirmAction()/confirmDeleteNode().
  import { tick } from 'svelte';
  import { activeConfirm } from '@/stores/confirmStore';
  import { dismissWarning } from '@/stores/settingsStore';
  import Button from './Button.svelte';

  let dontAskAgain = $state(false);
  let dialogEl = $state<HTMLElement | null>(null);

  $effect(() => {
    if (!$activeConfirm || !dialogEl) return;
    void tick().then(() => dialogEl?.querySelector<HTMLButtonElement>('button')?.focus());
  });

  function close(ok: boolean) {
    const c = $activeConfirm;
    if (!c) return;
    const returnFocus = c.returnFocus;
    if (ok && dontAskAgain && c.dontAskAgainKey) dismissWarning(c.dontAskAgainKey);
    c.resolve(ok);
    activeConfirm.set(null);
    dontAskAgain = false;
    void tick().then(() => {
      if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
    });
  }

  function onkeydown(e: KeyboardEvent) {
    if (!$activeConfirm) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      close(false);
    } else if (e.key === 'Tab' && dialogEl) {
      const focusable = [
        ...dialogEl.querySelectorAll<HTMLElement>('button, input, [tabindex]'),
      ].filter((element) => element.tabIndex >= 0 && !element.hasAttribute('disabled'));
      if (!focusable.length) return;
      const current = focusable.indexOf(document.activeElement as HTMLElement);
      const next = e.shiftKey
        ? current <= 0
          ? focusable.length - 1
          : current - 1
        : current < 0 || current === focusable.length - 1
          ? 0
          : current + 1;
      e.preventDefault();
      focusable[next]?.focus();
    } else if (e.key === 'Enter') {
      if ($activeConfirm.explicitActivation) {
        // Native Enter on a deliberately focused dialog button is accessible.
        // Enter elsewhere (including an underlying modal) cannot approve.
        if (!(e.target instanceof HTMLButtonElement && dialogEl?.contains(e.target)))
          e.preventDefault();
        return;
      }
      e.preventDefault();
      if (!$activeConfirm.danger) close(true);
    }
  }
</script>

<svelte:window
  onkeydowncapture={(e) => {
    if ($activeConfirm) {
      e.stopImmediatePropagation();
      onkeydown(e);
    }
  }}
/>

{#if $activeConfirm}
  <!-- z-[100]: above Builder Settings and other modal panels (z-[80]) plus the
       bottom tab bar (z-[60]). Escape is handled by the window key listener;
       backdrop click is the pointer route. -->
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div
    class="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4"
    onclick={() => close(false)}
    role="presentation"
  >
    <div
      bind:this={dialogEl}
      class="min-w-0 max-h-full overflow-y-auto [overflow-wrap:anywhere] w-full max-w-sm rounded-xl border border-border bg-surface p-5 shadow-2xl"
      role="dialog"
      tabindex="-1"
      aria-modal="true"
      aria-label={$activeConfirm.title}
      onclick={(e) => e.stopPropagation()}
    >
      <h2 class="text-base font-semibold text-fg">{$activeConfirm.title}</h2>
      {#if $activeConfirm.message}
        <p class="mt-2 text-sm leading-relaxed text-fg-muted">{$activeConfirm.message}</p>
      {/if}

      {#if $activeConfirm.details?.length}
        <ul
          class="mt-3 max-h-52 list-disc space-y-2 overflow-y-auto break-words pl-5 text-sm text-fg-muted"
          aria-label="Unavailable on this device"
        >
          {#each $activeConfirm.details as detail}<li>{detail}</li>{/each}
        </ul>
      {/if}

      {#if $activeConfirm.diff}
        {@const diff = $activeConfirm.diff}
        <div class="mt-4 space-y-3 text-sm">
          {#if diff.keeps.length}
            <div class="flex items-start gap-2.5">
              <!-- Reuse the outcome check-circle shape: visually means retained/safe. -->
              <svg
                class="mt-0.5 h-4 w-4 shrink-0 text-success"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                aria-hidden="true"
                data-confirm-icon="keeps"
              >
                <circle cx="10" cy="10" r="7.5" />
                <path stroke-linecap="round" stroke-linejoin="round" d="m6.5 10 2.2 2.2 4.8-5" />
              </svg>
              <div class="min-w-0">
                <p class="font-semibold text-fg">Keeps:</p>
                <ul class="mt-1 list-disc space-y-1 pl-4 leading-relaxed text-fg-muted">
                  {#each diff.keeps as item}
                    <li>{item}</li>
                  {/each}
                </ul>
              </div>
            </div>
          {/if}
          {#if diff.hides?.length}
            <div class="flex items-start gap-2.5" data-confirm-section="hides">
              <!-- Reuse the neutral outcome minus-hexagon shape: set aside, not lost. -->
              <svg
                class="mt-0.5 h-4 w-4 shrink-0 text-fg-muted"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                aria-hidden="true"
                data-confirm-icon="hides"
              >
                <path stroke-linejoin="round" d="m5.5 3.5 9 0 4.5 6.5-4.5 6.5h-9L1 10l4.5-6.5Z" />
                <path stroke-linecap="round" d="M6.5 10h7" />
              </svg>
              <div class="min-w-0">
                <p class="font-semibold text-fg">Hides:</p>
                <p class="text-xs text-fg-muted">restored if you switch back</p>
                <ul class="mt-1 list-disc space-y-1 pl-4 leading-relaxed text-fg-muted">
                  {#each diff.hides as item}
                    <li>{item}</li>
                  {/each}
                </ul>
              </div>
            </div>
          {/if}
          {#if diff.removes?.length}
            <div class="flex items-start gap-2.5" data-confirm-section="removes">
              <!-- Reuse the outcome x-diamond shape: real, unrecoverable loss. -->
              <svg
                class="mt-0.5 h-4 w-4 shrink-0 text-failure"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                aria-hidden="true"
                data-confirm-icon="removes"
              >
                <path stroke-linejoin="round" d="M10 2.2 17.8 10 10 17.8 2.2 10 10 2.2Z" />
                <path stroke-linecap="round" d="m7.3 7.3 5.4 5.4m0-5.4-5.4 5.4" />
              </svg>
              <div class="min-w-0">
                <p class="font-semibold text-fg">Removes:</p>
                <ul class="mt-1 list-disc space-y-1 pl-4 leading-relaxed text-fg-muted">
                  {#each diff.removes as item}
                    <li>{item}</li>
                  {/each}
                </ul>
              </div>
            </div>
          {/if}
        </div>
      {/if}

      {#if $activeConfirm.dontAskAgainKey}
        <label class="mt-4 flex cursor-pointer items-center gap-2">
          <input
            type="checkbox"
            bind:checked={dontAskAgain}
            class="h-4 w-4 rounded border-border-strong accent-cynario-600 focus:ring-accent"
          />
          <span class="text-xs text-fg-muted">Don't ask again</span>
        </label>
      {/if}

      <div class="mt-5 flex flex-wrap justify-end gap-2">
        <Button
          class="min-h-[44px] min-w-[44px]"
          variant="ghost"
          size="sm"
          onclick={() => close(false)}
        >
          {$activeConfirm.cancelLabel ?? 'Cancel'}
        </Button>
        <Button
          class="min-h-[44px] min-w-[44px]"
          variant={$activeConfirm.danger ? 'danger' : 'primary'}
          size="sm"
          onclick={() => close(true)}
        >
          {$activeConfirm.confirmLabel ?? 'Confirm'}
        </Button>
      </div>
    </div>
  </div>
{/if}
