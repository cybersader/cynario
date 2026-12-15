<script lang="ts">
  import { onDestroy } from 'svelte';
  import { Handle, useStore } from '@xyflow/svelte';
  import { XYHandle } from '@xyflow/system';
  import type { NodeData, NodeType, VisualPreset } from '@/types/scenario';
  import { getNodeOutputs, getStartNode, inferVisualPreset } from '@/types/scenario';
  import { isPlayTerminal } from '@/lib/runtime/resultSummary';
  import { outcomePresentation } from '@/lib/outcomePresentation';
  import { markerPlainText } from '@/lib/markup/choiceMarkers';
  import { currentScenario, addPlacedChoice } from '@/stores/scenarioStore';
  import {
    connectionState,
    startConnection,
    isValidConnectionTarget,
  } from '@/stores/connectionStore';
  import { settings, PATH_LABELS } from '@/stores/settingsStore';
  import { sourceHandlePosition, targetHandlePosition } from '@/lib/nodeGeometry';
  import { ADD_OUTPUT_HANDLE, isValidCanvasConnection } from '@/lib/canvasConnections';
  import NodeOutputs from './NodeOutputs.svelte';
  import OutcomeIndicator from '../OutcomeIndicator.svelte';

  interface Props {
    id: string;
    type?: string;
    data: NodeData;
    selected?: boolean;
  }

  let { id, type = 'node', data, selected = false }: Props = $props();

  const flow = useStore();
  const connectionActive = $derived($connectionState.isConnecting || flow.connection?.inProgress);
  const validConnectionTarget = $derived.by(() => {
    if ($connectionState.isConnecting) {
      return isValidConnectionTarget(
        $connectionState,
        id,
        $currentScenario ? getStartNode($currentScenario)?.id : undefined
      );
    }
    const connection = flow.connection;
    if (!connection?.inProgress) return false;
    const from = connection.fromHandle;
    // Only the + path adapter supports dropping on the whole card. Other
    // handle drags keep the engine's exact handle-level validity instead.
    if (from.type === 'source' && from.id === ADD_OUTPUT_HANDLE) {
      return isValidCanvasConnection({ source: from.nodeId, sourceHandle: from.id, target: id });
    }
    return connection.isValid === true && connection.toNode?.id === id;
  });

  const scenarioNode = $derived({
    id,
    type: type as NodeType,
    position: { x: 0, y: 0 },
    data,
  });

  const preset = $derived<VisualPreset>(
    $currentScenario ? inferVisualPreset(scenarioNode, $currentScenario) : 'generic'
  );

  const outputs = $derived(getNodeOutputs(scenarioNode));
  const isEntry = $derived(preset === 'start');
  const isTerminal = $derived(outputs.length === 0);
  const isCompletion = $derived(
    $currentScenario ? isPlayTerminal($currentScenario, id) : isTerminal
  );
  // The card shows a PREVIEW, not a render — printing `data.content` verbatim
  // leaked placement syntax like `[New path](choice:5d648b90-…)` onto the canvas.
  const contentPreview = $derived(markerPlainText(data.content ?? '').trim());

  const outcomeMeta = $derived(
    data.outcome
      ? outcomePresentation({ terminalOutcome: data.outcome, statuses: $currentScenario?.statuses })
      : isCompletion
        ? outcomePresentation()
        : null
  );

  // Existing click-to-connect handles stay hidden. The labeled add-path target
  // creates on click, or only on a successful drop when dragged.

  // Direction-aware target handle (dd-2026-07-11 canvas-layout §3a): LR flows
  // west→east, so the input handle moves from the top edge to the west edge,
  // in lockstep with NodeOutputs' east-side outputs — otherwise every edge
  // U-turns. TB keeps the top handle unchanged.
  const targetPosition = $derived(targetHandlePosition($settings.layoutDirection));
  const sourcePosition = $derived(sourceHandlePosition($settings.layoutDirection));

  // Graph roles are independent of authored scenario colors.
  const THEMES: Record<
    VisualPreset,
    { header: string; border: string; handle: string; selectedBorder: string }
  > = {
    start: {
      header: 'rgb(var(--graph-start))',
      border: '#a855f7',
      handle: '#a855f7',
      selectedBorder: '#7c3aed',
    },
    decision: {
      header: 'rgb(var(--graph-decision))',
      border: '#3b82f6',
      handle: '#3b82f6',
      selectedBorder: '#2563eb',
    },
    passthrough: {
      header: 'rgb(var(--graph-neutral))',
      border: '#64748b',
      handle: '#64748b',
      selectedBorder: '#475569',
    },
    success: {
      header: 'rgb(var(--graph-success))',
      border: '#22c55e',
      handle: '#22c55e',
      selectedBorder: '#16a34a',
    },
    failure: {
      header: 'rgb(var(--graph-failure))',
      border: '#ef4444',
      handle: '#ef4444',
      selectedBorder: '#dc2626',
    },
    neutral: {
      header: 'rgb(var(--graph-neutral))',
      border: '#6b7280',
      handle: '#6b7280',
      selectedBorder: '#4b5563',
    },
    terminal: {
      header: 'rgb(var(--graph-neutral))',
      border: '#6b7280',
      handle: '#6b7280',
      selectedBorder: '#4b5563',
    },
    generic: {
      header: 'rgb(var(--graph-neutral))',
      border: '#94a3b8',
      handle: '#94a3b8',
      selectedBorder: '#64748b',
    },
  };

  const theme = $derived(THEMES[preset]);

  // Icon path per preset (heroicons outline, 24x24)
  const ICONS: Record<VisualPreset, string> = {
    start:
      'M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z M21 12a9 9 0 11-18 0 9 9 0 0118 0z',
    decision:
      'M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z',
    passthrough: 'M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z',
    success: 'M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z',
    failure: 'M10 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2m7-2a9 9 0 11-18 0 9 9 0 0118 0z',
    neutral: 'M5 13l4 4L19 7',
    terminal:
      'M21 12a9 9 0 11-18 0 9 9 0 0118 0z M9 10a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1h-4a1 1 0 01-1-1v-4z',
    generic: 'M4 6a2 2 0 012-2h12a2 2 0 012 2v12a2 2 0 01-2 2H6a2 2 0 01-2-2V6z',
  };

  const iconPath = $derived(ICONS[preset]);

  // ── "+ path" — the canvas add-path affordance ───────────────────────────────
  // Click creates an output and immediately arms click-to-connect. Drag uses
  // Svelte Flow's connection engine without writing until a valid drop.
  //
  // Routes through the SAME store transaction the Paths lens uses
  // (SceneSource.addPathPlaced → addPlacedChoice): the output AND its
  // `[label](choice:id)` marker land together as ONE undoable operation, so the
  // path is tied into the Scene's prose instead of arriving unplaced. There's no
  // live editor on the canvas, so placement is the committed content with a null
  // caret — the marker appends at the end (SceneSource's own fallback shape).
  let draggingPath = $state(false);
  let suppressPathClick = false;
  let cancelPathGesture: (() => void) | undefined;
  onDestroy(() => cancelPathGesture?.());

  function beginPathGesture(event: MouseEvent | TouchEvent, flow: ReturnType<typeof useStore>) {
    // The native button fills the Handle. Do not also run Handle's default
    // mousedown/touchstart listener; only its threshold differs from this one.
    event.stopPropagation();
    if ('button' in event && event.button !== 0) return;
    if ('touches' in event && event.touches.length !== 1) return;
    cancelPathGesture?.();
    suppressPathClick = false;
    if ($connectionState.isConnecting) return;
    const button = event.currentTarget as HTMLButtonElement;
    const handle = button.closest<HTMLElement>('.svelte-flow__handle')!;
    const doc = button.ownerDocument;
    const listeners = new AbortController();
    let canceled = false;
    let ended = false;
    let pointerReleased = false;
    const finish = () => {
      ended = true;
      draggingPath = false;
      listeners.abort();
      cancelPathGesture = undefined;
    };
    const cancel = () => {
      if (ended) return;
      canceled = true;
      suppressPathClick = true;
      // XYHandle owns document mouse/touch listeners. Ending through its own
      // machinery removes them and stops auto-pan; canceled callbacks cannot write.
      doc.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      finish();
    };
    cancelPathGesture = cancel;
    for (const name of ['pointercancel', 'touchcancel']) {
      doc.addEventListener(name, cancel, { capture: true, signal: listeners.signal });
    }
    doc.addEventListener(
      'pointerup',
      () => {
        pointerReleased = true;
      },
      { capture: true, signal: listeners.signal }
    );
    doc.addEventListener(
      'lostpointercapture',
      () => {
        // Touch releases its implicit capture after pointerup but before touchend.
        // That ordinary release must still reach XYHandle's commit/cleanup path.
        if (!pointerReleased) cancel();
      },
      { capture: true, signal: listeners.signal }
    );
    doc.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape') cancel();
      },
      { capture: true, signal: listeners.signal }
    );
    doc.defaultView?.addEventListener('blur', cancel, { signal: listeners.signal });

    XYHandle.onPointerDown(event, {
      handleId: ADD_OUTPUT_HANDLE,
      nodeId: id,
      isTarget: false,
      handleDomNode: handle,
      domNode: flow.domNode,
      nodeLookup: flow.nodeLookup,
      connectionMode: flow.connectionMode,
      connectionRadius: flow.connectionRadius,
      lib: 'svelte',
      flowId: flow.flowId,
      autoPanOnConnect: flow.autoPanOnConnect,
      autoPanSpeed: flow.autoPanSpeed,
      panBy: flow.panBy,
      updateConnection: flow.updateConnection,
      cancelConnection: flow.cancelConnection,
      isValidConnection: flow.isValidConnection,
      getTransform: () => [flow.viewport.x, flow.viewport.y, flow.viewport.zoom],
      getFromHandle: () => flow.connection.fromHandle,
      // Up to 4 CSS pixels is ordinary press jitter, in either orientation.
      dragThreshold: 4,
      onConnectStart: (e, params) => {
        draggingPath = true;
        suppressPathClick = true;
        flow.onconnectstart?.(e, params);
      },
      onConnect: (connection) => {
        if (canceled) return;
        const edge = flow.onbeforeconnect ? flow.onbeforeconnect(connection) : connection;
        if (!edge) return;
        flow.addEdge(edge);
        flow.onconnect?.(connection);
      },
      onConnectEnd: (e, state) => {
        if (!canceled) flow.onconnectend?.(e, state);
      },
    });
    // Register after XYHandle so its final callbacks run before our cleanup.
    doc.addEventListener('mouseup', finish, { signal: listeners.signal });
    doc.addEventListener(
      'touchend',
      (e) => {
        if (e.touches.length === 0) finish();
      },
      { signal: listeners.signal }
    );
  }

  function addPath(event: MouseEvent) {
    // MID-CONNECTION, the whole card is a connect target: click-to-connect
    // completes on the node's own click handler. Swallowing the event here would
    // strand the connection (no edge, banner still up) AND silently write a stray
    // path into this Scene. So while connecting, this click is NOT ours — let it
    // bubble and complete the connection like any other spot on the card.
    if ($connectionState.isConnecting) return;
    // Pointer clicks after a drag stay suppressed until the next press. Native
    // keyboard/assistive activation has detail 0 and remains usable immediately.
    if (suppressPathClick && event.detail !== 0) {
      event.stopPropagation();
      event.preventDefault();
      return;
    }

    event.stopPropagation(); // never let it reach the node's click/dbl-click
    event.preventDefault();
    const live = $currentScenario?.nodes.find((n) => n.id === id);
    if (!live) return; // fail-closed: no home to place into
    const output = addPlacedChoice(
      id,
      { type: 'button', label: `New ${PATH_LABELS.pathLower}` },
      { content: live.data.content ?? '', at: null }
    );
    startConnection(id, output.id, output.label || PATH_LABELS.path);
  }

  const fallbackTitle = $derived(
    preset === 'start'
      ? 'Start'
      : preset === 'decision'
        ? 'Decision'
        : preset === 'success' || preset === 'failure' || preset === 'neutral'
          ? 'Outcome'
          : 'Node'
  );
</script>

<div
  class="unified-node rounded-lg border-2 shadow-md min-w-[180px] max-w-[280px] overflow-hidden transition-[border-color,box-shadow]"
  class:selected
  class:connection-active={connectionActive}
  class:valid-connection-target={validConnectionTarget}
  style="border-color: {selected ? theme.selectedBorder : theme.border};"
  data-tour={isEntry ? 'start-node' : undefined}
>
  <!-- Every non-entry node remains an edge target. Its hidden handle anchors
       edges; clicks and + handle drops can target any part of the card. -->
  {#if !isEntry}
    <Handle
      type="target"
      position={targetPosition}
      style="opacity: 0; pointer-events: none; width: 1px; height: 1px;"
    />
  {/if}

  <!-- Header -->
  <div class="node-header px-3 py-2 flex items-center gap-2" style:background={theme.header}>
    <svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d={iconPath} />
    </svg>
    <span class="font-medium text-sm truncate min-w-0">{data.title || fallbackTitle}</span>
    {#if outcomeMeta}
      <!-- dense: the label truncates (or wraps) inside the node instead of
           overflowing its right edge on long wording like "Unsuccessful outcome".
           Wrap mode drops min-w-0 so the chip keeps its longest word whole and the
           title (truncate) gives up space first. -->
      <span
        class="ml-auto flex justify-end {$settings.chipOverflowMode === 'wrap'
          ? 'max-w-[60%]'
          : 'min-w-0 max-w-[52%]'}"
        ><OutcomeIndicator
          presentation={outcomeMeta}
          variant="inverse"
          dense
          overflowMode={$settings.chipOverflowMode === 'wrap' ? 'wrap' : 'middle'}
        /></span
      >
    {:else if isEntry}
      <span class="ml-auto text-xs px-1.5 py-0.5 rounded bg-black/15">Entry</span>
    {/if}
  </div>

  <!-- Content -->
  <div class="bg-surface px-3 py-2">
    {#if contentPreview}
      <p class="text-xs text-fg-muted line-clamp-2">{contentPreview}</p>
    {:else}
      <p class="text-xs text-fg-faint italic">No content</p>
    {/if}

    <!-- Score display -->
    {#if data.outcome?.score !== undefined}
      <div class="mt-2 pt-2 border-t border-gray-100 dark:border-gray-700">
        <div class="flex items-center gap-2">
          <span class="text-xs text-fg-muted">Score:</span>
          <span class="text-xs font-medium text-fg">
            {data.outcome.score}
          </span>
        </div>
      </div>
    {/if}

    <!-- Add-path affordance: quiet, right-aligned, always in the same spot
         (with or without outputs) so it never jumps as the card grows.
         `nodrag` is Svelte Flow's noDragClassName — pressing here starts no node
         drag, so the button can't fire mid-drag. -->
    <div class="mt-1 flex items-center justify-end gap-1">
      <Handle
        type="source"
        id={ADD_OUTPUT_HANDLE}
        position={sourcePosition}
        isConnectableStart={!$connectionState.isConnecting}
        isConnectableEnd={false}
        class="add-output-handle"
        data-testid="node-add-output-handle"
        role="presentation"
        aria-label={undefined}
        tabindex={undefined}
        onclick={undefined}
        style="position: relative; inset: auto; transform: none; display: inline-flex; width: auto; height: auto; min-width: 0; min-height: 0; padding: 0; border: 0; border-radius: 4px; background: transparent;"
      >
        <button
          type="button"
          class="add-path nodrag nopan"
          class:dragging={draggingPath}
          data-testid="node-add-path"
          title="Add a path. Click to add, or drag onto another Scene to connect"
          aria-label={PATH_LABELS.addPath}
          onclick={addPath}
          onmousedown={(event) => beginPathGesture(event, flow)}
          ontouchstart={(event) => beginPathGesture(event, flow)}
          onkeydown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') suppressPathClick = false;
          }}
        >
          <svg
            class="add-path-icon"
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
          >
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M12 5v14M5 12h14"
            />
          </svg>
          <span>{PATH_LABELS.pathLower}</span>
        </button>
      </Handle>
    </div>
  </div>

  <!-- Output handles with labels -->
  {#if !isTerminal}
    <NodeOutputs {data} nodeId={id} handleColor={theme.handle} />
  {/if}
</div>

<style>
  .unified-node {
    background: rgb(var(--surface));
  }

  .node-header {
    color: rgb(var(--graph-header-fg));
  }

  .unified-node.selected {
    box-shadow:
      0 0 0 2px rgba(0, 0, 0, 0.15),
      0 4px 6px -1px rgba(0, 0, 0, 0.1);
  }

  /* Quiet by default (muted, borderless), accented on hover/focus — present
     enough to find on a fresh card, never louder than the Scene's own content. */
  .add-path {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-width: 52px;
    min-height: 28px;
    padding: 4px 6px;
    pointer-events: all;
    touch-action: none;
    user-select: none;
    border: none;
    background: transparent;
    border-radius: 4px;
    font-family: inherit;
    font-size: 12px;
    line-height: 1;
    color: rgb(var(--fg-muted));
    cursor: pointer;
    transition:
      color 0.15s ease,
      background-color 0.15s ease;
  }

  .add-path:focus-visible,
  .add-path.dragging {
    color: rgb(var(--accent-strong));
    background: rgb(var(--accent) / 0.1);
  }

  @media (hover: hover) and (pointer: fine) {
    .add-path:hover {
      color: rgb(var(--accent-strong));
      background: rgb(var(--accent) / 0.1);
    }
  }

  .add-path:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: 2px;
  }

  .add-path.dragging {
    cursor: crosshair;
  }

  .add-path-icon {
    width: 11px;
    height: 11px;
    flex-shrink: 0;
  }

  /* Touch/pen: a real 44px target without inflating the card's look — the
     padding grows, the text stays small. */
  @media (pointer: coarse) {
    .add-path {
      min-width: 44px;
      min-height: 44px;
      justify-content: center;
      padding: 0 12px;
    }
  }

  .line-clamp-2 {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
</style>
