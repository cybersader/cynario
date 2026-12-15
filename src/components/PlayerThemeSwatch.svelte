<script lang="ts">
  import { SYSTEM_THEME, type AppTheme, type ResolvedAppTheme } from '@/lib/theme/appTheme';
  let { value, label, selected }: { value: AppTheme; label: string; selected: boolean } = $props();
</script>

{#snippet page(theme: ResolvedAppTheme)}
  <span data-theme-swatch={theme} class="page">
    <i class="top"></i><i class="card"></i><i class="ink"></i><i class="action"></i>
  </span>
{/snippet}

<span aria-hidden="true" class="frame" class:selected>
  {#if value === 'system'}
    {@render page(SYSTEM_THEME.light)}{@render page(SYSTEM_THEME.dark)}
  {:else}
    {@render page(value)}
  {/if}
</span>
<span class="flex min-w-0 items-center gap-0.5 whitespace-nowrap">
  {#if selected}
    <svg
      aria-hidden="true"
      width="11"
      height="12"
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      stroke-width="1.75"><path d="m1.5 6 3 3 6-6" /></svg
    >
  {/if}
  {label}
</span>

<style>
  .frame {
    position: relative;
    display: block;
    height: 34px;
    border-radius: 5px;
  }
  .frame.selected {
    outline: 2px solid rgb(var(--accent-action));
    outline-offset: 1px;
  }
  .page {
    position: absolute;
    inset: 0;
    overflow: hidden;
    border-radius: inherit;
    border: 1px solid rgb(var(--border-strong) / 0.55);
    background: rgb(var(--canvas));
  }
  .page + .page {
    clip-path: polygon(58% 0, 100% 0, 100% 100%, 42% 100%);
  }
  .page i {
    position: absolute;
  }
  .top {
    inset: 0 0 auto;
    height: 22%;
    background: rgb(var(--surface));
    border-bottom: 1px solid rgb(var(--border));
  }
  .card {
    inset: 36% 14% 14%;
    background: rgb(var(--surface));
    border: 1px solid rgb(var(--border));
    border-radius: 2px;
  }
  .ink {
    left: 22%;
    top: 50%;
    width: 34%;
    height: 2px;
    background: rgb(var(--fg));
    border-radius: 1px;
  }
  .action {
    right: 22%;
    bottom: 23%;
    width: 16%;
    height: 14%;
    background: rgb(var(--accent-action));
    border-radius: 2px;
  }
</style>
