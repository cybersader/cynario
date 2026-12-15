<script module lang="ts">
  // Flow API surfaced from inside <SvelteFlow> (useSvelteFlow only works for a
  // child of the flow) up to the builder — for the canvas control bar + commands.
  export interface FlowApi {
    fitView: (_opts?: { padding?: number; duration?: number }) => void;
    zoomIn: () => void;
    zoomOut: () => void;
    getZoom: () => number;
    // Steady-viewport primitive (Excalidraw study, dd-2026-07-11): animate the
    // viewport to a flow-space point instead of a hard cut. Powers
    // add-node-moves-view (and later zoom-to-selection / go-to-scene).
    setCenter: (_x: number, _y: number, _opts?: { zoom?: number; duration?: number }) => void;
    // Current viewport transform — used to check whether a point is already
    // visible before panning (only-if-offscreen, the steady-viewport skip).
    getViewport: () => { x: number; y: number; zoom: number };
  }
</script>

<script lang="ts">
  import { fitFailed } from '@/lib/telemetry/milestones';
  import { useStore, useSvelteFlow } from '@xyflow/svelte';

  let { onReady }: { onReady: (_api: FlowApi) => void } = $props();

  const store = useStore();
  const flow = useSvelteFlow();
  onReady({
    fitView: async (opts) => {
      const count = flow.getNodes().length;
      try {
        if (!(await flow.fitView({ maxZoom: 1, ...opts }))) fitFailed(count);
      } catch (error) {
        fitFailed(count, error);
      }
    },
    zoomIn: () => flow.zoomIn({ duration: 150 }),
    zoomOut: () => flow.zoomOut({ duration: 150 }),
    getZoom: () => flow.getZoom(),
    setCenter: (x, y, opts) => {
      void flow.setCenter(x, y, { zoom: flow.getZoom(), duration: 300, ...opts });
    },
    getViewport: () => flow.getViewport(),
  });
</script>

<!-- A noninteractive projection of flow-owned state for builder-scoped CSS. -->
<span
  hidden
  data-flow-connecting={store.connection.inProgress}
  data-flow-pan-key={store.panActivationKeyPressed}
></span>
