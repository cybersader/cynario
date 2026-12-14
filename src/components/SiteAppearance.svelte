<script lang="ts">
  import { onMount } from 'svelte';
  import { appColorMode, initTheme, toggleLightDark } from '@/stores/themeStore';

  let ready = $state(false);
  onMount(() => {
    initTheme();
    ready = true;
  });
</script>

{#if ready}
  <div
    role="group"
    aria-label="Appearance"
    class="flex flex-wrap items-center justify-between gap-2 pb-3.5 pt-3.5"
  >
    <span class="text-[15px] font-medium" aria-hidden="true">Appearance</span>
    <div class="flex rounded-lg border border-border-strong">
      {#each ['light', 'dark'] as mode}
        <button
          type="button"
          aria-pressed={$appColorMode === mode}
          onclick={() => {
            if ($appColorMode !== mode) toggleLightDark();
          }}
          class="flex min-h-11 min-w-[84px] items-center justify-center gap-1.5 px-3 text-sm font-medium text-fg-muted first:rounded-l-[7px] last:rounded-r-[7px] last:border-l last:border-border-strong hover:bg-surface-2 aria-pressed:bg-accent-tint/15 aria-pressed:font-semibold aria-pressed:text-accent-strong"
        >
          <svg
            width="17"
            height="17"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.9"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            {#if mode === 'light'}
              <circle cx="12" cy="12" r="4" /><path
                d="M12 3v1.5m0 15V21m9-9h-1.5m-15 0H3m15.4 6.4-1.1-1.1M6.7 6.7 5.6 5.6m12.8 0-1.1 1.1M6.7 17.3l-1.1 1.1"
              />
            {:else}
              <path d="M20.4 15.4A9 9 0 0 1 8.6 3.6 9 9 0 1 0 20.4 15.4z" />
            {/if}
          </svg>
          {mode === 'light' ? 'Light' : 'Dark'}
        </button>
      {/each}
    </div>
  </div>
{/if}
