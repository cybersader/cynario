<script lang="ts">
  import type { RunNarrativeMapData } from '@/lib/runExport/runNarrativeMap';
  import { layoutNarrativeDiagram } from '../scenario-map/layoutNarrativeDiagram';
  import NarrativeSceneGlyph from '../scenario-map/NarrativeSceneGlyph.svelte';
  import '@/lib/runExport/runNarrativeMap.css';
  let { map }: { map: RunNarrativeMapData } = $props();
  const id = $props.id();
  const visited = $derived(new Set(map.visitedIds));
  const titles = $derived(new Map(map.topology.scenes.map((s) => [s.id, s.title])));
  // One connected diagram, as in Scenario Detail. Printed pages cannot split an SVG, so tall maps
  // are shown through page-height windows on the same layout, cut between rows of scenes.
  const graph = $derived(layoutNarrativeDiagram(map.topology, 'TB'));
  // Two bands fill a portrait page; one fits the smallest page body (landscape A4 with wide
  // margins, header and footer). The printed diagram is never wider than PRINT_WIDTH.
  const PRINT_WIDTH = 640;
  const BAND_HEIGHT = 440;
  const bands = $derived(windows(graph));
  function windows(g: typeof graph) {
    const scale = Math.min(1, PRINT_WIDTH / g.width);
    const limit = BAND_HEIGHT / scale;
    const half = g.nodeHeight / 2;
    const rows = [...new Set(g.scenes.map((s) => s.y))].sort((a, b) => a - b);
    const out: [number, number][] = [];
    let start = 0;
    let bottom = 0;
    for (const y of rows) {
      if (y + half - start > limit && bottom > start) {
        const cut = (bottom + y - half) / 2;
        out.push([start, cut]);
        start = cut;
      }
      bottom = Math.max(bottom, y + half);
    }
    out.push([start, g.height]);
    return out;
  }
  const sceneY = $derived(new Map(graph.scenes.map((s) => [s.id, s.y])));
  // Draw only what a window shows: scenes it overlaps, and paths whose ends span into it.
  function inWindow([top, bottom]: [number, number]) {
    const half = graph.nodeHeight / 2;
    return {
      scenes: graph.scenes.filter((s) => s.y + half > top && s.y - half < bottom),
      paths: graph.paths.filter((p) => {
        const a = sceneY.get(p.source)!;
        const b = sceneY.get(p.target)!;
        return Math.max(a, b) + half > top && Math.min(a, b) - half < bottom;
      }),
    };
  }
  function lines(title: string) {
    const chars = Array.from(title);
    if (chars.length <= 20) return [title];
    const space = chars.slice(0, 20).lastIndexOf(' ');
    const split = space > 7 ? space : 20;
    const rest = Array.from(chars.slice(split).join('').trimStart());
    return [
      chars.slice(0, split).join(''),
      rest.length <= 20 ? rest.join('') : rest.slice(0, 19).join('') + '…',
    ];
  }
</script>

{#snippet band([top, bottom]: [number, number], index: number)}
  {@const shown = inWindow([top, bottom])}
  <div class="run-map-band">
    <svg
      class="run-map-diagram"
      role="img"
      aria-label={bands.length > 1
        ? `Named scenes and possible branches, part ${index + 1} of ${bands.length}`
        : 'Named scenes and possible branches'}
      viewBox={`0 ${top} ${graph.width} ${bottom - top}`}
      style={`max-width:${Math.min(graph.width, PRINT_WIDTH)}px;--map-min:${Math.round(Math.min(PRINT_WIDTH, graph.width * 0.7))}px`}
    >
      <defs
        ><marker
          id={`${id}-arrow-${index}`}
          markerWidth="6"
          markerHeight="6"
          refX="5"
          refY="3"
          orient="auto"><path d="M0 0L6 3L0 6Z" fill="#87949b" /></marker
        ></defs
      >
      {#each shown.paths as path}<path
          d={path.d}
          stroke="#87949b"
          stroke-width="1.5"
          fill="none"
          stroke-dasharray={path.loop ? '4 3' : undefined}
          marker-end={`url(#${id}-arrow-${index})`}
        />{/each}
      {#each shown.scenes as scene}
        {@const seen = visited.has(scene.id)}{@const name = lines(scene.title)}
        <g
          transform={`translate(${scene.x - graph.nodeWidth / 2},${scene.y - graph.nodeHeight / 2})`}
        >
          <title>{scene.title}: {seen ? 'visited' : 'not recorded as visited'}</title>
          <rect
            width={graph.nodeWidth}
            height={graph.nodeHeight}
            rx="9"
            fill={seen ? '#eaf5fa' : '#fff'}
            stroke={seen ? '#17659a' : '#c1cbd0'}
            stroke-width={seen ? 2 : 1}
          />
          {#if seen}<rect
              x="1"
              y="8"
              width="3"
              height={graph.nodeHeight - 16}
              rx="1.5"
              fill="#17659a"
            />{/if}
          <g color={seen ? '#17659a' : '#63717a'}
            ><NarrativeSceneGlyph kind={scene.kind} x={10} y={13} /></g
          >
          <text fill={seen ? '#183b4e' : '#53636e'} font-size="11.5" font-weight={seen ? 650 : 450}
            >{#each name as line, i}<tspan x="28" y={17 + i * 13}>{line}</tspan>{/each}</text
          >
          {#if seen}<text x="28" y="44" fill="#17659a" font-size="9">Visited</text>{/if}
        </g>
      {/each}
    </svg>
  </div>
{/snippet}
<section data-run-narrative-map aria-label="Narrative Map">
  <h2>Narrative Map</h2>
  <p class="run-map-caption">
    {map.visitedIds.length} of {map.topology.scenes.length} scenes visited. Lines show possible paths.
  </p>
  {#each bands as window, index (index)}{@render band(window, index)}{/each}
  {#each map.topology.chapters as chapter, ci}
    <section class="run-map-chapter">
      <h3><span>{ci + 1}</span>{chapter.name}</h3>
      <ol>
        {#each chapter.scenes as scene}
          <li class="run-map-row" data-map-visit={visited.has(scene.id) ? 'visited' : 'unvisited'}>
            <span class="run-map-step">{scene.step}</span><NarrativeSceneGlyph
              kind={scene.kind}
              size={12}
            />
            <div>
              <strong>{scene.title}</strong>{#if visited.has(scene.id)}
                <span class="run-map-tag">Visited</span>{/if}
              <p>
                {scene.outgoing.length
                  ? scene.outgoing
                      .map(
                        (p) =>
                          `${p.loop ? 'Loops back to ' : 'To '}${titles.get(p.target)}${p.count > 1 ? ` (${p.count} choices)` : ''}`
                      )
                      .join('; ')
                  : scene.terminal
                    ? 'Ending'
                    : 'No connected choices'}
              </p>
            </div>
          </li>
        {/each}
      </ol>
    </section>
  {/each}
</section>

<style>
  /* On the page only: a phone keeps the map legible and scrolls sideways. Scoped styles do not
     reach the print preview, which scales the whole sheet instead. */
  @media screen {
    .run-map-band :global(.run-map-diagram) {
      min-width: var(--map-min);
    }
  }
</style>
