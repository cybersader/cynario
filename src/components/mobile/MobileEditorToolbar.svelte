<script lang="ts">
  // Full-screen mobile Write editor's bottom formatting toolbar (dd-2026-07-12
  // mobile WRITE + EXPLORE direction — "headings and all sorts of stuff",
  // docked above the keyboard/tab bar). Reads $settings.mobileEditorToolbar
  // for its personality (mirrors how MarkupToolbar reads $settings.markupParser
  // directly rather than via a prop) and $settings.markupParser for the
  // ENGINE-AWARE gating, both single-sourced from lib/mobile/editorToolbar.ts
  // (itself thin over the desktop registry — no invented syntax anywhere).
  //
  // Every button is >=44x44 (mobile tap-target floor); both variants scroll
  // horizontally rather than wrap so the toolbar never grows past one row.
  import { engineForScenario } from '@/lib/markup/parser';
  import { currentScenario } from '@/stores/scenarioStore';
  import { settings } from '@/stores/settingsStore';
  import {
    PRIMARY_ACTIONS,
    MORE_ACTIONS,
    resolveMobileToolbarAction,
    calloutsAvailable,
    mobileCalloutSnippet,
    CALLOUT_TYPES,
    type MobileToolbarActionId,
  } from '@/lib/mobile/editorToolbar';

  let { oninsert }: { oninsert: (_snippet: string) => void } = $props();

  // Stamped engine wins (review repair, 2026-08-08) — same rule as desktop.
  const engine = $derived(engineForScenario($currentScenario, $settings.markupParser));
  const labeled = $derived($settings.mobileEditorToolbar === 'labeled');
  const showCallouts = $derived(calloutsAvailable(engine));

  let moreOpen = $state(false);

  function run(id: MobileToolbarActionId) {
    const action = resolveMobileToolbarAction(id, engine);
    if (!action.enabled) return;
    oninsert(action.snippet);
  }
  function runCallout(type: string) {
    oninsert(mobileCalloutSnippet(type));
    moreOpen = false;
  }
  function runMore(id: MobileToolbarActionId) {
    run(id);
    moreOpen = false;
  }

  const btn =
    'flex min-h-[44px] min-w-[44px] shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg px-2 text-fg-muted transition-colors hover:bg-surface-2 active:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent';
  const label = 'text-[9px] font-medium leading-none';

  // Compact SVG icon set — reused visual language from the desktop
  // MarkupToolbar (same strokes), sized for a 44px touch target.
  const ICON: Partial<Record<MobileToolbarActionId, string>> = {
    bullet:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-[18px] w-[18px]"><circle cx="5" cy="7" r="1"/><circle cx="5" cy="12" r="1"/><circle cx="5" cy="17" r="1"/><path stroke-linecap="round" d="M9 7h11M9 12h11M9 17h11"/></svg>',
    ordered:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-[18px] w-[18px]"><path stroke-linecap="round" d="M9 7h11M9 12h11M9 17h11"/><text x="1" y="9" font-size="7" fill="currentColor" stroke="none">1</text><text x="1" y="14" font-size="7" fill="currentColor" stroke="none">2</text><text x="1" y="19" font-size="7" fill="currentColor" stroke="none">3</text></svg>',
    blockquote:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-[18px] w-[18px]"><path stroke-linecap="round" stroke-linejoin="round" d="M7 8h4v4a3 3 0 01-3 3H7v-2h1a1 1 0 001-1V9H7V8zm7 0h4v4a3 3 0 01-3 3h-1v-2h1a1 1 0 001-1V9h-2V8z"/></svg>',
    link: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-[18px] w-[18px]"><path stroke-linecap="round" stroke-linejoin="round" d="M10 13a5 5 0 007 0l2-2a5 5 0 00-7-7l-1 1M14 11a5 5 0 00-7 0l-2 2a5 5 0 007 7l1-1"/></svg>',
    image:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-[18px] w-[18px]"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="9" r="1.5"/><path d="M21 16l-5-5L5 20"/></svg>',
    table:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-[18px] w-[18px]"><rect x="3" y="4" width="18" height="16" rx="1"/><path d="M3 10h18M3 15h18M12 4v16"/></svg>',
    taskList:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-[18px] w-[18px]"><rect x="3" y="3" width="8" height="8" rx="1.5"/><path d="M5 7l1.5 1.5L9 6M14 7h7M14 17h7"/><rect x="3" y="13" width="8" height="8" rx="1.5"/></svg>',
  };

  const CALLOUT_LOOK: Record<string, string> = {
    note: 'border-info/30 border-l-info bg-info/10 text-info',
    warning: 'border-warning/30 border-l-warning bg-warning/10 text-warning',
    success: 'border-success/30 border-l-success bg-success/10 text-success',
    error: 'border-failure/30 border-l-failure bg-failure/10 text-failure',
  };
</script>

<div class="relative flex w-full items-stretch gap-0.5">
  <div class="flex min-w-0 flex-1 items-stretch gap-0.5 overflow-x-auto">
    {#each PRIMARY_ACTIONS as id (id)}
      {@const action = resolveMobileToolbarAction(id, engine)}
      <button
        type="button"
        class={btn}
        disabled={!action.enabled}
        title={action.disabledReason ?? action.label}
        aria-label={action.label}
        onclick={() => run(id)}
      >
        {#if ICON[id]}
          {@html ICON[id]}
        {:else}
          <span class="text-[13px] font-semibold leading-none {id === 'italic' ? 'italic' : ''}"
            >{action.glyph}</span
          >
        {/if}
        {#if labeled}<span class={label}>{action.label}</span>{/if}
      </button>
    {/each}
  </div>

  <button
    type="button"
    class="{btn} border-l border-border"
    aria-label="More formatting"
    aria-haspopup="menu"
    aria-expanded={moreOpen}
    onclick={() => (moreOpen = !moreOpen)}
  >
    <svg viewBox="0 0 24 24" fill="currentColor" stroke="none" class="h-[18px] w-[18px]">
      <circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle
        cx="19"
        cy="12"
        r="1.8"
      />
    </svg>
    {#if labeled}<span class={label}>More</span>{/if}
  </button>
</div>

{#if moreOpen}
  <!-- A plain slide-up sheet — no anchored-popover machinery needed here (no
       narrow-viewport ancestor to guillotine it; it's already full-width). -->
  <div class="fixed inset-0 z-[60] flex items-end" role="presentation">
    <button
      type="button"
      class="absolute inset-0 bg-fg/30"
      aria-label="Close formatting sheet"
      onclick={() => (moreOpen = false)}
    ></button>
    <div
      role="menu"
      class="relative z-[61] max-h-[55vh] w-full overflow-y-auto rounded-t-2xl border-t border-border bg-surface p-3"
      style="padding-bottom: max(0.75rem, env(safe-area-inset-bottom, 0px))"
    >
      <div class="mb-2 flex items-center justify-between">
        <span class="text-[11px] font-semibold uppercase tracking-[0.12em] text-fg-faint"
          >More formatting</span
        >
        <button
          type="button"
          class="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-fg-muted hover:bg-surface-2"
          aria-label="Close"
          onclick={() => (moreOpen = false)}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            class="h-5 w-5"
          >
            <path stroke-linecap="round" d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>

      <div class="grid grid-cols-4 gap-1.5">
        {#each MORE_ACTIONS as id (id)}
          {@const action = resolveMobileToolbarAction(id, engine)}
          <button
            type="button"
            class="{btn} w-full"
            disabled={!action.enabled}
            title={action.disabledReason ?? action.label}
            aria-label={action.label}
            onclick={() => runMore(id)}
          >
            {#if ICON[id]}
              {@html ICON[id]}
            {:else}
              <span class="text-[13px] font-semibold leading-none">{action.glyph}</span>
            {/if}
            <span class={label}>{action.label}</span>
          </button>
        {/each}
      </div>

      {#if showCallouts}
        <div class="mt-2 border-t border-border pt-2">
          <p class="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-fg-faint">
            Callout
          </p>
          <div class="flex flex-wrap gap-1.5">
            {#each CALLOUT_TYPES as type (type)}
              <button
                type="button"
                class="min-h-[44px] rounded-lg border border-l-[3px] px-3 text-[12px] font-medium capitalize {CALLOUT_LOOK[
                  type
                ] ?? 'border-border border-l-border-strong bg-inset text-fg-muted'}"
                onclick={() => runCallout(type)}
              >
                {type}
              </button>
            {/each}
          </div>
        </div>
      {/if}
    </div>
  </div>
{/if}
