<script lang="ts">
  // Builder top toolbar — airy / calm restyle. Hairline separators, one
  // restrained accent (cyan), generous whitespace, quiet ghost icon buttons,
  // no nested boxes. Token-driven (src/styles/tokens.css + src/lib/ui). Pure
  // presentational: all behavior comes in as callbacks.
  import BuilderAppMenu from './BuilderAppMenu.svelte';
  import { portal, popoverPosition, popoverDismiss } from '@/lib/ui/popoverPortal';
  import { channelBadge } from '@/lib/version';

  // Release channel (alpha/beta/…) parsed from package.json's version via the
  // shared helper. Null on a stable release — the marker then doesn't render.
  const badge = channelBadge();
  import AvatarStack from './AvatarStack.svelte';
  // Live-session status is a global singleton (same pattern as AvatarStack
  // reading presenceStore directly) — a quiet dot, never a spinner that
  // outlives the user's patience (never a silent hang).
  import { liveSessionStatus } from '@/lib/p2p/liveSession';

  let {
    title,
    saveStatus,
    onTitleInput,
    onTest,
    onSave,
    onCommandPalette,
    onNavigateScenarioHome,
    onNavigateScenarios,
    onNavigateMarketplace,
    onExport,
    onExportLms,
    onExportAiEditKit,
    onApplyAiChanges,
    onToggleVariables,
    onToggleSettings,
    sceneOpen = false,
    onTestScene,
    onShare,
    onShareParticipant,
  }: {
    title: string;
    saveStatus: 'saved' | 'saving' | 'error';
    onTitleInput: (_value: string) => void;
    onTest: () => void;
    onSave: () => void;
    onCommandPalette: () => void;
    onNavigateScenarioHome: () => void;
    onNavigateScenarios: () => void;
    onNavigateMarketplace: () => void;
    onExport: () => void;
    onExportLms: () => void;
    onExportAiEditKit: () => void;
    onApplyAiChanges: (restoreFocusTo?: HTMLElement) => void;
    onToggleVariables: () => void;
    onToggleSettings: () => void;
    /** A Scene editor is open — the Test action splits into full / this-scene. */
    sceneOpen?: boolean;
    /** Launch a "Test this scene" run for the open Scene (declared initials). */
    onTestScene?: () => void;
    onShare: () => void;
    onShareParticipant?: (participantId: string) => void;
  } = $props();

  // When a Scene is open the Test button gains a caret → a two-item menu (full
  // scenario vs. this scene). Body-portaled popover, house idiom (BuilderAppMenu).
  const canSplitTest = $derived(sceneOpen && !!onTestScene);
  let testMenuOpen = $state(false);
  let testCaretEl = $state<HTMLButtonElement | undefined>(undefined);
  let testMenuEl = $state<HTMLElement | undefined>(undefined);
  let testMenuStyle = $state('');

  function toggleTestMenu() {
    if (testMenuOpen) {
      testMenuOpen = false;
      return;
    }
    testMenuStyle = popoverPosition(testCaretEl?.getBoundingClientRect(), {
      maxWidth: 208,
      maxHeight: 120,
      gap: 6,
      align: 'right',
    }).style;
    testMenuOpen = true;
  }

  $effect(() => {
    if (!testMenuOpen) return;
    return popoverDismiss({
      inside: () => [testCaretEl, testMenuEl],
      panel: () => testMenuEl,
      onDismiss: () => {
        testMenuOpen = false;
      },
    });
  });

  // "Saving is obvious": when a save COMPLETES (saving → saved), flash a green
  // checked "Saved" for a moment so the author gets positive confirmation their
  // work landed — local-first saves are silent otherwise. prevStatus is a plain
  // (non-reactive) local so writing it doesn't re-trigger the effect.
  let justSaved = $state(false);
  let prevStatus: 'saved' | 'saving' | 'error' = 'saved';
  let savedTimer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    const s = saveStatus;
    if (prevStatus === 'saving' && s === 'saved') {
      justSaved = true;
      clearTimeout(savedTimer);
      savedTimer = setTimeout(() => (justSaved = false), 1800);
    }
    prevStatus = s;
    return () => clearTimeout(savedTimer);
  });
</script>

<header class="border-b border-border bg-surface px-3 py-2.5 sm:px-5 sm:py-3">
  <div class="flex items-center justify-between gap-3 sm:gap-4">
    <!-- LHS — app menu (the Cynario mark opens it), title + a tucked build tag -->
    <div class="flex min-w-0 items-center gap-2 sm:gap-2.5">
      <BuilderAppMenu
        {onNavigateScenarios}
        {onNavigateMarketplace}
        {onExport}
        {onExportLms}
        {onExportAiEditKit}
        {onApplyAiChanges}
        {onCommandPalette}
        {onToggleVariables}
        {onToggleSettings}
      />
      <input
        type="text"
        value={title}
        oninput={(e) => onTitleInput(e.currentTarget.value)}
        class="min-w-[7ch] max-w-[24ch] sm:max-w-[44ch] border-b border-transparent bg-transparent px-1 py-1 text-base font-semibold tracking-tight text-fg transition-colors [field-sizing:content] placeholder:text-fg-faint hover:border-border focus:border-accent-mark focus:outline-none sm:text-lg"
        placeholder="Scenario title..."
      />
      <button
        type="button"
        onclick={onNavigateScenarioHome}
        class="hidden min-h-9 shrink-0 items-center rounded-md px-2 text-xs font-medium text-fg-faint transition-colors hover:bg-surface-2 hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-mark sm:inline-flex"
        title="Open this Scenario's home"
      >
        Scenario Home
      </button>
      <!-- Release-channel build marker, driven by package.json's version (via the
           shared version helper). De-emphasized: a hairline dot + faint mono, no
           box. Hidden entirely on a stable release. -->
      {#if badge}
        <span class="hidden shrink-0 items-center gap-2 sm:flex">
          <span class="h-1 w-1 rounded-full bg-border" aria-hidden="true"></span>
          <span class="font-mono text-[10px] tracking-tight text-fg-faint" title={`${badge} build`}>
            {badge}
          </span>
        </span>
      {/if}
    </div>

    <!-- RHS — save status, then the one accented action (everything else moved to
         the app menu / canvas affordances) -->
    <div class="flex shrink-0 items-center gap-1 sm:gap-1.5">
      <!-- Auto-save status — click / Ctrl+S forces a save. A FAILED write (quota
           exceeded is the usual cause) shows honestly instead of a green Saved. -->
      <button
        onclick={onSave}
        title={saveStatus === 'error'
          ? 'Save failed: browser storage is likely full (quota exceeded). Export a backup or free up space, then click to retry.'
          : 'Saved locally on every change. Click (or Ctrl/⌘S) to save now'}
        class="flex shrink-0 items-center gap-2 rounded-md px-2 py-1.5 text-xs font-medium transition-colors {saveStatus ===
        'error'
          ? 'text-failure hover:text-failure'
          : justSaved
            ? 'text-success'
            : 'text-fg-faint hover:text-fg'}"
      >
        {#if saveStatus === 'error'}
          <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"
            ><path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"
            /></svg
          >
          Save failed
        {:else if saveStatus === 'saving'}
          <svg class="h-3.5 w-3.5 animate-spin" fill="none" viewBox="0 0 24 24"
            ><circle
              class="opacity-25"
              cx="12"
              cy="12"
              r="10"
              stroke="currentColor"
              stroke-width="4"
            />
            <path
              class="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
            /></svg
          >
          Saving…
        {:else if justSaved}
          <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"
            ><path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2.5"
              d="M5 13l4 4L19 7"
            /></svg
          >
          Saved
        {:else}
          <span class="h-1.5 w-1.5 rounded-full bg-success" aria-hidden="true"></span>
          Saved
        {/if}
      </button>

      <!-- presence + share cluster — "who's here" then the way to bring someone
           else in (Figma/Docs convention: avatars sit beside Share, both ahead
           of the primary action) -->
      <span class="hidden sm:flex sm:items-center gap-2">
        <AvatarStack onparticipantclick={onShareParticipant} onoverflowclick={onShare} />
        {#if $liveSessionStatus === 'connected'}
          <span
            class="flex items-center gap-1 rounded-full bg-success/10 px-2 py-0.5 text-[10px] font-semibold text-success"
            title="Live session connected"
          >
            <span class="h-1.5 w-1.5 rounded-full bg-success" aria-hidden="true"></span>
            Live
          </span>
        {:else if $liveSessionStatus === 'reconnecting'}
          <span
            class="flex items-center gap-1 rounded-full bg-warning/10 px-2 py-0.5 text-[10px] font-semibold text-warning"
            title="This device's connection dropped: reconnecting automatically"
          >
            <span class="h-1.5 w-1.5 rounded-full bg-warning" aria-hidden="true"></span>
            Reconnecting
          </span>
        {:else if $liveSessionStatus === 'alone-in-session'}
          <span
            class="flex items-center gap-1 rounded-full bg-surface-2 px-2 py-0.5 text-[10px] font-semibold text-fg-muted"
            title="Live session open: no one else is here right now"
          >
            <span class="h-1.5 w-1.5 rounded-full bg-fg-faint" aria-hidden="true"></span>
            Alone
          </span>
        {:else if $liveSessionStatus === 'connecting'}
          <span
            class="flex items-center gap-1 rounded-full bg-warning/10 px-2 py-0.5 text-[10px] font-semibold text-warning"
            title="Connecting to live session"
          >
            <span class="h-1.5 w-1.5 rounded-full bg-warning" aria-hidden="true"></span>
            Connecting
          </span>
        {/if}
      </span>

      <button
        onclick={onShare}
        aria-label="Share this scenario"
        title="Share (Ctrl/⌘+Shift+S)"
        class="flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg sm:min-h-9 sm:min-w-0"
      >
        <svg
          class="h-[18px] w-[18px] shrink-0"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
          aria-hidden="true"
        >
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
            d="M12 16V4m0 0L8 8m4-4 4 4M4 15v4a1 1 0 001 1h14a1 1 0 001-1v-4"
          />
        </svg>
        <span class="hidden sm:inline">Share</span>
      </button>

      <!-- the one restrained accent — the run / play action. When a Scene is open
           it becomes a split button: the main press still tests the FULL scenario
           (unchanged muscle memory); the caret opens full / this-scene. -->
      <div class="flex shrink-0 items-stretch">
        <button
          onclick={onTest}
          aria-label="Test scenario"
          title="Test scenario"
          class="flex shrink-0 items-center gap-2 bg-accent-action px-3 py-1.5 text-xs font-semibold text-accent-action-fg transition-colors hover:ring-1 hover:ring-inset hover:ring-accent-action-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-mark focus-visible:ring-offset-1 focus-visible:ring-offset-surface {canSplitTest
            ? 'rounded-l-md'
            : 'rounded-md'}"
        >
          <svg class="h-4 w-4" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M5 3l14 9-14 9V3z" />
          </svg>
          <span class="hidden sm:inline">Test</span>
        </button>
        {#if canSplitTest}
          <button
            bind:this={testCaretEl}
            onclick={toggleTestMenu}
            aria-label="Test options"
            aria-haspopup="menu"
            aria-expanded={testMenuOpen}
            title="Test options"
            class="flex shrink-0 items-center rounded-r-md border-l border-accent-action-fg/25 bg-accent-action px-1.5 text-accent-action-fg transition-colors hover:ring-1 hover:ring-inset hover:ring-accent-action-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-mark focus-visible:ring-offset-1 focus-visible:ring-offset-surface"
          >
            <svg
              class="h-3.5 w-3.5 transition-transform {testMenuOpen ? 'rotate-180' : ''}"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2.5"
                d="M19 9l-7 7-7-7"
              />
            </svg>
          </button>
        {/if}
      </div>
    </div>
  </div>
</header>

{#if testMenuOpen}
  <!-- Body-portaled so it escapes the toolbar's stacking/overflow. -->
  <div
    role="menu"
    tabindex="-1"
    use:portal
    bind:this={testMenuEl}
    style={testMenuStyle}
    class="fixed z-[100] w-52 max-w-[calc(100vw-24px)] overflow-hidden rounded-xl border border-border bg-surface p-1 shadow-lg"
  >
    <button
      type="button"
      role="menuitem"
      onclick={() => {
        testMenuOpen = false;
        onTest();
      }}
      class="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12.5px] text-fg transition-colors hover:bg-surface-2"
    >
      <svg class="h-3.5 w-3.5 shrink-0 text-fg-faint" fill="currentColor" viewBox="0 0 24 24"
        ><path d="M5 3l14 9-14 9V3z" /></svg
      >
      Test full scenario
    </button>
    <button
      type="button"
      role="menuitem"
      onclick={() => {
        testMenuOpen = false;
        onTestScene?.();
      }}
      class="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12.5px] text-fg transition-colors hover:bg-surface-2"
    >
      <svg
        class="h-3.5 w-3.5 shrink-0 text-fg-faint"
        fill="none"
        stroke="currentColor"
        viewBox="0 0 24 24"
        ><path
          stroke-linecap="round"
          stroke-linejoin="round"
          stroke-width="2"
          d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z"
        /><path
          stroke-linecap="round"
          stroke-linejoin="round"
          stroke-width="2"
          d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
        /></svg
      >
      Test this scene
    </button>
  </div>
{/if}
