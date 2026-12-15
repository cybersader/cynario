<script lang="ts">
  import { onMount } from 'svelte';

  const storageKey = 'cynario:builder-phone-notice:dismissed';
  let visible = $state(false);

  onMount(() => {
    try {
      visible = sessionStorage.getItem(storageKey) !== '1';
    } catch {
      visible = true;
    }
  });

  function dismiss() {
    visible = false;
    try {
      sessionStorage.setItem(storageKey, '1');
    } catch {
      // Dismissal still works when browser storage is unavailable.
    }
  }
</script>

{#if visible}
  <div
    role="region"
    aria-label="Builder on phones"
    class="flex shrink-0 items-start gap-2 border-b border-border bg-surface px-3 py-2 md:hidden"
  >
    <p class="min-w-0 flex-1 py-1 text-xs leading-relaxed text-fg-muted">
      Cynario's Player and Presenter are built for phones. The Builder is desktop-first during beta
      while a touch-first editor is planned.
    </p>
    <button
      type="button"
      aria-label="Dismiss phone Builder notice"
      class="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg text-fg-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      onclick={dismiss}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        class="h-4 w-4"
      >
        <path d="m6 6 12 12M6 18 18 6" />
      </svg>
    </button>
  </div>
{/if}
