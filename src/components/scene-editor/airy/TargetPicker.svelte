<script lang="ts">
  // The routing target picker — the ONE place a choice's destination is chosen
  // (dd-2026-07-04 go-to sitting: routing lives on the EDGE, never in logic).
  // EXTRACTED verbatim from PathsLens's inline picker so the choice-scoped
  // editor's "Goes to … [change]" shortcut and the Paths lens row write through
  // the SAME store path (addEdge, preserving the choice's guard/effects across a
  // re-target). No routing logic is duplicated: this component owns the dropdown
  // markup + the two mutations (setTarget, createTargetNode); each caller keeps
  // its own trigger affordance and open/close state.
  import { v4 as uuidv4 } from 'uuid';
  import {
    currentScenario,
    addEdge as addScenarioEdge,
    addNode as addScenarioNode,
  } from '@/stores/scenarioStore';
  import { startTransaction, commitTransaction } from '@/stores/historyStore';
  import { PATH_LABELS } from '@/stores/settingsStore';
  import { getChoice, type Output, type ScenarioNode } from '@/types/scenario';

  let {
    nodeId,
    output,
    idx = 0,
    onclose,
  }: {
    nodeId: string;
    /** The choice whose destination this picks (id for the edge, label for a new Scene). */
    output: Output;
    /** Row index — only offsets a freshly created Scene's canvas position. */
    idx?: number;
    /** Close the picker (a pick, a New-scene, Esc, or the × all call this). */
    onclose?: () => void;
  } = $props();

  const scenario = $derived($currentScenario);
  const node = $derived(scenario?.nodes.find((n) => n.id === nodeId));
  const labels = PATH_LABELS;
  const otherNodes = $derived((scenario?.nodes ?? []).filter((n) => n.id !== nodeId));

  function edgeFor(outputId: string) {
    return scenario ? (getChoice(scenario, nodeId, outputId).edge ?? null) : null;
  }
  function setTarget(targetId: string) {
    const existing = edgeFor(output.id);
    if (existing?.target === targetId) {
      onclose?.();
      return;
    }
    addScenarioEdge({
      id: uuidv4(),
      source: nodeId,
      sourceHandle: output.id,
      target: targetId,
      data: existing?.data, // keep the choice's guard / effects across a re-target
    });
    onclose?.();
  }
  function createTargetNode() {
    if (!node) return;
    const newNode: ScenarioNode = {
      id: uuidv4(),
      type: 'node',
      position: { x: node.position.x + 340, y: node.position.y + idx * 150 },
      data: { title: output.label?.trim() || 'New scene', content: '' },
    };
    // One author gesture ("New scene") = node:add + edge:add — collapse to ONE
    // undo step (ComputedEditor precedent).
    startTransaction('New scene');
    addScenarioNode(newNode);
    setTarget(newNode.id);
    commitTransaction();
  }
</script>

<!-- Esc backs out of the picker without changing where the path goes -->
<svelte:window
  onkeydown={(e) => {
    if (e.key === 'Escape') onclose?.();
  }}
/>

<div class="ml-1 mt-2 overflow-hidden rounded-lg border border-border bg-surface">
  <div class="flex items-center gap-2 px-3 py-1.5">
    <p class="flex-1 text-[11px] text-fg-faint">
      Connect this {labels.pathLower} to…
    </p>
    <!-- back out of the picker without changing where the path goes -->
    <button
      type="button"
      onclick={() => onclose?.()}
      class="-mr-1 flex-none rounded-md p-0.5 text-fg-faint transition hover:text-fg"
      title="Cancel"
      aria-label="Cancel re-target"
    >
      <svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor">
        <path stroke-linecap="round" stroke-linejoin="round" d="M6 6l12 12M18 6L6 18" />
      </svg>
    </button>
  </div>
  {#each otherNodes as cand (cand.id)}
    <button
      type="button"
      onclick={() => setTarget(cand.id)}
      class="block w-full truncate px-3 py-1.5 text-left text-[13px] text-fg hover:bg-inset"
      >{cand.data.title || 'Untitled'}</button
    >
  {/each}
  <button
    type="button"
    onclick={() => createTargetNode()}
    class="flex w-full items-center gap-1.5 border-t border-border px-3 py-1.5 text-left text-[13px] font-medium text-accent hover:bg-inset"
  >
    <svg class="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor">
      <path stroke-linecap="round" stroke-linejoin="round" d="M12 5v14M5 12h14" />
    </svg>
    New scene{output.label ? `: “${output.label}”` : ''}
  </button>
</div>
