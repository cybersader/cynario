<script lang="ts">
  // Builder app menu — the "way out" of the builder sandbox. Excalidraw-style: a
  // quiet hamburger trigger opens a calm, hairline-sectioned dropdown of
  // app-level navigation + actions. The Cynario mark is now the separate home
  // button in the toolbar; this menu holds everything that left the top bar.
  // Purely presentational: every item runs a callback the parent supplies and
  // wires to a real route/handler.
  // Token-driven (bg-surface / border-border / text-fg* / text-accent).
  //
  // The dropdown PANEL is body-portaled + `fixed`-positioned (LogicPicker's
  // shared popoverPortal machinery). An `absolute`-in-parent panel was trapped
  // BELOW the content on non-Canvas routes (the Scene/markup editor), whose
  // panes create a stacking context a higher `z-` on the child can't escape.
  // A `fixed` node at document.body sits above the app regardless of ancestors.
  import { appColorMode, nextTheme, toggleTheme } from '@/stores/themeStore';
  import { APP_THEME_OPTIONS } from '@/lib/theme/appTheme';
  import { portal, popoverDismiss } from '@/lib/ui/popoverPortal';
  import { builderAppMenuPosition } from '@/lib/ui/builderAppMenuPosition';
  import { fullVersion } from '@/lib/version';
  import { resolveIssueUrl } from '@/lib/issueLink';
  import { initDeployConfig } from '@/lib/deployConfig';
  import FeedbackDialog from './FeedbackDialog.svelte';
  import AppFreshnessStatus from './AppFreshnessStatus.svelte';
  import { onMount, tick } from 'svelte';
  import SettingsIcon from './SettingsIcon.svelte';
  import { appFreshness } from '@/stores/appFreshness';
  // Check on entering/returning to authoring, not only while the menu is open.
  onMount(() => appFreshness.subscribe(() => {}));

  let {
    onNavigateScenarios,
    onNavigateMarketplace,
    onExport,
    onExportLms,
    onExportAiEditKit,
    onApplyAiChanges,
    onCommandPalette,
    onToggleVariables,
    onToggleSettings,
  }: {
    onNavigateScenarios: () => void;
    onNavigateMarketplace: () => void;
    onExport: () => void;
    onExportLms: () => void;
    onExportAiEditKit: () => void;
    onApplyAiChanges: (restoreFocusTo?: HTMLElement) => void;
    onCommandPalette: () => void;
    /** Opens the Explorer on its Variables tab (the one state-editing surface). */
    onToggleVariables: () => void;
    onToggleSettings: () => void;
  } = $props();

  let feedbackOpen = $state(false);
  let configReady = $state(false);
  onMount(() => {
    let active = true;
    void initDeployConfig().then(() => {
      if (active) configReady = true;
    });
    return () => {
      active = false;
    };
  });
  let open = $state(false);
  let triggerEl = $state<HTMLButtonElement | undefined>(undefined);
  let panelEl = $state<HTMLElement | undefined>(undefined);
  let panelStyle = $state('');
  let openUp = $state(false);

  const groups = [
    { id: 'files', label: 'Exports & AI edits', icon: 'upload' },
    { id: 'tools', label: 'Tools & settings', icon: 'sliders' },
    { id: 'help', label: 'Help & feedback', icon: 'help' },
  ] as const;
  type Group = (typeof groups)[number]['id'];
  let grouped = $state(false);
  let page = $state<Group | null>(null);
  let backEl: HTMLButtonElement | undefined = $state();

  function items() {
    return Array.from(
      panelEl?.querySelectorAll<HTMLElement>(':is(a[href],button):not(:disabled)') ?? []
    );
  }

  async function showPage(next: Group | null) {
    const previous = page;
    page = next;
    await tick();
    const focus = next ? backEl : panelEl?.querySelector<HTMLElement>(`[data-group="${previous}"]`);
    focus?.focus({ preventScroll: true });
  }

  function menuKeys(event: KeyboardEvent) {
    const rows = items();
    const index = rows.indexOf(document.activeElement as HTMLElement);
    const target =
      event.key === 'Home'
        ? rows[0]
        : event.key === 'End'
          ? rows.at(-1)
          : event.key === 'ArrowDown'
            ? rows[(index + 1) % rows.length]
            : event.key === 'ArrowUp'
              ? rows[(index - 1 + rows.length) % rows.length]
              : undefined;
    if (target) {
      event.preventDefault();
      target.focus({ preventScroll: true });
    } else if (event.key === 'ArrowLeft' && page) {
      event.preventDefault();
      void showPage(null);
    }
  }

  // Toggle the menu. On open, compute the portaled panel's fixed placement off
  // the trigger's rect (clamps/edge-flips to the viewport for small screens).
  async function toggle(event: MouseEvent) {
    if (open) {
      open = false;
      return;
    }
    grouped = false;
    page = null;
    panelStyle = '';
    open = true;
    await tick();
    if (event.detail === 0) items()[0]?.focus({ preventScroll: true });
  }

  // Measure after portaling, using layout dimensions (not the entrance animation's
  // transformed rect). Once grouped, keep that layout until the menu closes.
  function positionMenu(node: HTMLElement) {
    let frame = 0;
    const measure = () => {
      if (!triggerEl) return;
      const placement = builderAppMenuPosition(triggerEl.getBoundingClientRect(), {
        width: node.offsetWidth,
        height: node.offsetHeight,
      });
      if (!grouped && node.offsetHeight > placement.availableHeight) {
        // A theme or freshness update can tip a focused menu over the limit.
        // Keep the active control mounted in its group rather than dropping focus.
        const active = document.activeElement;
        page =
          active && node.contains(active)
            ? ((active.closest<HTMLElement>('[data-menu-section]')?.dataset.menuSection as
                | Group
                | undefined) ?? null)
            : null;
        grouped = true;
      }
      if (panelStyle !== placement.style) panelStyle = placement.style;
      openUp = placement.openUp;
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    measure();
    const observer =
      typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedule);
    observer?.observe(node);
    if (triggerEl) observer?.observe(triggerEl);
    return {
      destroy() {
        cancelAnimationFrame(frame);
        observer?.disconnect();
      },
    };
  }

  // Close the menu, then run the chosen action (navigation may unmount us).
  function run(action: () => void) {
    open = false;
    action();
  }

  // For real-link nav items: a plain left-click runs the parent's guarded in-place
  // nav; Ctrl/Cmd/Shift/Alt/middle-click falls through to the browser so the href
  // opens in a NEW tab/window (which can't lose builder state — no guard needed).
  function navOrNewTab(e: MouseEvent, action: () => void) {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    run(action);
  }

  // Dismissal while open: Escape / outer scroll / resize / click-outside. The
  // portaled panel counts as INSIDE (it's no longer a DOM child of the trigger),
  // and the outside-click listener is deferred a tick so the opening click can't
  // immediately re-close the menu.
  $effect(() => {
    if (!open) return;
    return popoverDismiss({
      inside: () => [triggerEl, panelEl],
      panel: () => panelEl,
      onDismiss: (reason) => {
        open = false;
        if (reason === 'escape') triggerEl?.focus({ preventScroll: true });
      },
    });
  });
  const nextThemeLabel = $derived(
    APP_THEME_OPTIONS.find((option) => option.value === $nextTheme)?.label
  );
</script>

<div class="relative shrink-0">
  <!-- Trigger — the Cynario mark opens the app menu (Excalidraw idiom). The menu
       carries Workspaces/home, marketplace, export + tools, so the logo earns its
       place instead of being a lone decorative mark. -->
  <button
    type="button"
    bind:this={triggerEl}
    onclick={toggle}
    aria-haspopup="menu"
    aria-expanded={open}
    aria-label="App menu: Workspaces, marketplace, export, tools"
    data-builder-app-menu-trigger
    title="Menu"
    class="flex items-center gap-1.5 rounded-md py-1 pl-1 pr-1.5 text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg"
  >
    <img src="/logo.svg" width="24" height="24" alt="Cynario" class="shrink-0" />
    <svg
      class="h-3.5 w-3.5 text-fg-faint transition-transform {open ? 'rotate-180' : ''}"
      fill="none"
      stroke="currentColor"
      viewBox="0 0 24 24"
      aria-hidden="true"
    >
      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
    </svg>
  </button>

  {#if open}
    <!-- Calm/airy dropdown: hairline-divided sections, labeled items, hotkeys.
         Body-portaled + fixed so it escapes non-Canvas stacking contexts. -->
    <div
      role="menu"
      tabindex="-1"
      onkeydown={menuKeys}
      aria-label={groups.find((group) => group.id === page)?.label ?? 'App menu'}
      use:portal
      use:positionMenu
      bind:this={panelEl}
      class:grouped
      style={panelStyle || 'visibility: hidden;'}
      class="app-menu fixed z-[100] rounded-xl border border-border bg-surface p-1.5 shadow-lg {openUp
        ? 'origin-bottom-left'
        : 'origin-top-left'}"
    >
      {#if grouped && page}
        <button
          role="menuitem"
          bind:this={backEl}
          onclick={() => showPage(null)}
          class="menu-page-row mb-1 border-b border-border text-fg-muted"
          aria-label="Back to app menu"
        >
          <SettingsIcon name="back" /><span>App menu</span>
        </button>
      {/if}
      {#if !grouped || !page}
        <!-- Navigation — mirrors the site nav (My scenarios, Marketplace). Real
           anchors so Ctrl/Cmd/middle-click opens them in a new tab; hrefs mirror
           the parent's leaveTo() routes. -->
        <a
          role="menuitem"
          href="/scenarios"
          onclick={(e) => navOrNewTab(e, onNavigateScenarios)}
          class="menu-row w-full rounded-lg px-2.5 py-2 text-left text-sm text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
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
              d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6"
            />
          </svg>
          <span class="menu-label">My scenarios</span>
        </a>

        <a
          role="menuitem"
          href="/marketplace"
          onclick={(e) => navOrNewTab(e, onNavigateMarketplace)}
          class="menu-row w-full rounded-lg px-2.5 py-2 text-left text-sm text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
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
              d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 11a1 1 0 01-1 1H5a1 1 0 01-1-1L5 9z"
            />
          </svg>
          <span class="menu-label">Marketplace</span>
        </a>

        {#if !grouped}<div class="my-1.5 h-px bg-border" aria-hidden="true"></div>{/if}
      {/if}
      {#if grouped && !page}
        {#each groups as group}
          <button
            role="menuitem"
            data-group={group.id}
            onclick={() => showPage(group.id)}
            class="menu-page-row text-fg-muted"
          >
            <SettingsIcon name={group.icon} /><span>{group.label}</span><SettingsIcon
              name="right"
            />
          </button>
        {/each}
      {/if}
      {#if !grouped || page === 'files'}
        <div role="group" aria-label="Exports and AI edits" data-menu-section="files">
          <!-- File — reuse the existing export-scenario download action -->
          <button
            role="menuitem"
            onclick={() => run(onExport)}
            class="menu-row w-full rounded-lg px-2.5 py-2 text-left text-sm text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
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
                d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1M16 8l-4-4m0 0L8 8m4-4v12"
              />
            </svg>
            <span class="menu-copy">
              <span class="menu-label">Export scenario</span>
              <span class="menu-hint text-xs text-fg-muted">.cynario</span>
            </span>
          </button>

          <button
            role="menuitem"
            onclick={() => run(onExportLms)}
            class="menu-row w-full rounded-lg px-2.5 py-2 text-left text-sm text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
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
                d="M4 4h16v16H4zM8 9h8M8 13h5M8 17h3"
              />
            </svg>
            <span class="menu-copy">
              <span class="menu-label">Export for LMS…</span>
              <span class="menu-hint text-xs text-fg-muted">SCORM 1.2</span>
            </span>
          </button>

          <button
            role="menuitem"
            onclick={() => run(onExportAiEditKit)}
            data-ai-edit-kit-menu-action
            class="menu-row w-full rounded-lg px-2.5 py-2 text-left text-sm text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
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
                d="M4 7h16M7 3v4m10-4v4M6 11h12v9H6zM9 15h6"
              />
            </svg>
            <span class="menu-copy">
              <span class="menu-label">Prepare AI edit kit…</span>
              <span class="menu-hint text-xs text-fg-muted">.zip</span>
            </span>
          </button>

          <button
            role="menuitem"
            onclick={() => {
              open = false;
              onApplyAiChanges(triggerEl);
            }}
            data-ai-changes-menu-action
            class="menu-row w-full rounded-lg px-2.5 py-2 text-left text-sm text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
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
                d="M12 3v12m0 0 4-4m-4 4-4-4M5 19h14"
              />
            </svg>
            <span class="menu-label">Apply AI changes</span>
          </button>
        </div>
        {#if !grouped}<div class="my-1.5 h-px bg-border" aria-hidden="true"></div>{/if}
      {/if}
      {#if !grouped || page === 'tools'}
        <div role="group" aria-label="Tools and settings" data-menu-section="tools">
          <!-- Tools — palette, the panel toggles that left the top bar, and theme -->
          <button
            role="menuitem"
            onclick={() => run(onCommandPalette)}
            class="menu-row w-full rounded-lg px-2.5 py-2 text-left text-sm text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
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
                d="M8 9l3 3-3 3m5 0h3M4 5h16a1 1 0 011 1v12a1 1 0 01-1 1H4a1 1 0 01-1-1V6a1 1 0 011-1z"
              />
            </svg>
            <span class="menu-copy">
              <span class="menu-label">Command palette</span>
              <span class="menu-hint text-xs text-fg-muted">⌘K</span>
            </span>
          </button>

          <button
            role="menuitem"
            onclick={() => run(onToggleVariables)}
            class="menu-row w-full rounded-lg px-2.5 py-2 text-left text-sm text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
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
                d="M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4"
              />
            </svg>
            <span class="menu-label">Variables</span>
          </button>

          <button
            role="menuitem"
            onclick={() => run(onToggleSettings)}
            class="menu-row w-full rounded-lg px-2.5 py-2 text-left text-sm text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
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
                d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
              />
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
              />
            </svg>
            <span class="menu-label">Settings</span>
          </button>

          <!-- Cycle the palette in place without closing the menu -->
          <button
            role="menuitem"
            onclick={() => toggleTheme()}
            class="menu-row w-full rounded-lg px-2.5 py-2 text-left text-sm text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            {#if $appColorMode === 'dark'}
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
                  d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z"
                />
              </svg>
            {:else}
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
                  d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z"
                />
              </svg>
            {/if}
            <span class="menu-label">Use {nextThemeLabel} theme</span>
          </button>
        </div>
        {#if !grouped}<div class="my-1.5 h-px bg-border" aria-hidden="true"></div>{/if}
      {/if}
      {#if !grouped || page === 'help'}
        <div role="group" aria-label="Help and feedback" data-menu-section="help">
          <!-- Help — about / docs (real anchor, new-tab on modified click) -->
          <a
            role="menuitem"
            href="/about"
            onclick={(e) => navOrNewTab(e, () => (window.location.href = '/about'))}
            class="menu-row w-full rounded-lg px-2.5 py-2 text-left text-sm text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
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
                d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
              />
            </svg>
            <span class="menu-label">About &amp; docs</span>
          </a>

          <div
            role="group"
            aria-label="Feedback and app information"
            data-builder-app-menu-footer
            class="menu-footer mt-1.5 border-t border-border px-2.5 pb-2 pt-2 text-xs text-fg-muted"
          >
            <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
              <button
                type="button"
                role="menuitem"
                class="inline-flex min-h-11 items-center rounded text-sm hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                onclick={() => run(() => (feedbackOpen = true))}>Send feedback</button
              >
              {#each [{ form: 'bug' as const, label: 'Report a bug' }, { form: 'feature' as const, label: 'Request a feature' }] as link}
                {@const href = configReady ? resolveIssueUrl(link.form) : null}
                {#if href}
                  <a
                    role="menuitem"
                    {href}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`${link.label} (opens GitHub: issues are public; don't include sensitive Scenario content)`}
                    title="Opens GitHub: issues are public; don't include sensitive Scenario content"
                    class="inline-flex min-h-8 max-w-full items-center gap-1 rounded py-1 text-sm underline decoration-border underline-offset-4 transition-colors hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent coarse:min-h-11"
                  >
                    {link.label}
                    <svg
                      class="h-3.5 w-3.5 shrink-0"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                    >
                      <path
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        stroke-width="2"
                        d="M14 3h7v7m0-7L10 14M10 3H5a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-5"
                      />
                    </svg>
                  </a>
                {/if}
              {/each}
            </div>
            <div class="mt-2 min-w-0 space-y-1">
              <p class="menu-version select-text">Cynario {fullVersion}</p>
              <AppFreshnessStatus />
            </div>
          </div>
        </div>
      {/if}
    </div>
  {/if}
</div>

{#if feedbackOpen}
  <FeedbackDialog onClose={() => (feedbackOpen = false)} returnFocusTo={triggerEl} />
{/if}

<style>
  /* A whisper of motion on open — matches the calm, flat aesthetic. The
     transform-origin comes from the origin-* utility (top-left / bottom-left). */
  .app-menu {
    width: max-content;
    min-width: min(22rem, calc(100vw - 24px));
    max-width: min(28rem, calc(100vw - 24px));

    animation: appMenuIn 0.1s ease-out;
  }
  .menu-page-row {
    @apply grid w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-surface-2 hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent;
    grid-template-columns: 18px minmax(0, 1fr) 16px;
    min-height: 44px;
  }
  /* The icons use rem sizing; keep them inside their tracks at enlarged text sizes. */
  .menu-page-row :global(svg) {
    max-width: 100%;
    height: auto;
  }
  .menu-row {
    display: grid;
    grid-template-columns: 18px minmax(0, 1fr);
    align-items: center;
    column-gap: 12px;
    min-height: 44px;
  }
  /* Let text, rather than decorative padding, take the extra space at large font sizes. */
  .grouped {
    padding: 6px;
  }
  .grouped .menu-page-row,
  .grouped .menu-row {
    padding: 4px 8px;
  }
  .grouped .menu-footer {
    padding: 4px 8px;
  }
  @media (pointer: fine) and (min-width: 48rem) and (max-height: 45rem) {
    .menu-row {
      min-height: 36px;
    }
  }
  .menu-label {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .menu-copy {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 0 8px;
  }
  .menu-hint {
    margin-inline-start: auto;
    overflow-wrap: anywhere;
  }
  .menu-version {
    overflow-wrap: anywhere;
  }
  .menu-footer :global([data-app-freshness]) {
    font-size: inherit;
  }
  @media (prefers-reduced-motion: reduce) {
    .app-menu {
      animation: none;
    }
  }
  @keyframes appMenuIn {
    from {
      opacity: 0;
      transform: scale(0.97);
    }
    to {
      opacity: 1;
      transform: scale(1);
    }
  }
</style>
