<script lang="ts">
  import { APP_THEME_OPTIONS, SYSTEM_THEME, type ResolvedAppTheme } from '@/lib/theme/appTheme';
  import { setTheme, theme } from '@/stores/themeStore';
  import SettingsIcon from './SettingsIcon.svelte';

  const groupId = $props.id();
</script>

{#snippet swatch(value: ResolvedAppTheme)}
  <span class="swatch" data-theme-swatch={value}>
    <span class="topline"><i></i><i></i><i></i></span>
    <span class="sidebar"></span>
    <span class="story"><i></i><i></i><i></i></span>
  </span>
{/snippet}

<fieldset class="m-0 min-w-0 border-0 p-0" aria-describedby={`${groupId}-note`}>
  <legend class="mb-3 flex w-full items-center justify-between p-0 text-xl font-semibold text-fg">
    Color theme
    <span class="text-xs font-normal text-fg-muted" aria-hidden="true"
      >{APP_THEME_OPTIONS.length} choices</span
    >
  </legend>
  <div class="pick-grid">
    {#each APP_THEME_OPTIONS as item (item.value)}
      <label class="theme-card">
        <input
          class="sr-only"
          type="radio"
          name={groupId}
          value={item.value}
          checked={$theme === item.value}
          aria-describedby={`${groupId}-${item.value}`}
          onchange={() => setTheme(item.value)}
        />
        <span class="frame" class:dual={item.value === 'system'} aria-hidden="true">
          {#if item.value === 'system'}
            {@render swatch(SYSTEM_THEME.light)}
            {@render swatch(SYSTEM_THEME.dark)}
          {:else}
            {@render swatch(item.value)}
          {/if}
        </span>
        <span class="pick-name">
          {item.label}
          <span class="indicator" aria-hidden="true">
            {#if $theme === item.value}
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor">
                <path
                  d="m2.5 6 2 2L9 3.5"
                  stroke-width="1.5"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            {/if}
          </span>
        </span>
        <span class="text-xs text-fg-muted" aria-hidden="true" id={`${groupId}-${item.value}`}>
          {item.description}
        </span>
      </label>
    {/each}
  </div>
  <p
    id={`${groupId}-note`}
    class="mt-6 flex items-start gap-3 border-t border-border pt-5 text-sm text-fg-muted"
  >
    <span class="shrink-0" aria-hidden="true"><SettingsIcon name="screen" /></span>
    <span
      ><strong class="block text-fg">Only on this browser.</strong> Scenario colors chosen by the author
      stay as they are.</span
    >
  </p>
</fieldset>

<style>
  .pick-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 12px;
  }
  .theme-card {
    display: block;
    width: 100%;
    max-width: 10.75rem;
    padding: 11px;
    border: 1px solid rgb(var(--border));
    border-radius: 10px;
    background: rgb(var(--surface));
    color: rgb(var(--fg));
    cursor: pointer;
  }
  .theme-card:hover {
    border-color: rgb(var(--border-strong));
  }
  .theme-card:has(input:checked) {
    outline: 2px solid rgb(var(--accent-action));
    outline-offset: -2px;
  }
  .theme-card:has(input:focus-visible) {
    outline: 2px solid rgb(var(--accent-strong));
    outline-offset: 2px;
  }
  .frame,
  .swatch {
    display: block;
    position: relative;
    height: 72px;
    overflow: hidden;
    border-radius: 5px;
  }
  .swatch {
    background: rgb(var(--canvas));
    border: 1px solid rgb(var(--border));
  }
  .swatch :is(span, i) {
    position: absolute;
    display: block;
  }
  .topline {
    background: rgb(var(--surface));
    border-bottom: 1px solid rgb(var(--border));
    inset: 0 0 auto;
    height: 13px;
  }
  .topline i {
    top: 5px;
    left: 6px;
    width: 3px;
    height: 3px;
    border-radius: 50%;
    background: rgb(var(--accent));
  }
  .topline i:nth-child(2) {
    left: 11px;
    opacity: 0.65;
  }
  .topline i:nth-child(3) {
    left: 16px;
    opacity: 0.4;
  }
  .sidebar {
    left: 0;
    top: 13px;
    bottom: 0;
    width: 21%;
    background: rgb(var(--surface-2));
    border-right: 1px solid rgb(var(--border));
  }
  .story {
    inset: 22px 9% 9px 29%;
    border: 1px solid rgb(var(--border));
    border-radius: 3px;
    background: rgb(var(--surface));
  }
  .story i {
    left: 9%;
    border-radius: 2px;
  }
  .story i:nth-child(1) {
    background: rgb(var(--fg));
    width: 44%;
    height: 3px;
    top: 7px;
  }
  .story i:nth-child(2) {
    background: rgb(var(--fg) / 0.6);
    width: 70%;
    height: 2px;
    top: 14px;
  }
  .story i:nth-child(3) {
    background: rgb(var(--accent));
    width: 28%;
    height: 6px;
    bottom: 6px;
  }
  .dual .swatch {
    position: absolute;
    inset: 0;
  }
  .dual .swatch:nth-child(2) {
    clip-path: polygon(58% 0, 100% 0, 100% 100%, 42% 100%);
  }
  .pick-name {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 6px;
    margin-top: 10px;
    font-size: 0.9375rem;
    font-weight: 600;
  }
  .indicator {
    display: grid;
    place-items: center;
    flex: none;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    border: 1px solid rgb(var(--border-strong));
  }
  input:checked ~ .pick-name .indicator {
    border-color: rgb(var(--accent-action));
    background: rgb(var(--accent-action));
    color: rgb(var(--accent-action-fg));
  }
  @media (max-width: 719px) {
    .pick-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
    }
    .theme-card {
      padding: 8px;
    }
    .frame,
    .swatch {
      height: 53px;
    }
    .story {
      top: 16px;
      bottom: 4px;
    }
    .story i:nth-child(3) {
      height: 4px;
      bottom: 3px;
    }
    .pick-name {
      font-size: 0.875rem;
      margin-top: 7px;
    }
  }
</style>
