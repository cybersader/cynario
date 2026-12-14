<script lang="ts">
  /**
   * DEV MOCKUP — interactive still-image hotspot visual design pass.
   *
   * Everything is deliberately local and disposable. This component does not
   * import Scenario stores, Image/Video renderers, the Mode registry, assets,
   * outputs, edges, runtime routing, persistence, or schema contracts. It lets
   * the owner experience the design forks before any of those are built.
   */
  import { onMount } from 'svelte';
  import { computeAuthoringStageSize, type AuthoringStageMode } from '@/lib/authoringStage';
  import landscapeUrl from '../../../docs-site/src/assets/marketplace/marketplace-browse.png?url';
  import tallUrl from '../../../docs-site/src/assets/marketplace/marketplace-detail-thirdparty.png?url';

  type Surface = 'author' | 'player';
  type Workspace = 'rail' | 'focused';
  type RoutingOwner = 'inline' | 'paths';
  type ShapeSet = 'rect' | 'rect-lasso';
  type OverlayTreatment = 'outline' | 'tint';
  type RevealTreatment = 'always' | 'intent';
  type FocusTreatment = 'halo' | 'label';
  type FixtureId = 'landscape' | 'tall';
  type ImageState = 'loaded' | 'empty' | 'missing' | 'broken';
  type MobilePosture = 'view' | 'manage' | 'place-refine';
  type StageTool = 'browse' | 'draw-rect' | 'draw-lasso';

  interface Decisions {
    surface: Surface;
    workspace: Workspace;
    routing: RoutingOwner;
    shapes: ShapeSet;
    overlay: OverlayTreatment;
    reveal: RevealTreatment;
    focus: FocusTreatment;
    fixture: FixtureId;
    image: ImageState;
    mobile: MobilePosture;
  }

  interface RectGeometry {
    kind: 'rect';
    x: number;
    y: number;
    w: number;
    h: number;
  }

  interface LassoGeometry {
    kind: 'lasso';
    points: Array<{ x: number; y: number }>;
  }

  type MockGeometry = RectGeometry | LassoGeometry;

  interface MockRegion {
    id: string;
    label: string;
    color: 'blue' | 'violet' | 'amber' | 'emerald';
    geometry: MockGeometry;
    enabled: boolean;
    conditionSummary: string;
    effectSummaries: string[];
    targetId: string | null;
    disabledReason?: string;
    showLabel: boolean;
  }

  interface Fixture {
    id: FixtureId;
    label: string;
    url: string;
    width: number;
    height: number;
    alt: string;
  }

  const FIXTURES: Record<FixtureId, Fixture> = {
    landscape: {
      id: 'landscape',
      label: 'Landscape interface',
      url: landscapeUrl,
      width: 1360,
      height: 920,
      alt: 'A dark marketplace interface with a source rail, search controls, and scenario cards.',
    },
    tall: {
      id: 'tall',
      label: 'Tall detail page',
      url: tallUrl,
      width: 1360,
      height: 1625,
      alt: 'A tall scenario detail page with summary information, actions, and a graph preview.',
    },
  };

  const TARGETS = [
    { id: 'inspect', label: 'Inspect the sender' },
    { id: 'report', label: 'Report the message' },
    { id: 'open', label: 'Open the attachment' },
  ];

  const INITIAL_DECISIONS: Decisions = {
    surface: 'author',
    workspace: 'focused',
    routing: 'inline',
    shapes: 'rect-lasso',
    overlay: 'tint',
    reveal: 'always',
    focus: 'halo',
    fixture: 'landscape',
    image: 'loaded',
    mobile: 'place-refine',
  };

  function initialRegions(): MockRegion[] {
    return [
      {
        id: 'region-search',
        label: 'Search field',
        color: 'blue',
        geometry: { kind: 'rect', x: 29.2, y: 15.7, w: 46.8, h: 4.7 },
        enabled: true,
        conditionSummary: 'Always available',
        effectSummaries: ['Set inspectedSender = true', 'Record learner choice'],
        targetId: 'inspect',
        showLabel: true,
      },
      {
        id: 'region-source',
        label: 'Organization source',
        color: 'violet',
        geometry: { kind: 'rect', x: 8.8, y: 22.1, w: 17.8, h: 5.8 },
        enabled: true,
        conditionSummary: 'Always available',
        effectSummaries: ['Add 5 insight points', 'Set sourceChecked = true'],
        targetId: null,
        showLabel: true,
      },
      {
        id: 'region-play',
        label: 'Play scenario',
        color: 'amber',
        geometry: { kind: 'rect', x: 83.7, y: 67.2, w: 8.2, h: 6.2 },
        enabled: false,
        conditionSummary: 'When inspectedSender = true',
        effectSummaries: ['Record play attempt', 'Set attachmentOpened = true'],
        targetId: 'open',
        disabledReason: 'Available after the learner inspects the sender.',
        showLabel: true,
      },
      {
        id: 'region-card',
        label: 'Suspicious card',
        color: 'emerald',
        geometry: {
          kind: 'lasso',
          points: [
            { x: 29.5, y: 28.2 },
            { x: 58.2, y: 28.2 },
            { x: 59.3, y: 63.8 },
            { x: 45.4, y: 66.2 },
            { x: 29.2, y: 61.8 },
          ],
        },
        enabled: true,
        conditionSummary: 'Always available',
        effectSummaries: ['Add 10 risk points', 'Set reported = true'],
        targetId: 'report',
        showLabel: false,
      },
    ];
  }

  const CONTROL_GROUPS: Array<{
    key: keyof Decisions;
    label: string;
    options: Array<{ value: string; label: string }>;
  }> = [
    {
      key: 'surface',
      label: 'Surface',
      options: [
        { value: 'author', label: 'Authoring' },
        { value: 'player', label: 'Fake Player' },
      ],
    },
    {
      key: 'workspace',
      label: 'Workspace',
      options: [
        { value: 'rail', label: 'Current right rail' },
        { value: 'focused', label: 'Focused stage' },
      ],
    },
    {
      key: 'routing',
      label: 'Output details',
      options: [
        { value: 'inline', label: 'Inline Output' },
        { value: 'paths', label: 'Paths + Rules' },
      ],
    },
    {
      key: 'shapes',
      label: 'Shapes',
      options: [
        { value: 'rect', label: 'Rectangle only' },
        { value: 'rect-lasso', label: 'Rectangle + lasso' },
      ],
    },
    {
      key: 'overlay',
      label: 'Overlay',
      options: [
        { value: 'outline', label: 'Outline' },
        { value: 'tint', label: 'Tint' },
      ],
    },
    {
      key: 'reveal',
      label: 'Reveal',
      options: [
        { value: 'always', label: 'Always visible' },
        { value: 'intent', label: 'On hover / focus' },
      ],
    },
    {
      key: 'focus',
      label: 'Keyboard focus',
      options: [
        { value: 'halo', label: 'Accent halo' },
        { value: 'label', label: 'Contrast label' },
      ],
    },
    {
      key: 'fixture',
      label: 'Fixture',
      options: [
        { value: 'landscape', label: 'Landscape' },
        { value: 'tall', label: 'Tall' },
      ],
    },
    {
      key: 'image',
      label: 'Image state',
      options: [
        { value: 'loaded', label: 'Loaded' },
        { value: 'empty', label: 'Empty' },
        { value: 'missing', label: 'Missing' },
        { value: 'broken', label: 'Broken region' },
      ],
    },
    {
      key: 'mobile',
      label: 'Phone posture',
      options: [
        { value: 'view', label: 'View only' },
        { value: 'manage', label: 'Management only' },
        { value: 'place-refine', label: 'Place + refine' },
      ],
    },
  ];

  const COLOR_CLASS: Record<MockRegion['color'], { border: string; fill: string; text: string }> = {
    blue: { border: 'border-sky-400', fill: 'bg-sky-400/20', text: 'text-sky-300' },
    violet: { border: 'border-violet-400', fill: 'bg-violet-400/20', text: 'text-violet-300' },
    amber: { border: 'border-amber-400', fill: 'bg-amber-400/20', text: 'text-amber-300' },
    emerald: {
      border: 'border-emerald-400',
      fill: 'bg-emerald-400/20',
      text: 'text-emerald-300',
    },
  };

  const COLOR_ORDER: MockRegion['color'][] = ['blue', 'violet', 'amber', 'emerald'];

  let decisions = $state<Decisions>({ ...INITIAL_DECISIONS });
  let regions = $state<MockRegion[]>(initialRegions());
  let selectedId = $state('region-search');
  let stageTool = $state<StageTool>('browse');
  let stageMode = $state<AuthoringStageMode>('fit');
  let overlaysShown = $state(true);
  let playerStatus = $state('Choose a routable region to preview the shared Output activation.');
  let stageSlotWidth = $state(900);
  let stageSlotHeight = $state(660);
  let narrowViewport = $state(false);
  let drawStart = $state<{ x: number; y: number } | null>(null);
  let draftRect = $state<RectGeometry | null>(null);

  const fixture = $derived(FIXTURES[decisions.fixture]);
  const fixtureRatio = $derived(fixture.width / fixture.height);
  const imageAvailable = $derived(decisions.image === 'loaded' || decisions.image === 'broken');
  const visibleRegions = $derived(
    decisions.shapes === 'rect-lasso'
      ? regions
      : regions.filter((region) => region.geometry.kind === 'rect')
  );
  const selectedRegion = $derived(regions.find((region) => region.id === selectedId) ?? null);
  const stageSize = $derived.by(() =>
    computeAuthoringStageSize({
      contentWidth: Math.max(stageSlotWidth - 24, 280),
      viewportHeight: Math.max(stageSlotHeight, 420),
      chromeHeight: narrowViewport ? 96 : 116,
      aspectRatio: fixtureRatio,
      mode: stageMode,
    })
  );

  onMount(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(max-width: 767px)');
    const sync = () => (narrowViewport = query.matches);
    sync();
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  });

  function setDecision(key: keyof Decisions, value: string): void {
    decisions = { ...decisions, [key]: value } as Decisions;
    if (key === 'fixture') selectedId = 'region-search';
    if (key === 'surface')
      playerStatus = 'Choose a routable region to preview the shared Output activation.';
  }

  function resetMockup(): void {
    decisions = { ...INITIAL_DECISIONS };
    regions = initialRegions();
    selectedId = 'region-search';
    stageTool = 'browse';
    stageMode = 'fit';
    overlaysShown = true;
    playerStatus = 'Choose a routable region to preview the shared Output activation.';
    drawStart = null;
    draftRect = null;
  }

  function updateRegion(id: string, patch: Partial<MockRegion>): void {
    regions = regions.map((region) => (region.id === id ? { ...region, ...patch } : region));
  }

  function updateRect(id: string, key: keyof Omit<RectGeometry, 'kind'>, value: number): void {
    const region = regions.find((candidate) => candidate.id === id);
    if (!region || region.geometry.kind !== 'rect' || !Number.isFinite(value)) return;

    const next = { ...region.geometry, [key]: value };
    next.x = Math.max(0, Math.min(99, next.x));
    next.y = Math.max(0, Math.min(99, next.y));
    next.w = Math.max(1, Math.min(100 - next.x, next.w));
    next.h = Math.max(1, Math.min(100 - next.y, next.h));
    updateRegion(id, { geometry: next });
  }

  function removeRegion(id: string): void {
    regions = regions.filter((region) => region.id !== id);
    if (selectedId === id) selectedId = regions[0]?.id ?? '';
  }

  function targetLabel(targetId: string | null): string {
    return TARGETS.find((target) => target.id === targetId)?.label ?? 'Not connected';
  }

  function effectsLabel(region: MockRegion): string {
    return region.effectSummaries.join(', ');
  }

  function boundsFor(region: MockRegion): RectGeometry {
    if (region.geometry.kind === 'rect') return region.geometry;
    const xs = region.geometry.points.map((point) => point.x);
    const ys = region.geometry.points.map((point) => point.y);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return {
      kind: 'rect',
      x,
      y,
      w: Math.max(1, Math.max(...xs) - x),
      h: Math.max(1, Math.max(...ys) - y),
    };
  }

  function regionStyle(region: MockRegion): string {
    const bounds = boundsFor(region);
    return `left:${bounds.x}%;top:${bounds.y}%;width:${bounds.w}%;height:${bounds.h}%;`;
  }

  function regionClip(region: MockRegion): string | undefined {
    if (region.geometry.kind === 'rect') return undefined;
    const bounds = boundsFor(region);
    const points = region.geometry.points
      .map((point) => {
        const x = ((point.x - bounds.x) / bounds.w) * 100;
        const y = ((point.y - bounds.y) / bounds.h) * 100;
        return `${x}% ${y}%`;
      })
      .join(',');
    return `polygon(${points})`;
  }

  function eventPoint(event: PointerEvent): { x: number; y: number } {
    const element = event.currentTarget as HTMLElement;
    const rect = element.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(100, ((event.clientX - rect.left) / Math.max(rect.width, 1)) * 100)),
      y: Math.max(0, Math.min(100, ((event.clientY - rect.top) / Math.max(rect.height, 1)) * 100)),
    };
  }

  function normalizeDraft(
    start: { x: number; y: number },
    end: { x: number; y: number }
  ): RectGeometry {
    return {
      kind: 'rect',
      x: Math.min(start.x, end.x),
      y: Math.min(start.y, end.y),
      w: Math.abs(end.x - start.x),
      h: Math.abs(end.y - start.y),
    };
  }

  function onStagePointerDown(event: PointerEvent): void {
    if (stageTool === 'browse' || !imageAvailable || decisions.surface === 'player') return;
    if ((event.target as HTMLElement).closest('[data-mock-region-hotspot]')) return;
    const point = eventPoint(event);
    drawStart = point;
    draftRect = { kind: 'rect', x: point.x, y: point.y, w: 0, h: 0 };
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  }

  function onStagePointerMove(event: PointerEvent): void {
    if (!drawStart) return;
    draftRect = normalizeDraft(drawStart, eventPoint(event));
  }

  function finishStageDraw(event: PointerEvent): void {
    if (!drawStart) return;
    const rect = normalizeDraft(drawStart, eventPoint(event));
    drawStart = null;
    draftRect = null;
    (event.currentTarget as HTMLElement).releasePointerCapture?.(event.pointerId);
    if (rect.w < 2 || rect.h < 2) return;

    const id = `region-${regions.length + 1}`;
    const color = COLOR_ORDER[regions.length % COLOR_ORDER.length];
    const geometry: MockGeometry =
      stageTool === 'draw-lasso'
        ? {
            kind: 'lasso',
            points: [
              { x: rect.x + rect.w * 0.08, y: rect.y + rect.h * 0.2 },
              { x: rect.x + rect.w * 0.72, y: rect.y },
              { x: rect.x + rect.w, y: rect.y + rect.h * 0.48 },
              { x: rect.x + rect.w * 0.78, y: rect.y + rect.h },
              { x: rect.x, y: rect.y + rect.h * 0.78 },
            ],
          }
        : rect;

    regions = [
      ...regions,
      {
        id,
        label: stageTool === 'draw-lasso' ? 'New lasso region' : 'New region',
        color,
        geometry,
        enabled: true,
        conditionSummary: 'Always available',
        effectSummaries: ['Record learner choice'],
        targetId: null,
        showLabel: true,
      },
    ];
    selectedId = id;
    stageTool = 'browse';
  }

  function cancelStageDraw(event?: PointerEvent): void {
    drawStart = null;
    draftRect = null;
    if (event) (event.currentTarget as HTMLElement).releasePointerCapture?.(event.pointerId);
  }

  function activateRegion(region: MockRegion): void {
    if (!region.enabled) {
      playerStatus =
        `${region.label} is gated by “${region.conditionSummary}”. ` +
        (region.disabledReason ?? 'The ordinary Output is unavailable.');
      return;
    }
    if (!region.targetId) {
      playerStatus =
        `${region.label} is an ordinary Output with effects (${effectsLabel(region)}), ` +
        'but the current runtime still requires a path before activation can continue.';
      return;
    }
    playerStatus =
      `Would activate the ordinary Output: pass “${region.conditionSummary}”; ` +
      `apply ${effectsLabel(region)}; then follow the shared path to “${targetLabel(region.targetId)}”. ` +
      'No real runtime action ran.';
  }

  function hotspotClass(region: MockRegion, selected: boolean): string {
    const color = COLOR_CLASS[region.color];
    const fill = decisions.overlay === 'tint' ? color.fill : 'bg-transparent';
    const reveal =
      decisions.reveal === 'intent' ? 'opacity-25 hover:opacity-100 focus:opacity-100' : '';
    const focus =
      decisions.focus === 'halo'
        ? 'focus-visible:ring-4 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-black'
        : 'focus-visible:ring-2 focus-visible:ring-white focus-visible:[&_[data-region-label]]:bg-black focus-visible:[&_[data-region-label]]:text-white';
    return `${color.border} ${fill} ${reveal} ${focus} ${selected ? 'ring-2 ring-white/90 shadow-lg' : ''}`;
  }
</script>

<!-- Mockup harness: controls the experiment, not the proposed product. -->
<section
  class="mb-3 rounded-xl border border-dashed border-warning/60 bg-warning/5 p-3"
  data-mock-harness
>
  <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
    <span class="text-[10px] font-bold uppercase tracking-wider text-warning">Mockup control</span>
    <p class="text-[11.5px] text-fg-muted">
      Everything below is the design under review. These controls are not part of Image Mode.
    </p>
    <button
      type="button"
      data-mock-reset
      onclick={resetMockup}
      class="ml-auto min-h-9 rounded-md border border-border-strong px-3 text-[11px] font-semibold text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg coarse:min-h-11"
    >
      Reset
    </button>
  </div>

  <div class="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
    {#each CONTROL_GROUPS as group (group.key)}
      <fieldset class="min-w-0 rounded-lg border border-border/70 bg-surface/45 p-2">
        <legend class="px-1 text-[9.5px] font-semibold uppercase tracking-wider text-fg-faint">
          {group.label}
        </legend>
        <div class="flex min-w-0 flex-wrap gap-1" data-mock-control={group.key}>
          {#each group.options as option (option.value)}
            <button
              type="button"
              aria-pressed={decisions[group.key] === option.value}
              onclick={() => setDecision(group.key, option.value)}
              class="min-h-8 flex-1 rounded-md px-2 py-1 text-[10.5px] leading-tight transition-colors coarse:min-h-11 {decisions[
                group.key
              ] === option.value
                ? 'bg-accent/15 font-semibold text-fg ring-1 ring-accent/45'
                : 'text-fg-faint hover:bg-surface-2 hover:text-fg-muted'}"
            >
              {option.label}
            </button>
          {/each}
        </div>
      </fieldset>
    {/each}
  </div>
</section>

<section
  class="overflow-hidden rounded-xl border border-border bg-surface shadow-lg"
  data-mock-shell
>
  <header class="border-b border-border bg-surface/95 px-3 py-2.5 sm:px-4">
    <div class="flex min-w-0 items-center gap-3">
      <div class="min-w-0">
        <p class="truncate text-[13px] font-semibold text-fg">Spot the suspicious interface</p>
        <p class="text-[10.5px] text-fg-faint">Scene 3 of 6, fake local state</p>
      </div>
      <span class="ml-auto rounded-md bg-accent/15 px-2 py-1 text-[10px] font-semibold text-accent">
        Image Mode (mock)
      </span>
    </div>
    <div
      class="mt-2 flex gap-1 overflow-x-auto pb-0.5 text-[10.5px]"
      aria-label="Scene modes (mock)"
    >
      {#each ['Decision', 'Slides', 'Quiz', 'Video', 'Image', 'Custom'] as mode}
        <span
          class="shrink-0 rounded-md px-2.5 py-1.5 {mode === 'Image'
            ? 'bg-accent-strong font-semibold text-white'
            : 'text-fg-faint'}"
        >
          {mode}
        </span>
      {/each}
    </div>
  </header>

  <div
    class="border-b border-border bg-accent/[0.045] px-3 py-2 text-[10.5px] text-fg-muted sm:px-4"
    data-mock-primitive-contract
  >
    <span class="font-semibold text-fg">Primitive contract:</span>
    image region <span aria-hidden="true">→</span> ordinary Output activation
    <span aria-hidden="true">→</span> Rules + Effects <span aria-hidden="true">→</span> shared Path, runtime,
    and play log. The image adds spatial presentation only.
  </div>

  {#if narrowViewport}
    <div class="min-h-[34rem] bg-inset p-2.5" data-mock-mobile-posture={decisions.mobile}>
      <div class="mb-2 rounded-lg border border-border bg-surface px-3 py-2">
        <p class="text-[10px] font-semibold uppercase tracking-wider text-fg-faint">
          Phone candidate
        </p>
        <p class="mt-0.5 text-xs text-fg-muted">
          {decisions.mobile === 'view'
            ? 'Play and inspect only: spatial authoring moves to a larger screen.'
            : decisions.mobile === 'manage'
              ? 'Manage labels, paths, and numeric geometry without finger drawing.'
              : 'Tap to place a useful rectangle, then refine it with large controls.'}
        </p>
      </div>

      {#if decisions.mobile === 'view'}
        {@render PlayerView(true)}
      {:else if decisions.mobile === 'manage'}
        {@render Stage(false, true)}
        <div class="mt-2">{@render RegionPanel(true)}</div>
      {:else}
        {@render Stage(true, true)}
        <div class="mt-2">{@render RegionPanel(true)}</div>
      {/if}

      <nav
        class="sticky bottom-0 z-20 -mx-2.5 mt-3 grid grid-cols-4 border-t border-border bg-surface/95 px-2 pb-[max(.4rem,env(safe-area-inset-bottom))] pt-1.5 backdrop-blur"
        aria-label="Phone mock navigation"
      >
        {#each ['Scenes', 'Write', 'Play', 'More'] as item}
          <button
            type="button"
            class="min-h-11 rounded-md text-[10.5px] {item === 'Write'
              ? 'bg-accent/10 font-semibold text-accent'
              : 'text-fg-faint'}"
          >
            {item}
          </button>
        {/each}
      </nav>
    </div>
  {:else if decisions.surface === 'player'}
    <div class="min-h-[38rem] bg-inset p-4 lg:p-6">{@render PlayerView(false)}</div>
  {:else if decisions.workspace === 'rail'}
    <div class="grid min-h-[40rem] bg-inset lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div class="min-h-0 border-b border-border p-3 lg:border-b-0 lg:border-r lg:p-4">
        {@render Stage(true, false)}
      </div>
      <aside class="min-h-0 bg-surface p-3">{@render RegionPanel(false)}</aside>
    </div>
  {:else}
    <div class="min-h-[40rem] bg-inset p-3 lg:p-5">
      <div class="mx-auto max-w-6xl">{@render Stage(true, false)}</div>
      <div class="mx-auto mt-3 max-w-6xl">{@render RegionPanel(false)}</div>
    </div>
  {/if}
</section>

{#snippet Stage(authoring: boolean, compact: boolean)}
  <section
    class="flex min-h-0 flex-col rounded-xl border border-border bg-surface shadow-sm {authoring &&
    !compact
      ? 'min-h-[40rem]'
      : ''}"
    aria-label={authoring ? 'Image hotspot authoring stage (mock)' : 'Image reference (mock)'}
  >
    <header class="flex flex-wrap items-center gap-1.5 border-b border-border px-2.5 py-2">
      <div class="mr-auto min-w-0">
        <p class="truncate text-[11.5px] font-semibold text-fg">{fixture.label}</p>
        <p class="text-[9.5px] text-fg-faint">
          Full image stays visible with normalized mock geometry
        </p>
      </div>
      {#if authoring && decisions.mobile !== 'manage'}
        <div
          class="flex rounded-md border border-border-strong bg-inset p-0.5"
          aria-label="Stage tool"
        >
          <button
            type="button"
            aria-pressed={stageTool === 'browse'}
            onclick={() => (stageTool = 'browse')}
            class="min-h-8 rounded px-2 text-[10.5px] coarse:min-h-11 {stageTool === 'browse'
              ? 'bg-surface-2 font-semibold text-fg'
              : 'text-fg-faint'}">Browse</button
          >
          <button
            type="button"
            aria-pressed={stageTool === 'draw-rect'}
            onclick={() => (stageTool = 'draw-rect')}
            class="min-h-8 rounded px-2 text-[10.5px] coarse:min-h-11 {stageTool === 'draw-rect'
              ? 'bg-accent/15 font-semibold text-accent'
              : 'text-fg-faint'}">Draw rect</button
          >
          {#if decisions.shapes === 'rect-lasso'}
            <button
              type="button"
              aria-pressed={stageTool === 'draw-lasso'}
              onclick={() => (stageTool = 'draw-lasso')}
              class="min-h-8 rounded px-2 text-[10.5px] coarse:min-h-11 {stageTool === 'draw-lasso'
                ? 'bg-accent/15 font-semibold text-accent'
                : 'text-fg-faint'}">Lasso</button
            >
          {/if}
        </div>
      {/if}
      <button
        type="button"
        aria-pressed={overlaysShown}
        onclick={() => (overlaysShown = !overlaysShown)}
        class="min-h-8 rounded-md border border-border-strong px-2 text-[10.5px] text-fg-muted coarse:min-h-11"
      >
        {overlaysShown ? 'Hide regions' : 'Show regions'}
      </button>
      {#if !compact}
        <button
          type="button"
          onclick={() => (stageMode = stageMode === 'fit' ? 'expanded' : 'fit')}
          class="min-h-8 rounded-md border border-border-strong px-2 text-[10.5px] text-fg-muted coarse:min-h-11"
        >
          {stageMode === 'fit' ? 'Expand' : 'Fit'}
        </button>
      {/if}
    </header>

    {#if authoring && stageTool !== 'browse'}
      <div class="border-b border-accent/25 bg-accent/[0.06] px-3 py-2 text-[10.5px] text-fg-muted">
        {stageTool === 'draw-lasso'
          ? 'Drag around the thing that should be clickable. This lasso is mockup-grade.'
          : 'Drag a rectangle over the thing that should be clickable.'}
        <span class="ml-1 text-fg-faint"
          >Release to create. Esc/cancel is represented by Browse.</span
        >
      </div>
    {/if}

    <div
      class="relative flex min-h-[16rem] flex-1 items-start justify-center overflow-auto bg-black/75 p-2 sm:p-3"
      class:min-h-[11rem]={compact}
      bind:clientWidth={stageSlotWidth}
      bind:clientHeight={stageSlotHeight}
      data-mock-stage-slot
    >
      <div
        class="relative isolate max-w-full overflow-hidden rounded-lg border border-white/15 bg-black shadow-2xl"
        style={`width:${Math.max(stageSize.width, 260)}px;height:${Math.max(stageSize.height, 180)}px;max-width:100%;`}
        data-mock-stage
        data-tool={stageTool}
        role="application"
        aria-label="Interactive image region stage mockup"
        onpointerdown={onStagePointerDown}
        onpointermove={onStagePointerMove}
        onpointerup={finishStageDraw}
        onpointercancel={cancelStageDraw}
      >
        {#if imageAvailable}
          <img
            src={fixture.url}
            alt={fixture.alt}
            class="pointer-events-none h-full w-full object-contain"
          />
        {:else if decisions.image === 'empty'}
          <div
            class="flex h-full flex-col items-center justify-center gap-2 border-2 border-dashed border-white/20 p-6 text-center"
          >
            <span class="text-sm font-semibold text-white">Choose an image</span>
            <span class="max-w-sm text-xs text-white/60"
              >PNG, JPEG, WebP, or AVIF in the proposed v1.</span
            >
            <button
              type="button"
              class="min-h-11 rounded-lg bg-white px-4 text-xs font-semibold text-black"
            >
              Choose local image (mock)
            </button>
          </div>
        {:else}
          <div class="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
            <span class="rounded-full border border-white/20 bg-white/5 p-3 text-xl text-white/70"
              >×</span
            >
            <span class="text-sm font-semibold text-white">Image unavailable</span>
            <span class="max-w-sm text-xs text-white/60"
              >The paths remain available as ordinary choices.</span
            >
          </div>
        {/if}

        {#if imageAvailable && overlaysShown}
          {#each visibleRegions as region (region.id)}
            {@const selected = region.id === selectedId}
            <button
              type="button"
              data-mock-region-hotspot={region.id}
              data-region-state={region.enabled
                ? region.targetId
                  ? 'wired'
                  : 'unwired'
                : 'disabled'}
              disabled={!authoring && (!region.enabled || !region.targetId)}
              aria-label={`${region.label}: ordinary Output${region.targetId ? `: path to ${targetLabel(region.targetId)}` : ': needs path'}`}
              aria-describedby={region.disabledReason ? `reason-${region.id}` : undefined}
              onclick={(event) => {
                event.stopPropagation();
                selectedId = region.id;
                if (!authoring) activateRegion(region);
              }}
              class="group absolute z-10 border-2 text-left transition-all duration-150 disabled:cursor-not-allowed disabled:saturate-50 {hotspotClass(
                region,
                selected
              )}"
              style={`${regionStyle(region)}${regionClip(region) ? `clip-path:${regionClip(region)};` : ''}`}
            >
              {#if region.showLabel}
                <span
                  data-region-label
                  class="absolute left-0 top-0 max-w-[11rem] -translate-y-full truncate rounded-t-md bg-black/85 px-1.5 py-1 text-[9px] font-semibold text-white shadow-sm group-focus:opacity-100 group-hover:opacity-100 {decisions.reveal ===
                  'intent'
                    ? 'opacity-0'
                    : ''}"
                >
                  {region.label}
                </span>
              {/if}
              {#if !region.targetId}
                <span
                  class="absolute bottom-0 right-0 rounded-tl bg-warning px-1.5 py-0.5 text-[8.5px] font-bold text-black"
                >
                  Needs path
                </span>
              {:else if !region.enabled}
                <span
                  class="absolute bottom-0 right-0 rounded-tl bg-black/85 px-1.5 py-0.5 text-[8.5px] font-bold text-white"
                >
                  Locked
                </span>
              {/if}
            </button>
          {/each}
        {/if}

        {#if draftRect}
          <div
            class="pointer-events-none absolute z-20 border-2 border-dashed border-white bg-accent/20 shadow-lg"
            style={`left:${draftRect.x}%;top:${draftRect.y}%;width:${draftRect.w}%;height:${draftRect.h}%;`}
            data-mock-draft-region
          ></div>
        {/if}
      </div>
    </div>
  </section>
{/snippet}

{#snippet RegionPanel(compact: boolean)}
  <section class="rounded-xl border border-border bg-surface shadow-sm" data-mock-region-panel>
    <header class="flex items-start gap-3 border-b border-border px-3 py-2.5">
      <div>
        <p class="text-[12px] font-semibold text-fg">Regions</p>
        <p class="max-w-2xl text-[10.5px] text-fg-faint">
          {visibleRegions.length} spatial projections; each activates the same ordinary Output, Rules,
          Effects, Path, and play-log runtime used everywhere else.
        </p>
      </div>
      <span
        class="ml-auto rounded-md bg-surface-2 px-2 py-1 text-[9.5px] font-semibold text-fg-faint"
      >
        Image described
      </span>
    </header>

    {#if decisions.image === 'broken'}
      <div
        class="m-2.5 rounded-lg border border-warning/35 bg-warning/[0.06] p-2.5"
        data-mock-broken-region
      >
        <p class="text-[11px] font-semibold text-warning">One region could not be placed</p>
        <p class="mt-1 text-[10.5px] text-fg-muted">
          Its geometry is malformed, so it would fall back to an ordinary choice.
        </p>
        <button
          type="button"
          class="mt-2 min-h-9 rounded-md border border-border-strong px-2.5 text-[10.5px] text-fg-muted coarse:min-h-11"
        >
          Remove broken region
        </button>
      </div>
    {/if}

    <div
      class="grid gap-2 p-2.5 {compact
        ? ''
        : decisions.workspace === 'focused'
          ? 'xl:grid-cols-2'
          : ''}"
    >
      {#each visibleRegions as region (region.id)}
        {@const selected = region.id === selectedId}
        <article
          data-mock-region-card={region.id}
          data-selected={selected}
          class="rounded-lg border p-2.5 transition-colors {selected
            ? 'border-accent/70 bg-accent/[0.06] ring-1 ring-accent/25'
            : 'border-border bg-inset/45 hover:border-border-strong'}"
        >
          <div class="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onclick={() => (selectedId = region.id)}
              class="flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-md text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-accent coarse:min-h-11"
              aria-label={`Select ${region.label}`}
            >
              <span
                class="h-2.5 w-2.5 shrink-0 rounded-full {COLOR_CLASS[region.color]
                  .fill} ring-2 {COLOR_CLASS[region.color].border}"
              ></span>
              <span class="min-w-0">
                <span class="block truncate text-[11.5px] font-semibold text-fg"
                  >{region.label}</span
                >
                <span class="block truncate text-[9.5px] text-fg-faint">
                  {region.geometry.kind === 'rect' ? 'Rectangle' : 'Lasso (mock)'} projection, ordinary
                  Output
                </span>
                <span class="block truncate text-[9.5px] text-fg-faint" data-mock-effect-summary>
                  Effects: {effectsLabel(region)}
                </span>
              </span>
            </button>
            <span
              class="rounded-full px-2 py-0.5 text-[9px] font-semibold {region.enabled
                ? region.targetId
                  ? 'bg-success/10 text-success'
                  : 'bg-warning/10 text-warning'
                : 'bg-surface-2 text-fg-faint'}"
            >
              {region.enabled ? (region.targetId ? 'Routable' : 'Needs path') : 'Rule-gated'}
            </span>
          </div>

          {#if selected}
            <div class="mt-2.5 border-t border-border pt-2.5">
              <label
                class="block text-[9.5px] font-semibold uppercase tracking-wider text-fg-faint"
              >
                Label
                <input
                  value={region.label}
                  oninput={(event) => updateRegion(region.id, { label: event.currentTarget.value })}
                  class="mt-1 min-h-10 w-full rounded-md border border-border-strong bg-surface px-2.5 text-[11px] normal-case tracking-normal text-fg outline-none focus:border-accent coarse:min-h-11"
                />
              </label>

              {#if decisions.routing === 'inline'}
                <div
                  class="mt-2 grid gap-1.5 rounded-md border border-border bg-surface-2/45 p-2.5 text-[10.5px]"
                  data-mock-inline-output={region.id}
                >
                  <p class="font-semibold text-fg">Ordinary Output behavior</p>
                  <p class="text-fg-muted">
                    <span class="text-fg-faint">Rule</span>: {region.conditionSummary}
                  </p>
                  <p class="text-fg-muted">
                    <span class="text-fg-faint">Effects</span>: {effectsLabel(region)}
                  </p>
                  <label
                    class="mt-1 block text-[9.5px] font-semibold uppercase tracking-wider text-fg-faint"
                  >
                    Shared path
                    <select
                      data-mock-inline-target={region.id}
                      value={region.targetId ?? ''}
                      onchange={(event) =>
                        updateRegion(region.id, { targetId: event.currentTarget.value || null })}
                      class="mt-1 min-h-10 w-full rounded-md border border-border-strong bg-surface px-2.5 text-[11px] normal-case tracking-normal text-fg coarse:min-h-11"
                    >
                      <option value="">Not connected</option>
                      {#each TARGETS as target (target.id)}
                        <option value={target.id}>{target.label}</option>
                      {/each}
                    </select>
                  </label>
                </div>
              {:else}
                <div
                  class="mt-2 grid gap-1 rounded-md border border-border bg-surface-2/55 px-2.5 py-2 text-[10.5px]"
                  data-mock-lens-summary={region.id}
                >
                  <p>
                    <span class="text-fg-faint">Rule</span>
                    <span class="ml-1 font-semibold text-fg">{region.conditionSummary}</span>
                  </p>
                  <p>
                    <span class="text-fg-faint">Effects</span>
                    <span class="ml-1 font-semibold text-fg">{effectsLabel(region)}</span>
                  </p>
                  <p>
                    <span class="text-fg-faint">Path</span>
                    <span class="ml-1 font-semibold {region.targetId ? 'text-fg' : 'text-warning'}">
                      {region.targetId ? `Wired to ${targetLabel(region.targetId)}` : 'Needs path'}
                    </span>
                  </p>
                </div>
              {/if}

              {#if region.geometry.kind === 'rect'}
                <fieldset class="mt-2">
                  <legend class="text-[9.5px] font-semibold uppercase tracking-wider text-fg-faint"
                    >Geometry (%)</legend
                  >
                  <div class="mt-1 grid grid-cols-4 gap-1.5">
                    {#each ['x', 'y', 'w', 'h'] as key}
                      <label class="text-[9px] uppercase text-fg-faint">
                        {key}
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="0.5"
                          data-mock-geometry={`${region.id}-${key}`}
                          value={region.geometry[key as keyof Omit<RectGeometry, 'kind'>]}
                          oninput={(event) =>
                            updateRect(
                              region.id,
                              key as keyof Omit<RectGeometry, 'kind'>,
                              event.currentTarget.valueAsNumber
                            )}
                          class="mt-0.5 min-h-9 w-full rounded-md border border-border-strong bg-surface px-1.5 text-[10.5px] normal-case text-fg coarse:min-h-11"
                        />
                      </label>
                    {/each}
                  </div>
                </fieldset>
              {:else}
                <div
                  class="mt-2 rounded-md border border-border bg-inset px-2.5 py-2 text-[10px] text-fg-faint"
                >
                  {region.geometry.points.length} sampled points. Production polygon editing remains undecided.
                </div>
              {/if}

              <div class="mt-2 flex flex-wrap items-center gap-2 text-[10.5px] text-fg-muted">
                <label
                  class="flex min-h-9 items-center gap-1.5 rounded-md border border-border px-2 coarse:min-h-11"
                >
                  <input
                    type="checkbox"
                    checked={region.enabled}
                    onchange={(event) =>
                      updateRegion(region.id, { enabled: event.currentTarget.checked })}
                  />
                  Enabled
                </label>
                <label
                  class="flex min-h-9 items-center gap-1.5 rounded-md border border-border px-2 coarse:min-h-11"
                >
                  <input
                    type="checkbox"
                    checked={region.showLabel}
                    onchange={(event) =>
                      updateRegion(region.id, { showLabel: event.currentTarget.checked })}
                  />
                  Show label
                </label>
                <button
                  type="button"
                  onclick={() => removeRegion(region.id)}
                  class="ml-auto min-h-9 rounded-md px-2 text-failure hover:bg-failure/10 coarse:min-h-11"
                >
                  Delete
                </button>
              </div>
              {#if region.disabledReason}
                <p id={`reason-${region.id}`} class="mt-2 text-[10px] leading-relaxed text-warning">
                  {region.disabledReason}
                </p>
              {/if}
            </div>
          {/if}
        </article>
      {/each}
    </div>

    {#if decisions.routing === 'paths' && selectedRegion}
      <div class="border-t border-border bg-inset/65 p-3" data-mock-paths-panel>
        <div class="flex items-center gap-2">
          <div>
            <p class="text-[10px] font-semibold uppercase tracking-wider text-violet-300">
              Paths and Rules (mock)
            </p>
            <p class="text-[10.5px] text-fg-muted">
              The image only presents a spatial region. These universal lenses own the same ordinary
              Output's conditions, effects, and route.
            </p>
          </div>
        </div>
        <div class="mt-2 grid gap-1.5 sm:grid-cols-2" data-mock-shared-output-summary>
          <p
            class="rounded-md border border-border bg-surface px-2.5 py-2 text-[10.5px] text-fg-muted"
          >
            <span class="font-semibold text-fg-faint">Rule</span>: {selectedRegion.conditionSummary}
          </p>
          <p
            class="rounded-md border border-border bg-surface px-2.5 py-2 text-[10.5px] text-fg-muted"
          >
            <span class="font-semibold text-fg-faint">Effects</span>: {effectsLabel(selectedRegion)}
          </p>
        </div>
        <label class="mt-2 block text-[9.5px] font-semibold uppercase tracking-wider text-fg-faint">
          Shared path after effects
          <select
            data-mock-paths-target={selectedRegion.id}
            value={selectedRegion.targetId ?? ''}
            onchange={(event) =>
              updateRegion(selectedRegion.id, { targetId: event.currentTarget.value || null })}
            class="mt-1 min-h-10 w-full rounded-md border border-violet-400/35 bg-surface px-2.5 text-[11px] normal-case tracking-normal text-fg coarse:min-h-11"
          >
            <option value="">Not connected</option>
            {#each TARGETS as target (target.id)}
              <option value={target.id}>{target.label}</option>
            {/each}
          </select>
        </label>
      </div>
    {/if}
  </section>
{/snippet}

{#snippet PlayerView(compact: boolean)}
  <section
    class="mx-auto max-w-5xl overflow-hidden rounded-xl border border-border bg-surface shadow-lg"
    data-mock-player
  >
    <header class="flex items-center gap-3 border-b border-border px-3 py-2.5 sm:px-4">
      <div class="min-w-0">
        <p class="truncate text-[12px] font-semibold text-fg">
          Which part would you inspect first?
        </p>
        <p class="text-[10.5px] text-fg-faint">
          Fake participant view: each region activates an ordinary Output; no runtime is connected
        </p>
      </div>
      <span class="ml-auto rounded-md bg-surface-2 px-2 py-1 text-[9.5px] text-fg-faint"
        >1 of 3</span
      >
    </header>

    {#if imageAvailable}
      <div class="bg-inset p-2.5 sm:p-4">{@render Stage(false, compact)}</div>
    {:else}
      <div class="border-b border-border bg-inset p-4 text-center" data-mock-player-fallback>
        <p class="text-sm font-semibold text-fg">The image is unavailable</p>
        <p class="mt-1 text-xs text-fg-muted">
          The Scenario does not dead-end. The same ordinary Outputs remain available as choices,
          with their Rules, Effects, and Paths unchanged.
        </p>
      </div>
      <div class="grid gap-2 p-3 sm:grid-cols-2">
        {#each visibleRegions as region (region.id)}
          <button
            type="button"
            disabled={!region.enabled || !region.targetId}
            data-mock-fallback-choice={region.id}
            onclick={() => activateRegion(region)}
            class="min-h-11 rounded-lg border border-border-strong px-3 text-left text-xs font-semibold text-fg transition-colors hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <span class="block">{region.label}</span>
            <span class="mt-0.5 block text-[10px] font-normal text-fg-faint">
              {region.enabled
                ? region.targetId
                  ? `${effectsLabel(region)}, then ${targetLabel(region.targetId)}`
                  : `${effectsLabel(region)}, needs path`
                : (region.disabledReason ?? 'Unavailable')}
            </span>
          </button>
        {/each}
      </div>
    {/if}

    <footer class="border-t border-border bg-surface/95 px-3 py-2.5 sm:px-4">
      <p class="text-[10px] font-semibold uppercase tracking-wider text-fg-faint">
        Interaction result
      </p>
      <p class="mt-0.5 text-[11.5px] text-fg-muted" role="status" data-mock-player-status>
        {playerStatus}
      </p>
    </footer>
  </section>
{/snippet}
