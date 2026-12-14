<script lang="ts">
  import { historyStore, canUndo, canRedo } from '@/stores/historyStore';
  import { currentScenario, selectedNodeId } from '@/stores/scenarioStore';
  import { initState, buildContext } from '@/lib/runtime/playerRuntime';
  import { loadLog, rebuildStateFromLog } from '@/lib/runtime/playLog';
  import type { Operation } from '@/types/operations';

  let { onclose }: { onclose: () => void } = $props();

  let copied = $state(false);

  /**
   * The Scene you are looking at, and the values in play (owner: the panel
   * "doesn't show the current Scene STATE — it shows undo/redo history").
   *
   * "Current" is genuinely ambiguous in the builder, so rather than pick one
   * and mislabel it, both are shown when both exist:
   *   • STARTING — what a fresh run begins with (`initState`), which is the
   *     state a preview actually starts from;
   *   • SAVED RUN — where the persisted playthrough for this Scenario stands
   *     right now, present only if there IS one.
   * Computed values are evaluated through `buildContext`, the same path the
   * player reads, so the panel cannot disagree with the runtime about them.
   */
  const sceneState = $derived.by(() => {
    const scenario = $currentScenario;
    if (!scenario) return null;

    const scene = scenario.nodes.find((n) => n.id === $selectedNodeId) ?? null;
    // `buildContext` returns an EvalContext (`{ vars }`), not a bare map — the
    // same shape the player evaluates against.
    const starting = buildContext(scenario, initState(scenario)).vars;
    const log = loadLog(scenario.id);
    const saved = log ? buildContext(scenario, rebuildStateFromLog(scenario, log)).vars : null;

    const rows = [
      ...(scenario.variables ?? []).map((v) => ({
        id: v.id,
        label: v.label || v.id,
        kind: 'variable' as const,
      })),
      ...(scenario.computed ?? []).map((c) => ({
        id: c.id,
        label: c.label || c.id,
        kind: 'computed' as const,
      })),
    ].map((row) => ({
      ...row,
      starting: starting[row.id],
      saved: saved ? saved[row.id] : undefined,
    }));

    return { scene, rows, hasSaved: saved !== null };
  });

  /** Render a value the way a debugger should: unambiguously. */
  function showValue(v: unknown): string {
    if (v === undefined) return 'None';
    if (typeof v === 'string') return JSON.stringify(v);
    return String(v);
  }

  function formatOperation(op: Operation): string {
    switch (op.type) {
      case 'node:add':
        return `Add node: ${op.payload.node.data.title || op.payload.node.id}`;
      case 'node:remove':
        return `Remove node: ${op.inverse.node.data.title || op.payload.nodeId}`;
      case 'node:update':
        return `Update node: ${op.payload.nodeId}`;
      case 'node:move':
        return `Move node: ${op.payload.nodeId}`;
      case 'edge:add':
        return `Add edge: ${op.payload.edge.source} → ${op.payload.edge.target}`;
      case 'edge:remove':
        return `Remove edge: ${op.inverse.edge.source} → ${op.inverse.edge.target}`;
      case 'output:add':
        return `Add output: ${op.payload.output.label || op.payload.output.id}`;
      case 'output:remove':
        return `Remove output: ${op.inverse.output.label || op.payload.outputId}`;
      case 'output:update':
        return `Update output: ${op.payload.outputId}`;
      case 'meta:update':
        return `Update meta: ${Object.keys(op.payload.updates).join(', ')}`;
      case 'scenario:setStart':
        return `Set start node: ${op.payload.startNodeId}`;
      case 'presentation:update':
        return `Update ${op.payload.mode} presentation: ${Object.keys(op.payload.updates).join(', ')}`;
      case 'status:add':
        return `Add ending status: ${op.payload.status.name}`;
      case 'status:update':
        return `Update ending status: ${op.payload.statusId}`;
      case 'status:remove':
        return `Remove ending status: ${op.inverse.status.name}`;
      case 'facilitation:update':
        return `Update facilitation: ${Object.keys(op.payload.updates).join(', ')}`;
      case 'facilitation-document:add':
        return `Add support document: ${op.payload.document.title}`;
      case 'facilitation-document:update':
        return `Update support document: ${op.payload.documentId}`;
      case 'facilitation-document:remove':
        return `Remove support document: ${op.inverse.document.title}`;
      case 'transaction':
        return `Transaction (${op.operations.length} ops): ${op.label}`;
      default:
        return `Unknown: ${(op as Operation).type}`;
    }
  }

  function getDebugState() {
    const history = $historyStore;
    const scenario = $currentScenario;

    return {
      timestamp: new Date().toISOString(),
      undoStackSize: history.undoStack.length,
      redoStackSize: history.redoStack.length,
      undoStack: history.undoStack.map((op, i) => ({
        index: i,
        type: op.type,
        summary: formatOperation(op),
        timestamp: op.timestamp,
      })),
      redoStack: history.redoStack.map((op, i) => ({
        index: i,
        type: op.type,
        summary: formatOperation(op),
        timestamp: op.timestamp,
      })),
      scenario: scenario
        ? {
            id: scenario.id,
            title: scenario.meta.title,
            nodeCount: scenario.nodes.length,
            edgeCount: scenario.edges.length,
          }
        : null,
      // Same values the panel shows. Copy State is how this gets shared when
      // something is wrong, so it must not carry less than the screen does.
      scene: sceneState?.scene
        ? {
            id: sceneState.scene.id,
            title: sceneState.scene.data.title,
            mode: sceneState.scene.data.sceneMode ?? null,
          }
        : null,
      state: sceneState?.rows ?? [],
    };
  }

  async function copyDebugState() {
    const state = getDebugState();
    const text = JSON.stringify(state, null, 2);
    await navigator.clipboard.writeText(text);
    copied = true;
    setTimeout(() => (copied = false), 2000);
  }
</script>

<div class="debug-panel">
  <div class="header">
    <h3>Debug Panel</h3>
    <div class="actions">
      <button onclick={copyDebugState} class="copy-btn" title="Copy debug state to clipboard">
        {#if copied}
          Copied!
        {:else}
          Copy State
        {/if}
      </button>
      <button onclick={onclose} class="close-btn" title="Close (Ctrl+Shift+D)">
        <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
            d="M6 18L18 6M6 6l12 12"
          />
        </svg>
      </button>
    </div>
  </div>

  <div class="content">
    <!-- Scene state — first, because it is what the panel was missing -->
    <div class="section">
      <div class="section-header">
        Scene state{sceneState?.scene ? `: ${sceneState.scene.data.title || 'Untitled'}` : ''}
      </div>
      {#if !sceneState}
        <div class="empty">No scenario loaded</div>
      {:else if sceneState.rows.length === 0}
        <div class="empty">This scenario declares no variables or computed values</div>
      {:else}
        <div class="status-row state-head">
          <span>Value</span>
          <span>{sceneState.hasSaved ? 'Starting and saved values' : 'Starting value'}</span>
        </div>
        {#each sceneState.rows as row (row.id)}
          <div class="status-row">
            <span>
              {row.label}{#if row.kind === 'computed'}<span class="computed-tag">computed</span
                >{/if}
            </span>
            <span>
              {showValue(row.starting)}{#if sceneState.hasSaved}<span class="saved-value"
                  >{showValue(row.saved)}</span
                >{/if}
            </span>
          </div>
        {/each}
        {#if !sceneState.scene}
          <div class="empty">No Scene selected: values shown are the scenario's</div>
        {/if}
      {/if}
    </div>

    <!-- Status -->
    <div class="section">
      <div class="section-header">Status</div>
      <div class="status-row">
        <span>Can Undo:</span>
        <span class:yes={$canUndo} class:no={!$canUndo}>{$canUndo ? 'Yes' : 'No'}</span>
      </div>
      <div class="status-row">
        <span>Can Redo:</span>
        <span class:yes={$canRedo} class:no={!$canRedo}>{$canRedo ? 'Yes' : 'No'}</span>
      </div>
      <div class="status-row">
        <span>Undo Stack:</span>
        <span>{$historyStore.undoStack.length} operations</span>
      </div>
      <div class="status-row">
        <span>Redo Stack:</span>
        <span>{$historyStore.redoStack.length} operations</span>
      </div>
    </div>

    <!-- Undo Stack -->
    <div class="section">
      <div class="section-header">Undo Stack (newest first)</div>
      <div class="operation-list">
        {#if $historyStore.undoStack.length === 0}
          <div class="empty">No operations</div>
        {:else}
          {#each [...$historyStore.undoStack].reverse() as op, i}
            <div class="operation" class:latest={i === 0}>
              <span class="op-type">{op.type}</span>
              <span class="op-summary">{formatOperation(op)}</span>
            </div>
          {/each}
        {/if}
      </div>
    </div>

    <!-- Redo Stack -->
    <div class="section">
      <div class="section-header">Redo Stack</div>
      <div class="operation-list">
        {#if $historyStore.redoStack.length === 0}
          <div class="empty">No operations</div>
        {:else}
          {#each [...$historyStore.redoStack].reverse() as op}
            <div class="operation">
              <span class="op-type">{op.type}</span>
              <span class="op-summary">{formatOperation(op)}</span>
            </div>
          {/each}
        {/if}
      </div>
    </div>

    <!-- Scenario Info -->
    {#if $currentScenario}
      <div class="section">
        <div class="section-header">Current Scenario</div>
        <div class="status-row">
          <span>ID:</span>
          <span class="mono">{$currentScenario.id.slice(0, 8)}...</span>
        </div>
        <div class="status-row">
          <span>Title:</span>
          <span>{$currentScenario.meta.title}</span>
        </div>
        <div class="status-row">
          <span>Nodes:</span>
          <span>{$currentScenario.nodes.length}</span>
        </div>
        <div class="status-row">
          <span>Edges:</span>
          <span>{$currentScenario.edges.length}</span>
        </div>
      </div>
    {/if}
  </div>
</div>

<style>
  .debug-panel {
    display: flex;
    flex-direction: column;
    max-height: 500px;
    font-size: 12px;
  }

  .header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 8px 12px;
    border-bottom: 1px solid #e5e7eb;
    background: #f9fafb;
  }

  :global(.dark) .header {
    background: #1f2937;
    border-color: #374151;
  }

  .header h3 {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
    color: #374151;
  }

  :global(.dark) .header h3 {
    color: #e5e7eb;
  }

  .actions {
    display: flex;
    gap: 8px;
  }

  .copy-btn {
    padding: 4px 8px;
    font-size: 11px;
    background: #3b82f6;
    color: white;
    border: none;
    border-radius: 4px;
    cursor: pointer;
  }

  .copy-btn:hover {
    background: #2563eb;
  }

  .close-btn {
    padding: 4px;
    background: transparent;
    border: none;
    color: #6b7280;
    cursor: pointer;
  }

  .close-btn:hover {
    color: #374151;
  }

  :global(.dark) .close-btn {
    color: #9ca3af;
  }

  :global(.dark) .close-btn:hover {
    color: #e5e7eb;
  }

  .content {
    flex: 1;
    overflow-y: auto;
    padding: 8px 12px;
  }

  .section {
    margin-bottom: 12px;
  }

  .section-header {
    font-weight: 600;
    color: #6b7280;
    margin-bottom: 4px;
    text-transform: uppercase;
    font-size: 10px;
    letter-spacing: 0.5px;
  }

  :global(.dark) .section-header {
    color: #9ca3af;
  }

  .status-row {
    display: flex;
    justify-content: space-between;
    padding: 2px 0;
    color: #374151;
  }

  :global(.dark) .status-row {
    color: #e5e7eb;
  }

  .yes {
    color: #10b981;
  }

  .no {
    color: #6b7280;
  }

  .mono {
    font-family: monospace;
  }

  .operation-list {
    max-height: 120px;
    overflow-y: auto;
    border: 1px solid #e5e7eb;
    border-radius: 4px;
    background: #f9fafb;
  }

  :global(.dark) .operation-list {
    background: #111827;
    border-color: #374151;
  }

  .operation {
    padding: 4px 8px;
    border-bottom: 1px solid #e5e7eb;
    display: flex;
    gap: 8px;
    align-items: center;
  }

  :global(.dark) .operation {
    border-color: #374151;
  }

  .operation:last-child {
    border-bottom: none;
  }

  .operation.latest {
    background: #dbeafe;
  }

  :global(.dark) .operation.latest {
    background: #1e3a5f;
  }

  .op-type {
    font-family: monospace;
    font-size: 10px;
    padding: 1px 4px;
    background: #e5e7eb;
    border-radius: 2px;
    color: #374151;
    white-space: nowrap;
  }

  :global(.dark) .op-type {
    background: #374151;
    color: #e5e7eb;
  }

  .op-summary {
    color: #6b7280;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  :global(.dark) .op-summary {
    color: #9ca3af;
  }

  .state-head {
    font-size: 10px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    opacity: 0.55;
  }

  .computed-tag {
    margin-left: 6px;
    font-size: 9px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    opacity: 0.55;
  }

  /* The saved run sits beside the starting value, dimmer: it is context for
     the number on the left, not a competing headline. */
  .saved-value {
    margin-left: 8px;
    opacity: 0.7;
  }

  .empty {
    padding: 8px;
    color: #9ca3af;
    font-style: italic;
    text-align: center;
  }
</style>
