<script lang="ts">
  // SUPERSEDED (dd-2026-07-12 mobile beginning-page design review) — no
  // longer imported by ScenarioBuilder.svelte, which now renders
  // `MobileShell.svelte` for `mobileMode: 'lite'`. Kept in the tree
  // unmodified (not deleted) for rollback/reference during the owner's
  // A/B review; the lead removes this file once a direction is picked and
  // shipped. See MobileShell.svelte + mobile/MobileLanding{Notebook,Cards,
  // Outline}.svelte for the replacement.
  //
  // The Lightweight reader — mobile arc Wave 1 (dd-2026-07-11 §1a). "The reader
  // with a pencil": play/review the CURRENT scenario through the real
  // <ScenarioPlayer/> (no new session engine — the exact same component the
  // standalone /player route uses, live-bound to `currentScenario` via its
  // `liveScenario` prop) plus a thin inline-edit layer: tap the pencil FAB to
  // open a bottom sheet that edits the current scene's prose (the same
  // CodeMirrorEditor the Scene editor uses) and its choice labels, through the
  // SAME store actions (`updateNodeData` / `updateOutput`) the desktop lens
  // rail uses (PathsLens's `patchOutput` pattern). No canvas, no lens rail, no
  // video authoring — those stay behind "Full editor".
  import { currentScenario, updateNodeData, updateOutput, save } from '@/stores/scenarioStore';
  import { updateSetting } from '@/stores/settingsStore';
  import { getNodeOutputs, type Output } from '@/types/scenario';
  import ScenarioPlayer from './ScenarioPlayer.svelte';
  import CodeMirrorEditor from './CodeMirrorEditor.svelte';

  // The node <ScenarioPlayer> is currently displaying — reported live via
  // onNodeChange so we know what the edit sheet should open without reaching
  // into the player's private session state.
  let currentNodeId = $state<string | null>(null);
  const node = $derived($currentScenario?.nodes.find((n) => n.id === currentNodeId) ?? null);
  const outputs = $derived<Output[]>(node ? getNodeOutputs(node) : []);

  let editOpen = $state(false);
  let draftContent = $state('');
  let draftLabels = $state<Record<string, string>>({});

  function openEdit() {
    if (!node) return;
    draftContent = node.data.content ?? '';
    const seed: Record<string, string> = {};
    for (const o of outputs) seed[o.id] = o.label ?? '';
    draftLabels = seed;
    editOpen = true;
  }

  function closeEdit() {
    editOpen = false;
  }

  function saveEdit() {
    if (!node) return;
    if (draftContent !== (node.data.content ?? '')) {
      updateNodeData(node.id, { content: draftContent });
    }
    for (const o of outputs) {
      const next = draftLabels[o.id];
      if (next !== undefined && next !== (o.label ?? '')) {
        updateOutput(node.id, o.id, { label: next });
      }
    }
    // Belt-and-suspenders: the Builder's own autosave effect (script-level,
    // always running) debounce-persists within 800ms; saving explicitly here
    // makes the edit durable immediately, matching "Save" elsewhere in the app.
    save();
    closeEdit();
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') closeEdit();
  }
</script>

<svelte:window onkeydown={editOpen ? onKeydown : undefined} />

<div class="flex h-full flex-col">
  <!-- Mode-switch header — the one-tap affordance back to Full authoring
       (§1c), always visible, never behind a reveal (§4). -->
  <header
    class="flex min-h-[52px] items-center justify-between gap-3 border-b border-border bg-surface px-4 py-2"
  >
    <span class="min-w-0 truncate text-sm font-medium text-fg-muted">
      {$currentScenario?.meta.title ?? 'Lightweight reader'}
    </span>
    <button
      type="button"
      onclick={() => updateSetting('mobileMode', 'full')}
      class="flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg border border-border-strong px-3 text-sm font-medium text-fg-muted hover:bg-surface-2 active:bg-surface-2"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-4 w-4">
        <path stroke-linecap="round" stroke-linejoin="round" d="M4 6h16M4 12h16M4 18h16" />
      </svg>
      Full editor
    </button>
  </header>

  <!-- Body: the real player, live-bound so a saved edit reflects with no
       remount. Gated on `$currentScenario` being ready so it never races the
       Builder's own onMount load (no reliance on child/parent onMount order). -->
  <div class="relative min-h-0 flex-1 overflow-y-auto">
    {#if $currentScenario}
      <ScenarioPlayer liveScenario={$currentScenario} onNodeChange={(id) => (currentNodeId = id)} />
    {:else}
      <div class="flex h-full items-center justify-center">
        <div class="animate-pulse text-fg-faint">Loading…</div>
      </div>
    {/if}

    <!-- Edit FAB — always-visible, ≥44px (§4: essential controls never behind
         a reveal). Disabled (not hidden) while no scene is loaded yet. -->
    <button
      type="button"
      aria-label="Edit this scene"
      title="Edit this scene"
      onclick={openEdit}
      disabled={!node}
      class="fixed bottom-6 right-4 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-accent text-accent-fg shadow-lg transition-opacity hover:bg-accent-strong active:bg-accent-strong disabled:pointer-events-none disabled:opacity-40"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-6 w-6">
        <path
          stroke-linecap="round"
          stroke-linejoin="round"
          d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"
        />
      </svg>
    </button>
  </div>
</div>

{#if editOpen && node}
  <!-- Edit sheet — bottom-anchored on coarse, centered on `fine:` (the same
       overlay/sheet pattern as ExportBundleSheet.svelte). -->
  <div
    class="fixed inset-0 z-[80] flex items-end justify-center overflow-y-auto bg-canvas/70 p-0 backdrop-blur-sm fine:items-center fine:p-6"
    role="dialog"
    aria-modal="true"
    aria-label="Edit this scene"
  >
    <button
      type="button"
      class="absolute inset-0 cursor-default"
      aria-label="Close"
      onclick={closeEdit}
    ></button>

    <div
      class="relative z-[81] flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-2xl border border-border-strong bg-surface shadow-2xl fine:max-w-lg fine:rounded-2xl"
    >
      <header class="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
        <h2 class="text-base font-semibold text-fg">Edit scene</h2>
        <button
          type="button"
          aria-label="Close"
          onclick={closeEdit}
          class="flex h-11 w-11 items-center justify-center rounded-full text-fg-faint hover:bg-surface-2 hover:text-fg"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            class="h-5 w-5"
          >
            <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </header>

      <div class="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        <label class="mb-1.5 block text-sm font-medium text-fg" for="lite-edit-content"
          >Scene text</label
        >
        <div class="mb-5 rounded-lg border border-border-strong">
          <CodeMirrorEditor
            value={draftContent}
            onchange={(v) => (draftContent = v)}
            placeholder="What happens in this scene…"
            class="min-h-[8rem]"
          />
        </div>

        {#if outputs.length > 0}
          <span class="mb-1.5 block text-sm font-medium text-fg">Choice labels</span>
          <div class="flex flex-col gap-2">
            {#each outputs as output (output.id)}
              <input
                value={draftLabels[output.id] ?? ''}
                oninput={(e) =>
                  (draftLabels = {
                    ...draftLabels,
                    [output.id]: (e.target as HTMLInputElement).value,
                  })}
                placeholder="Choice label…"
                aria-label="Choice label"
                class="min-h-[44px] w-full rounded-lg border border-border-strong bg-inset px-3 text-sm text-fg placeholder:text-fg-faint focus:outline-none focus:ring-2 focus:ring-accent"
              />
            {/each}
          </div>
        {/if}
      </div>

      <footer class="flex items-center justify-end gap-2 border-t border-border px-5 py-3">
        <button
          type="button"
          onclick={closeEdit}
          class="min-h-[44px] rounded-lg px-4 text-sm font-medium text-fg-muted hover:bg-surface-2"
        >
          Cancel
        </button>
        <button
          type="button"
          onclick={saveEdit}
          class="min-h-[44px] rounded-lg bg-accent px-4 text-sm font-medium text-accent-fg hover:bg-accent-strong"
        >
          Save
        </button>
      </footer>
    </div>
  </div>
{/if}
