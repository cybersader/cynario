<script lang="ts">
  import { onMount } from 'svelte';
  import { appColorMode, initTheme, toggleLightDark } from '@/stores/themeStore';

  // The public site offers light and dark only; every theme stays in the app menu and Settings.
  const nextLabel = $derived($appColorMode === 'dark' ? 'light mode' : 'dark mode');

  onMount(() => {
    initTheme();
  });
</script>

<button
  onclick={toggleLightDark}
  class="grid place-items-center p-2 rounded-lg text-fg-muted hover:text-fg hover:bg-surface-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent transition-colors coarse:h-11 coarse:w-11"
  aria-label={`Switch to ${nextLabel}`}
  title={`Switch to ${nextLabel}`}
>
  {#if $appColorMode === 'dark'}
    <!-- Sun icon on dark palettes -->
    <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path
        stroke-linecap="round"
        stroke-linejoin="round"
        stroke-width="2"
        d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z"
      />
    </svg>
  {:else}
    <!-- Moon icon on light palettes -->
    <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path
        stroke-linecap="round"
        stroke-linejoin="round"
        stroke-width="2"
        d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z"
      />
    </svg>
  {/if}
</button>
