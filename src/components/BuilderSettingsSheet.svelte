<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { currentScenario } from '@/stores/scenarioStore';
  import type { BuilderSettingsTarget } from '@/stores/lensNavStore';
  import {
    findSettingsSections,
    settingsGroups,
    settingsSections,
    type SettingsSection,
  } from '@/lib/builderSettingsSections';
  import type { SupportDocumentPosition } from '@/lib/supportDocumentEditor';
  import { unicodeCodePointLength } from '@/types/scenario';
  import BuilderSettings from './BuilderSettings.svelte';
  import FacilitationDocumentEditor from './FacilitationDocumentEditor.svelte';
  import SettingsIcon from './SettingsIcon.svelte';

  let {
    target,
    requestNonce,
    saveStatus,
    pinnedId,
    positions,
    onclose,
    onreplaytour,
    onpin,
    onactivatepinned,
  }: {
    target: BuilderSettingsTarget;
    requestNonce: number;
    saveStatus: 'saved' | 'saving' | 'error';
    pinnedId: string | null;
    positions: Map<string, SupportDocumentPosition>;
    onclose: () => void;
    onreplaytour: () => void;
    onpin: (id: string, position?: SupportDocumentPosition) => void;
    onactivatepinned: () => void;
  } = $props();

  const initialSection = () => (target.kind === 'root' ? 'appearance' : target.kind);
  let section = $state<SettingsSection>(untrack(initialSection));
  let mobileNavigation = $state(untrack(() => target.kind === 'root'));
  let query = $state('');
  let documentId = $state<string | null>(null);
  let startEditing = $state(false);
  let dialog: HTMLElement;
  let settingsMain = $state.raw<HTMLElement>();
  let sectionTitle = $state.raw<HTMLElement>();
  let searchInput = $state.raw<HTMLInputElement>();
  let editor = $state.raw<ReturnType<typeof FacilitationDocumentEditor>>();
  const matches = $derived(findSettingsSections(query));
  const selected = $derived(settingsSections.find((entry) => entry.id === section)!);
  const documents = $derived($currentScenario?.facilitation?.supportDocuments ?? []);
  const activeDocument = $derived(documents.find((doc) => doc.id === documentId));
  const otherContentLength = $derived(
    documents.reduce(
      (sum, doc) => sum + (doc.id === documentId ? 0 : unicodeCodePointLength(doc.content)),
      0
    )
  );
  const mobile = () =>
    window.innerWidth < 768 || !!window.matchMedia?.('(pointer: coarse)').matches;

  export function prepareToClose() {
    if (editor && !editor.flush()) return false;
    const position = editor?.capturePosition();
    if (position && documentId) positions.set(documentId, position);
    return true;
  }

  $effect(() => {
    void requestNonce;
    section = initialSection();
    mobileNavigation = target.kind === 'root';
    const request = target;
    void tick().then(() => {
      if (!dialog?.isConnected) return;
      const focus =
        request.kind === 'facilitation'
          ? dialog.querySelector<HTMLElement>('#scenario-facilitation-settings')
          : request.kind === 'scenario-presentation'
            ? (dialog.querySelector<HTMLElement>(`#scenario-presentation-${request.mode}`) ??
              dialog.querySelector<HTMLElement>('#scenario-presentation-settings'))
            : dialog;
      focus?.scrollIntoView?.({ block: 'nearest' });
      focus?.focus({ preventScroll: true });
    });
  });

  async function chooseSection(id: SettingsSection) {
    section = id;
    mobileNavigation = false;
    query = '';
    await tick();
    settingsMain?.scrollTo?.({ top: 0 });
    sectionTitle?.focus({ preventScroll: true });
  }

  async function openDocument(id: string, adding = false) {
    if (id === pinnedId) {
      onactivatepinned();
      return;
    }
    documentId = id;
    startEditing = adding;
    if (!adding) {
      await tick();
      editor?.focusWorkbench();
    }
  }

  async function closeDocument(position?: SupportDocumentPosition, deleted = false) {
    const id = documentId;
    if (id && deleted) positions.delete(id);
    else if (id && position) positions.set(id, position);
    documentId = null;
    await tick();
    const row = Array.from(
      dialog.querySelectorAll<HTMLElement>('[data-facilitation-document]')
    ).find((button) => button.dataset.facilitationDocument === id);
    (row ?? dialog.querySelector<HTMLElement>('[data-add-facilitation-document]'))?.focus();
  }

  function handleKey(event: KeyboardEvent) {
    if (event.defaultPrevented) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (query && !activeDocument) query = '';
      else onclose();
      return;
    }
    if (event.key === '/' && !activeDocument && !(event.target instanceof HTMLInputElement)) {
      event.preventDefault();
      if (mobile()) mobileNavigation = true;
      void tick().then(() => searchInput?.focus());
      return;
    }
    if (event.key !== 'Tab') return;
    const focusables = [
      ...dialog.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [contenteditable="true"], [tabindex]:not([tabindex="-1"])'
      ),
    ].filter((element) => {
      if (element.closest('[hidden], [inert]')) return false;
      const details = element.closest('details:not([open])');
      if (details && element !== details.querySelector('summary')) return false;
      if (mobile() && element.closest('.phone-hidden')) return false;
      // getClientRects checks responsive display rules in a real browser.
      return !dialog.getClientRects().length || !!element.getClientRects().length;
    });
    const first = focusables[0];
    const last = focusables.at(-1);
    if (
      !first ||
      !last ||
      !focusables.includes(document.activeElement as HTMLElement) ||
      (event.shiftKey ? document.activeElement === first : document.activeElement === last)
    ) {
      event.preventDefault();
      (event.shiftKey ? (last ?? dialog) : (first ?? dialog)).focus();
    }
  }
</script>

<div class="sheet-backdrop" role="presentation" onclick={onclose}>
  <div
    bind:this={dialog}
    class="settings-sheet flex min-h-0 flex-col overflow-hidden bg-surface shadow-2xl"
    data-builder-settings-sheet
    role="dialog"
    aria-modal="true"
    aria-labelledby="builder-settings-dialog-title"
    tabindex="-1"
    onclick={(event) => event.stopPropagation()}
    onkeydown={handleKey}
  >
    <h2 class="sr-only" id="builder-settings-dialog-title">Settings</h2>
    {#if activeDocument && $currentScenario}
      {#key `${$currentScenario.id}:${activeDocument.id}`}
        <FacilitationDocumentEditor
          bind:this={editor}
          document={activeDocument}
          scenarioId={$currentScenario.id}
          {otherContentLength}
          {startEditing}
          {saveStatus}
          position={positions.get(activeDocument.id)}
          onclose={closeDocument}
          onpin={$currentScenario.nodes.length
            ? (position) => onpin(activeDocument.id, position)
            : undefined}
        />
      {/key}
    {:else}
      <header class="flex min-h-14 shrink-0 items-center gap-3 border-b border-border px-4 sm:px-5">
        {#if !mobileNavigation}
          <button
            class="icon-control phone-only"
            type="button"
            title="All settings"
            aria-label="All settings"
            onclick={() => {
              mobileNavigation = true;
              void tick().then(() => searchInput?.focus());
            }}><SettingsIcon name="back" /></button
          >
        {/if}
        <span class="flex items-center gap-2 text-base font-semibold text-fg"
          ><SettingsIcon name="sliders" /> Settings</span
        >
        {#if $currentScenario}
          <span
            class="hidden w-0 flex-1 truncate border-l border-border pl-3 text-xs text-fg-muted sm:block"
            >{$currentScenario.meta.title}</span
          >
        {/if}
        <button
          type="button"
          class="icon-control ml-auto"
          aria-label="Close"
          title="Close Settings"
          onclick={onclose}><SettingsIcon name="close" class="h-5 w-5" /></button
        >
      </header>
      <div class="flex min-h-0 flex-1">
        <aside
          class="settings-navigation min-h-0 shrink-0 overflow-y-auto overscroll-contain border-r border-border px-3 pb-4 pt-4 sm:px-4"
          class:phone-hidden={!mobileNavigation}
        >
          <label
            class="flex min-h-11 items-center gap-2 rounded-lg bg-surface-2 px-3 text-fg-muted focus-within:ring-2 focus-within:ring-accent"
          >
            <SettingsIcon name="search" />
            <input
              bind:this={searchInput}
              bind:value={query}
              type="search"
              aria-label="Find a setting"
              placeholder="Find a setting"
              class="min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-fg-muted"
              onkeydown={(event) => {
                if (event.key === 'Enter' && query.trim() && matches.length) {
                  event.preventDefault();
                  void chooseSection(matches[0].id);
                }
              }}
            />
            {#if !query}<kbd class="text-xs text-fg-faint" aria-hidden="true">/</kbd>{/if}
          </label>
          <nav aria-label="Settings sections" class="mt-3">
            {#each settingsGroups as group (group)}
              {@const entries = matches.filter((entry) => entry.group === group)}
              {#if entries.length}
                <p class="mx-3 mt-3 pt-2 text-xs font-semibold text-fg-muted">{group}</p>
                <ul class="mt-1 space-y-0.5">
                  {#each entries as entry (entry.id)}
                    <li>
                      <button
                        type="button"
                        data-settings-section={entry.id}
                        class="section-choice"
                        aria-current={section === entry.id ? 'page' : undefined}
                        onclick={() => void chooseSection(entry.id)}
                        ><SettingsIcon name={entry.icon} class="h-4 w-4 shrink-0" /><span
                          >{entry.label}</span
                        ></button
                      >
                    </li>
                  {/each}
                </ul>
              {/if}
            {/each}
            {#if matches.length === 0}<p class="px-3 py-4 text-sm text-fg-muted" role="status">
                No settings match your search.
              </p>{/if}
          </nav>
        </aside>
        <main
          bind:this={settingsMain}
          class="settings-main min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain bg-inset"
          class:phone-hidden={mobileNavigation}
        >
          <div
            class="mx-auto max-w-4xl px-4 pb-[max(2rem,env(safe-area-inset-bottom))] pt-5 sm:px-8 sm:pt-8 lg:px-10"
          >
            {#if query.trim() && !matches.some((entry) => entry.id === section)}
              <p class="text-xs font-medium text-fg-muted">Settings</p>
              <h3 class="mt-2 text-2xl font-semibold text-fg">Search results</h3>
              {#if matches.length}
                <ul class="mt-4 space-y-1">
                  {#each matches as entry (entry.id)}
                    <li>
                      <button
                        type="button"
                        class="flex min-h-14 w-full items-center gap-3 rounded-lg px-3 text-left hover:bg-surface-2"
                        onclick={() => void chooseSection(entry.id)}
                      >
                        <span class="text-accent-strong"><SettingsIcon name={entry.icon} /></span>
                        <span class="flex-1"
                          ><span class="block text-sm font-medium text-fg">{entry.label}</span><span
                            class="block text-xs text-fg-muted">{entry.group}</span
                          ></span
                        >
                        <SettingsIcon name="right" />
                      </button>
                    </li>
                  {/each}
                </ul>
              {:else}
                <p class="mt-3 text-sm text-fg-muted">
                  Try another word, such as “preview” or “support documents.”
                </p>
              {/if}
            {:else}
              <div class="flex items-center gap-2 text-xs font-medium text-fg-muted">
                {selected.group}
                <SettingsIcon name="right" class="h-3 w-3" /> Settings
              </div>
              <h3
                bind:this={sectionTitle}
                tabindex="-1"
                class="mt-3 text-2xl font-semibold tracking-tight text-fg focus:outline-none sm:text-3xl"
              >
                {selected.label}
              </h3>
              <p class="mb-7 mt-2 text-sm leading-relaxed text-fg-muted">{selected.description}</p>
              {#if selected.group === 'This scenario' && !$currentScenario}
                <p class="text-sm text-fg-muted">Open a scenario to change these settings.</p>
              {:else}
                <BuilderSettings
                  {section}
                  presentationTarget={target.kind === 'scenario-presentation'
                    ? target.mode
                    : undefined}
                  onopendocument={(id, editing) => void openDocument(id, editing)}
                  onReplayTour={onreplaytour}
                />
              {/if}
            {/if}
          </div>
        </main>
      </div>
    {/if}
  </div>
</div>

<style>
  .sheet-backdrop {
    @apply fixed inset-0 z-[80] flex items-center justify-center bg-black/55;
  }
  .settings-sheet {
    width: min(72rem, calc(100vw - 4rem));
    height: min(55rem, calc(100dvh - 4rem));
    @apply rounded-2xl border border-border;
  }
  .icon-control {
    @apply inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-surface-2 hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent;
  }
  .settings-navigation {
    width: clamp(12rem, 21vw, 15rem);
  }
  .section-choice {
    @apply flex min-h-9 w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm text-fg-muted hover:bg-surface-2 hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent;
  }
  .section-choice[aria-current] {
    @apply bg-accent/10 font-medium text-accent-strong;
  }
  .phone-only {
    display: none;
  }
  @media (max-width: 767px), (pointer: coarse) {
    .settings-sheet {
      width: 100%;
      height: 100dvh;
      border: 0;
      border-radius: 0;
    }
    .settings-navigation {
      width: 100%;
      border: 0;
      padding-bottom: max(1rem, env(safe-area-inset-bottom));
    }
    .section-choice {
      min-height: 44px;
    }
    .phone-only {
      display: inline-flex;
    }
    .phone-hidden {
      display: none;
    }
  }
</style>
