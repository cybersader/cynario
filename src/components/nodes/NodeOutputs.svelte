<script lang="ts">
  import { Handle, Position } from '@xyflow/svelte';
  import type { Output, NodeData } from '@/types/scenario';
  import { getNodeOutputs } from '@/types/scenario';
  import { settings } from '@/stores/settingsStore';
  import { connectionState, startConnection } from '@/stores/connectionStore';
  import { sourceHandlePosition, useOutputColumnAnatomy } from '@/lib/nodeGeometry';

  interface Props {
    data: NodeData;
    nodeId: string;
    handleColor?: string;
    showLabels?: boolean;
    maxVisible?: number;
  }

  let {
    data,
    nodeId,
    handleColor = '#6b7280',
    showLabels: _showLabels = true,
    maxVisible = 4,
  }: Props = $props();

  // Get outputs (handles legacy choices conversion)
  const outputs = $derived(
    getNodeOutputs({ id: '', type: 'decision', position: { x: 0, y: 0 }, data })
  );

  let isExpanded = $state(false);
  const visibleOutputs = $derived(isExpanded ? outputs : outputs.slice(0, maxVisible));
  const hiddenCount = $derived(Math.max(0, outputs.length - maxVisible));

  // LR keeps the direction-aware right-column anatomy; both directions use the
  // same click-to-connect interaction and hidden Svelte Flow source handles.
  const isLRAnatomy = $derived(useOutputColumnAnatomy($settings.layoutDirection));
  const sourcePosition = $derived(sourceHandlePosition($settings.layoutDirection));

  function handleOutputClick(event: MouseEvent, output: Output) {
    // MID-CONNECTION this click is NOT ours (owner-reported dead click,
    // 2026-08-10): swallowing it silently RE-ARMED the connection from THIS
    // pill — with an identical banner label, so it read as "nothing happened"
    // and the intended edge was never written. Same rule as the card's
    // "+ path" affordance: while connecting, let the click bubble to the
    // node's own handler, which completes the connection like any other spot
    // on the card.
    if ($connectionState.isConnecting) return;
    event.stopPropagation();
    event.preventDefault();
    startConnection(nodeId, output.id, output.label || 'Unnamed');
  }

  function toggleExpanded(event: MouseEvent) {
    event.stopPropagation();
    event.preventDefault();
    isExpanded = !isExpanded;
  }
</script>

{#if outputs.length > 0}
  <div class="node-outputs" class:lr-mode={isLRAnatomy}>
    {#if isLRAnatomy}
      <div class="lr-outputs-container">
        {#each visibleOutputs as output (output.id)}
          <button
            class="lr-output-row"
            class:connecting={$connectionState.isConnecting &&
              $connectionState.sourceOutputId === output.id}
            style="--handle-color: {handleColor};"
            onclick={(e) => handleOutputClick(e, output)}
            title="Click to start connection from '{output.label || 'Unnamed'}'"
          >
            <span class="lr-output-label" title={output.label || 'Unnamed'}>
              {output.label || 'Unnamed'}
            </span>
            <Handle
              type="source"
              position={sourcePosition}
              id={output.id}
              style="opacity: 0; pointer-events: none; width: 1px; height: 1px;"
            />
          </button>
        {/each}
        {#if hiddenCount > 0 && !isExpanded}
          <button
            class="lr-output-more"
            onclick={toggleExpanded}
            title="Show {hiddenCount} more outputs"
          >
            +{hiddenCount} more
          </button>
        {:else if isExpanded && outputs.length > maxVisible}
          <button class="lr-output-more" onclick={toggleExpanded} title="Show less">
            Show less
          </button>
        {/if}
      </div>
    {:else}
      <div class="outputs-container">
        {#each visibleOutputs as output (output.id)}
          <button
            class="output-pill"
            class:connecting={$connectionState.isConnecting &&
              $connectionState.sourceOutputId === output.id}
            style="--handle-color: {handleColor};"
            onclick={(e) => handleOutputClick(e, output)}
            title="Click to start connection from '{output.label || 'Unnamed'}'"
          >
            <span class="output-label">
              {output.label || 'Unnamed'}
            </span>
            <svg class="connect-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1"
              />
            </svg>
            <Handle
              type="source"
              position={Position.Bottom}
              id={output.id}
              style="opacity: 0; pointer-events: none; width: 1px; height: 1px;"
            />
          </button>
        {/each}
        {#if hiddenCount > 0 && !isExpanded}
          <button
            class="output-more"
            onclick={toggleExpanded}
            title="Show {hiddenCount} more outputs"
          >
            +{hiddenCount}
          </button>
        {:else if isExpanded && outputs.length > maxVisible}
          <button class="output-more" onclick={toggleExpanded} title="Show less">▲</button>
        {/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  .node-outputs {
    position: relative;
  }

  .node-outputs.lr-mode {
    position: relative;
  }

  .lr-outputs-container {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 6px 8px;
    background: rgb(var(--surface-2));
    border-top: 1px solid rgb(var(--border));
  }

  .lr-output-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    width: 100%;
    background: rgb(var(--surface));
    border: 1px solid var(--handle-color, #6b7280);
    border-radius: 4px 12px 12px 4px;
    padding: 2px 4px 2px 8px;
    font-size: 10px;
    cursor: pointer;
    font-family: inherit;
    transition: all 0.15s ease;
  }

  @media (hover: hover) and (pointer: fine) {
    .lr-output-row:hover {
      transform: translateX(2px);
      background: rgb(var(--accent) / 0.1);
      border-color: rgb(var(--accent));
      box-shadow: 0 2px 4px rgba(0, 0, 0, 0.15);
    }
  }

  .lr-output-row.connecting {
    background: rgb(var(--accent) / 0.2);
    border-color: rgb(var(--accent-strong));
    box-shadow: 0 0 0 3px rgb(var(--accent) / 0.4);
    animation: pulse 1s infinite;
  }

  .lr-output-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: rgb(var(--fg-muted));
    text-align: left;
  }

  .lr-output-more {
    font-size: 9px;
    color: rgb(var(--fg-muted));
    padding: 2px 8px;
    background: transparent;
    border: none;
    cursor: pointer;
    text-align: left;
  }

  @media (hover: hover) and (pointer: fine) {
    .lr-output-more:hover {
      color: rgb(var(--accent-strong));
      text-decoration: underline;
    }
  }

  .outputs-container {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding: 6px 8px;
    background: rgb(var(--surface-2));
    border-top: 1px solid rgb(var(--border));
  }

  .output-pill {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    background: rgb(var(--surface));
    border: 1px solid var(--handle-color, #6b7280);
    border-radius: 12px;
    font-size: 10px;
    max-width: 100px;
    cursor: pointer;
    font-family: inherit;
    transition: all 0.15s ease;
  }

  @media (hover: hover) and (pointer: fine) {
    .output-pill:hover {
      background: rgb(var(--accent) / 0.1);
      border-color: rgb(var(--accent));
      transform: scale(1.05);
    }
  }

  .output-pill.connecting {
    background: rgb(var(--accent) / 0.2);
    border-color: rgb(var(--accent-strong));
    box-shadow: 0 0 0 3px rgb(var(--accent) / 0.4);
    animation: pulse 1s infinite;
    transform: scale(1.1);
  }

  @keyframes pulse {
    0%,
    100% {
      opacity: 1;
      box-shadow: 0 0 0 3px rgb(var(--accent) / 0.4);
    }
    50% {
      opacity: 0.8;
      box-shadow: 0 0 0 5px rgb(var(--accent) / 0.2);
    }
  }

  .connect-icon {
    width: 12px;
    height: 12px;
    color: rgb(var(--fg-muted));
    flex-shrink: 0;
  }

  @media (hover: hover) and (pointer: fine) {
    .output-pill:hover .connect-icon {
      color: rgb(var(--accent-strong));
    }
  }

  .output-pill.connecting .connect-icon {
    color: rgb(var(--accent-strong));
  }

  .output-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: rgb(var(--fg-muted));
  }

  .output-more {
    display: flex;
    align-items: center;
    padding: 2px 8px;
    font-size: 10px;
    color: rgb(var(--fg-muted));
    background: rgb(var(--surface));
    border: 1px solid transparent;
    border-radius: 12px;
    cursor: pointer;
    transition: all 0.15s ease;
  }

  @media (hover: hover) and (pointer: fine) {
    .output-more:hover {
      background: rgb(var(--surface-2));
      border-color: rgb(var(--border-strong));
      color: rgb(var(--fg-muted));
    }
  }
</style>
