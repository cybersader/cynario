<script lang="ts">
  import { tick } from 'svelte';
  // The REGIONS lens body (dd-2026-07-07 §4, the FIRST mode-contributed lens).
  // Video Mode's region MANAGEMENT surface: EVERY region is a self-contained CARD
  // with ALL its options visible inline — header (color swatch, inline-editable
  // name, delete) + the live window (from/to) + reveal + show-label + pause —
  // no disclosure click to reach an option (regions round 3: the old list made you
  // click into a region just to SEE its settings). Editing writes through the
  // SHARED region-editing helpers (the same path PreviewPane's stage uses); the
  // SELECTED region rides in `selectedRegionId` so a click here highlights/scrubs
  // the stage and vice-versa. The stage stays the SPATIAL editor (drawing needs the
  // video); this is the browser/editor — "preview returns to preview" (dd §6).
  import { currentScenario } from '@/stores/scenarioStore';
  import { getNodeOutputs } from '@/types/scenario';
  import {
    regionsFor,
    colorForRegion,
    videoConfigFor,
    roundVideoTime,
    sceneWindow,
    watchGateDeadlockRisk,
    watchRequirementFor,
    MIN_VIDEO_REGION_SIZE,
  } from '@/lib/video/videoScene';
  import { videoKindOf } from '@/lib/video/videoSource';
  import { watchEvidenceSupport } from '@/lib/video/watchCoverage';
  import { LogicPicker, type PickerOption } from '@/lib/ui';
  import {
    selectedRegionId,
    createRegion,
    updateRegion,
    renameRegion,
    setStartAt,
    setEndAt,
    setRequireWatch,
    goToRegionInVideo,
    videoStageSeekable,
  } from '@/lib/video/regionEditing';
  import {
    consumeRegionFocusRequest,
    deleteRegionTarget,
    openRegionActionMenu,
    regionFocusRequest,
  } from '@/lib/spatial/regionActions';
  import { defaultSpatialPolygon, defaultSpatialRectangle } from '@/lib/spatial/spatialGeometry';
  import SpatialGeometryEditor from '@/components/SpatialGeometryEditor.svelte';

  let { nodeId }: { nodeId: string } = $props();

  const scenario = $derived($currentScenario);
  const node = $derived(scenario?.nodes.find((n) => n.id === nodeId) ?? null);
  const config = $derived(node ? videoConfigFor(node) : null);

  const REVEAL_OPTIONS: PickerOption[] = [
    { value: 'always', label: 'always' },
    { value: 'hover', label: 'on hover' },
    { value: 'hidden', label: 'hidden' },
  ];

  // The region rows: each `area` output with a valid region, in output order.
  const rows = $derived.by(() => {
    if (!node) return [];
    const regions = regionsFor(node);
    return getNodeOutputs(node)
      .filter((o) => regions.has(o.id))
      .map((o) => ({ output: o, region: regions.get(o.id)! }));
  });

  // BROKEN regions (timeline round 2): `area` outputs whose geometry is missing or
  // invalid — regionsFor drops them, so they'd be INVISIBLE here (the owner's "two
  // empty regions" that couldn't be cleaned up). List them honestly with a Delete
  // affordance so the author can remove the debris. Caused by a region written with
  // invalid metadata (pre-fix type confusion) or a concurrent double-create.
  const brokenRows = $derived.by(() => {
    if (!node) return [];
    const regions = regionsFor(node);
    return getNodeOutputs(node).filter(
      (o) => (o.type ?? 'button') === 'area' && !regions.has(o.id)
    );
  });

  // Inline window validation, mirroring the stage strip: an inverted/empty window
  // (end ≤ start) is NEVER persisted — the input reverts and its reason shows.
  // Keyed by region id now that EVERY card shows its window at once (round 3).
  let windowErrors = $state<Record<string, string | null>>({});
  const clearErr = (id: string) => {
    if (windowErrors[id]) windowErrors = { ...windowErrors, [id]: null };
  };
  const setErr = (id: string, msg: string) => {
    windowErrors = { ...windowErrors, [id]: msg };
  };
  const timeValue = (seconds: number | null | undefined): string =>
    typeof seconds === 'number' ? roundVideoTime(seconds).toFixed(1) : '';

  // WATCH GATE (Scene-level, same footing as the trim window). The requirement
  // object carries no threshold and no tolerance, so the control is a plain
  // on/off — there is deliberately nothing else to tune.
  const gateOn = $derived(watchRequirementFor(node) === 'valid');
  // Evidence support is decided by the SOURCE, not by a setting: only a native
  // media element reports which ranges were actually played. Classified through
  // the SAME two functions the player uses (`videoKindOf` is the rule
  // `resolveVideoSrc` applies), so this warning cannot disagree with runtime.
  const gateUnsupported = $derived(
    !!config?.src && watchEvidenceSupport(videoKindOf(config.src)) !== 'native'
  );
  // Authoring duration is unknown in the rail, so the window is derived with
  // duration 0 — an untrimmed Scene therefore has `end: null` and the deadlock
  // check declines to guess.
  const deadlockRisk = $derived.by(() => {
    if (!node) return false;
    return watchGateDeadlockRisk({
      requirement: watchRequirementFor(node),
      outputs: getNodeOutputs(node),
      regions: regionsFor(node),
      window: sceneWindow(config, 0),
    });
  });

  let rootEl = $state<HTMLElement | null>(null);

  function rowFor(outputId: string): HTMLElement | null {
    return (
      [...(rootEl?.querySelectorAll<HTMLElement>('[data-video-region-row]') ?? [])].find(
        (row) => row.dataset.videoRegionRow === outputId
      ) ?? null
    );
  }

  function openActions(event: MouseEvent, outputId: string): void {
    const target = event.target as HTMLElement | null;
    if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
    event.preventDefault();
    event.stopPropagation();
    selectedRegionId.set(outputId);
    openRegionActionMenu(
      { nodeId, outputId, mediaKind: 'video' },
      event.currentTarget as HTMLElement,
      { x: event.clientX, y: event.clientY }
    );
  }

  function openActionsFromButton(event: MouseEvent, outputId: string): void {
    event.stopPropagation();
    selectedRegionId.set(outputId);
    openRegionActionMenu(
      { nodeId, outputId, mediaKind: 'video' },
      event.currentTarget as HTMLElement
    );
  }

  function addDefaultGeometry(kind: 'rectangle' | 'polygon') {
    if (!node) return;
    const id = createRegion(node, {
      v: 1,
      geometry: kind === 'rectangle' ? defaultSpatialRectangle() : defaultSpatialPolygon(),
      start: roundVideoTime(config?.startAt ?? 0),
      end: null,
      pause: false,
    });
    selectedRegionId.set(id);
  }

  $effect(() => {
    const request = $regionFocusRequest;
    if (!request || request.nodeId !== nodeId || request.mediaKind !== 'video') return;
    void tick().then(() => {
      const row = rowFor(request.outputId);
      const input = row?.querySelector<HTMLInputElement>('input[aria-label="Region label"]');
      if (!row || !input) return;
      row.scrollIntoView?.({ block: 'nearest' });
      input.focus();
      consumeRegionFocusRequest(request.nonce);
    });
  });
</script>

{#if node}
  <div bind:this={rootEl} class="space-y-4" data-region-surface>
    <!-- The Scene's TRIM WINDOW — a non-destructive span of the source file
         (dd-2026-08-16). Both edges are also draggable on the timeline. -->
    <div class="flex flex-wrap items-end gap-x-3 gap-y-1.5">
      <label class="min-w-[7rem] flex-1">
        <span class="text-[10px] font-semibold uppercase tracking-[0.12em] text-fg-faint"
          >Starts at</span
        >
        <span class="relative mt-1 flex items-center">
          <input
            aria-label="Starts at"
            type="number"
            min="0"
            step="0.1"
            value={timeValue(config?.startAt)}
            placeholder="0.0"
            onchange={(e) => {
              const v = (e.target as HTMLInputElement).value;
              setStartAt(node, v === '' ? null : roundVideoTime(Number(v) || 0));
            }}
            class="time-input w-full rounded-md border border-transparent bg-transparent px-2 py-1 pr-6 text-right coarse:min-h-11 text-[12.5px] tabular-nums text-fg placeholder:text-fg-faint transition-colors hover:border-border hover:bg-inset/30 focus:border-accent focus:bg-inset/50 focus:outline-none focus:ring-[3px] focus:ring-accent/15"
          />
          <span class="pointer-events-none absolute right-2 text-[11px] text-fg-faint">s</span>
        </span>
      </label>
      <label class="min-w-[7rem] flex-1">
        <span class="text-[10px] font-semibold uppercase tracking-[0.12em] text-fg-faint"
          >Ends at</span
        >
        <span class="relative mt-1 flex items-center">
          <input
            aria-label="Ends at"
            type="number"
            min="0"
            step="0.1"
            value={timeValue(config?.endAt)}
            placeholder="end"
            onchange={(e) => {
              const v = (e.target as HTMLInputElement).value;
              setEndAt(node, v === '' ? null : roundVideoTime(Number(v) || 0));
            }}
            class="time-input w-full rounded-md border border-transparent bg-transparent px-2 py-1 pr-6 text-right coarse:min-h-11 text-[12.5px] tabular-nums text-fg placeholder:text-fg-faint transition-colors hover:border-border hover:bg-inset/30 focus:border-accent focus:bg-inset/50 focus:outline-none focus:ring-[3px] focus:ring-accent/15"
          />
          <span class="pointer-events-none absolute right-2 text-[11px] text-fg-faint">s</span>
        </span>
      </label>
    </div>
    <p class="text-[11px] leading-snug text-fg-faint">
      The stretch of the video this Scene uses: the file itself is never cut. Leave
      <span class="font-medium text-fg-muted">Ends at</span> empty to play to the end.
    </p>

    <!-- Watch gate: while it is on and the trimmed stretch has not actually been
         played, every forward path and automatic completion for this Scene is
         refused. Off is the pre-gate behaviour, byte for byte. -->
    <div class="space-y-1.5 border-t border-border pt-3" data-watch-gate>
      <label
        class="inline-flex min-h-11 items-center gap-2 rounded-md px-1 text-[12.5px] text-fg-muted transition-colors hover:bg-inset/25 hover:text-fg"
      >
        <input
          type="checkbox"
          checked={gateOn}
          disabled={!config?.src}
          onchange={(e) => setRequireWatch(node, (e.target as HTMLInputElement).checked)}
          class="h-3.5 w-3.5 rounded text-accent focus:ring-accent disabled:cursor-not-allowed disabled:opacity-40"
        />
        Require watching before moving on
      </label>
      <p class="text-[11px] leading-snug text-fg-faint">
        Holds every way out of this Scene until the stretch above has actually been played. Skipping
        ahead does not count: seeking starts a new played range rather than filling the part that
        was jumped.
      </p>
      {#if gateOn && gateUnsupported}
        <p class="text-[11px] leading-snug text-failure" role="alert">
          A YouTube embed never reports which parts were played, so this gate can never be satisfied
          and will hold the Scene shut. Upload the file or use a direct video URL instead.
        </p>
      {/if}
      {#if deadlockRisk}
        <p class="text-[11px] leading-snug text-warning" role="status">
          Every region here closes before the end of the trimmed stretch, and there is no ordinary
          choice to fall back on. In normal play a learner can rewind and take one afterwards, but a
          participant whose playback a presenter controls cannot: they would be left with no way
          onward. Add a choice, or extend a region to the end.
        </p>
      {/if}
    </div>

    <div class="flex flex-wrap gap-2" aria-label="Add video region">
      <button
        type="button"
        onclick={() => addDefaultGeometry('rectangle')}
        class="min-h-11 rounded-md border border-border bg-surface px-3 text-xs font-medium text-fg hover:border-accent hover:text-accent-strong"
        >Add rectangle</button
      >
      <button
        type="button"
        onclick={() => addDefaultGeometry('polygon')}
        class="min-h-11 rounded-md border border-border bg-surface px-3 text-xs font-medium text-fg hover:border-accent hover:text-accent-strong"
        >Add polygon</button
      >
    </div>

    {#if rows.length === 0 && brokenRows.length === 0}
      <p class="text-[12px] italic text-fg-faint">
        No regions yet. Use the stage tools or add a keyboard-ready default shape above.
      </p>
    {:else if rows.length > 0}
      <!-- One CARD per region, ALL options visible inline. Clicking a card selects
           it (highlights the stage + timeline via selectedRegionId); the shared
           write helpers persist every edit. -->
      <div class="flex flex-col gap-2.5">
        {#each rows as { output, region } (output.id)}
          {@const color = colorForRegion(output)}
          {@const isSel = $selectedRegionId === output.id}
          {@const err = windowErrors[output.id]}
          <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
          <div
            data-region-selection-keep
            data-video-region-row={output.id}
            tabindex="-1"
            onfocusin={() => selectedRegionId.set(output.id)}
            onclick={() => selectedRegionId.set(output.id)}
            oncontextmenu={(event) => openActions(event, output.id)}
            class="region-card rounded-xl border p-3 transition-colors {isSel
              ? 'border-accent bg-accent/[0.06] ring-1 ring-inset ring-accent/40'
              : 'border-border/70 bg-transparent hover:border-border-strong hover:bg-surface/40'}"
          >
            <!-- header: swatch, inline-editable name, delete -->
            <div class="flex items-center gap-2">
              <span
                class="h-3.5 w-3.5 shrink-0 rounded-full"
                style="background-color:{color}"
                aria-hidden="true"
              ></span>
              <input
                aria-label="Region label"
                value={output.label ?? ''}
                onchange={(e) =>
                  renameRegion(node, output.id, (e.target as HTMLInputElement).value)}
                onfocus={() => selectedRegionId.set(output.id)}
                placeholder="Region label…"
                class="min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-2 py-1 text-[13px] font-medium coarse:min-h-11 text-fg placeholder:text-fg-faint transition-colors hover:border-border hover:bg-inset/30 focus:border-accent focus:bg-inset/50 focus:outline-none focus:ring-[3px] focus:ring-accent/15"
              />
              <!-- Go to region in video (owner 2026-08-05): move the preview's
                   playhead to this region's start and select it — the same jump a
                   timeline-bar click performs, reachable from the management
                   surface. Never starts playback. Disabled (with the reason in its
                   tooltip) whenever no ready video stage is mounted, so it can't
                   claim a jump it wouldn't make. -->
              <button
                type="button"
                disabled={!$videoStageSeekable}
                onclick={(e) => {
                  e.stopPropagation();
                  goToRegionInVideo(output.id);
                }}
                class="shrink-0 rounded-md p-1 text-fg-faint coarse:min-h-11 coarse:min-w-11 transition-colors hover:bg-inset hover:text-accent disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-fg-faint"
                title={$videoStageSeekable
                  ? `Go to region in video (${timeValue(region.start)}s)`
                  : "Go to region in video: the video preview isn't ready yet"}
                aria-label="Go to region in video: {output.label || 'region'}"
              >
                <svg
                  class="h-3.5 w-3.5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  aria-hidden="true"
                >
                  <path stroke-linecap="round" stroke-linejoin="round" d="M4 12h10" />
                  <path stroke-linecap="round" stroke-linejoin="round" d="M11 8l4 4-4 4" />
                  <path stroke-linecap="round" stroke-linejoin="round" d="M19 5.5v13" />
                </svg>
              </button>
              <button
                type="button"
                onclick={(event) => openActionsFromButton(event, output.id)}
                class="shrink-0 rounded-md p-1 text-lg leading-none text-fg-faint coarse:min-h-11 coarse:min-w-11 transition-colors hover:bg-inset hover:text-fg"
                title="Region actions"
                aria-label="Actions for region {output.label || ''}"
                aria-haspopup="menu">⋯</button
              >
            </div>

            <SpatialGeometryEditor
              geometry={region.geometry}
              minimumSpan={MIN_VIDEO_REGION_SIZE}
              label={output.label || 'region'}
              onCommit={(geometry) => updateRegion(node, output.id, { ...region, geometry })}
            />

            <!-- options: live window + reveal + show-label + pause, all visible.
                 reveal is PRESENTATION, ORTHOGONAL to the logic GATE: hover/hidden
                 still RENDER a clickable hotspot; a gate hides it entirely. Defaults
                 ('always' / show label) persist as ABSENT fields so the JSON stays
                 lean and old players ignore them. -->
            <div
              class="region-options mt-2.5 flex flex-wrap items-start gap-x-4 gap-y-3 text-[12px]"
            >
              <div class="w-full max-w-[15rem] flex-none" data-region-window>
                <p
                  class="region-group-heading flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-fg-faint"
                >
                  <svg
                    data-region-group-icon="window"
                    class="h-3 w-3"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.5"
                    aria-hidden="true"
                  >
                    <circle cx="8" cy="8" r="5.5" />
                    <path stroke-linecap="round" stroke-linejoin="round" d="M8 4.75V8l2.25 1.5" />
                  </svg>
                  Window
                </p>
                <div class="mt-1 grid w-full grid-cols-[1fr_auto_1fr] items-end gap-2">
                  <label class="min-w-0">
                    <span
                      class="text-[10px] font-semibold uppercase tracking-[0.12em] text-fg-faint"
                      >From</span
                    >
                    <span class="relative mt-1 flex items-center">
                      <input
                        aria-label="From: {output.label || 'region'}"
                        type="number"
                        min="0"
                        step="0.1"
                        value={timeValue(region.start)}
                        onclick={(e) => e.stopPropagation()}
                        onchange={(e) => {
                          const el = e.target as HTMLInputElement;
                          const start = roundVideoTime(Number(el.value) || 0);
                          if (region.end !== null && start >= region.end) {
                            setErr(
                              output.id,
                              `start must be before end (${timeValue(region.end)}s)`
                            );
                            el.value = timeValue(region.start);
                            return;
                          }
                          clearErr(output.id);
                          updateRegion(node, output.id, { ...region, start });
                        }}
                        class="time-input w-full rounded-md border border-transparent bg-transparent px-2 py-1 pr-6 text-right coarse:min-h-11 text-[12.5px] tabular-nums text-fg transition-colors hover:border-border hover:bg-inset/30 focus:border-accent focus:bg-inset/50 focus:outline-none focus:ring-[3px] focus:ring-accent/15"
                      />
                      <span class="pointer-events-none absolute right-2 text-[11px] text-fg-faint"
                        >s</span
                      >
                    </span>
                  </label>
                  <span class="pb-1.5 text-fg-faint" aria-hidden="true">→</span>
                  <label class="min-w-0">
                    <span
                      class="text-[10px] font-semibold uppercase tracking-[0.12em] text-fg-faint"
                      >To</span
                    >
                    <span class="relative mt-1 flex items-center">
                      <input
                        aria-label="To: {output.label || 'region'}"
                        type="number"
                        min="0"
                        step="0.1"
                        placeholder="end"
                        value={timeValue(region.end)}
                        onclick={(e) => e.stopPropagation()}
                        onchange={(e) => {
                          const el = e.target as HTMLInputElement;
                          const v = el.value;
                          if (v === '') {
                            clearErr(output.id);
                            updateRegion(node, output.id, { ...region, end: null });
                            return;
                          }
                          const end = roundVideoTime(Number(v) || 0);
                          if (end <= region.start) {
                            setErr(
                              output.id,
                              `end must be after start (${timeValue(region.start)}s)`
                            );
                            el.value = timeValue(region.end);
                            return;
                          }
                          clearErr(output.id);
                          updateRegion(node, output.id, { ...region, end });
                        }}
                        class="time-input w-full rounded-md border border-transparent bg-transparent px-2 py-1 pr-6 text-right coarse:min-h-11 text-[12.5px] tabular-nums text-fg placeholder:text-fg-faint transition-colors hover:border-border hover:bg-inset/30 focus:border-accent focus:bg-inset/50 focus:outline-none focus:ring-[3px] focus:ring-accent/15"
                      />
                      <span class="pointer-events-none absolute right-2 text-[11px] text-fg-faint"
                        >s</span
                      >
                    </span>
                  </label>
                </div>
              </div>

              <div class="min-w-[17rem] max-w-[26rem] flex-1" data-region-behavior>
                <p
                  class="region-group-heading flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-fg-faint"
                >
                  <svg
                    data-region-group-icon="behavior"
                    class="h-3 w-3"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.5"
                    aria-hidden="true"
                  >
                    <path
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      d="M1.75 8s2.25-3.75 6.25-3.75S14.25 8 14.25 8 12 11.75 8 11.75 1.75 8 1.75 8Z"
                    />
                    <circle cx="8" cy="8" r="1.5" />
                  </svg>
                  Behavior
                </p>
                <div
                  class="region-behavior-fields mt-1 flex max-w-full flex-wrap items-end gap-x-3 gap-y-1"
                >
                  <div class="w-36 min-w-0">
                    <span
                      class="text-[10px] font-semibold uppercase tracking-[0.12em] text-fg-faint"
                      >Reveal</span
                    >
                    <LogicPicker
                      class="mt-1 w-full coarse:min-h-11"
                      value={region.reveal ?? 'always'}
                      options={REVEAL_OPTIONS}
                      quiet
                      ariaLabel="Reveal: {output.label || 'region'}"
                      onchange={(v) => {
                        const next = { ...region };
                        if (v === 'hover' || v === 'hidden') next.reveal = v;
                        else delete next.reveal;
                        updateRegion(node, output.id, next);
                      }}
                    />
                  </div>
                  <label
                    class="inline-flex min-h-[29px] items-center coarse:min-h-11 gap-1.5 self-end rounded-md px-1 py-1 text-fg-muted transition-colors hover:bg-inset/25 hover:text-fg"
                  >
                    <input
                      type="checkbox"
                      checked={region.showLabel ?? true}
                      onclick={(e) => e.stopPropagation()}
                      onchange={(e) => {
                        const next = { ...region };
                        if ((e.target as HTMLInputElement).checked) delete next.showLabel;
                        else next.showLabel = false;
                        updateRegion(node, output.id, next);
                      }}
                      class="h-3.5 w-3.5 rounded text-accent focus:ring-accent"
                    />
                    show label
                  </label>
                  <label
                    class="inline-flex min-h-[29px] items-center coarse:min-h-11 gap-1.5 self-end rounded-md px-1 py-1 text-fg-muted transition-colors hover:bg-inset/25 hover:text-fg"
                  >
                    <input
                      type="checkbox"
                      checked={region.pause === true}
                      onclick={(e) => e.stopPropagation()}
                      onchange={(e) =>
                        updateRegion(node, output.id, {
                          ...region,
                          pause: (e.target as HTMLInputElement).checked,
                        })}
                      class="h-3.5 w-3.5 rounded text-accent focus:ring-accent"
                    />
                    pause here
                  </label>
                </div>
              </div>
              {#if err}
                <p class="w-full text-[11px] text-failure" role="alert">{err}</p>
              {/if}
            </div>
          </div>
        {/each}
      </div>
    {/if}

    <!-- Broken regions: area outputs with missing/invalid geometry (round 2). They
         don't render on the stage or timeline, so surface them here with a Delete
         so the author can clear the debris. -->
    {#if brokenRows.length > 0}
      <div class="flex flex-col gap-1 border-t border-border pt-2">
        <p class="text-[11px] font-medium text-fg-faint">Broken regions</p>
        {#each brokenRows as output (output.id)}
          <div class="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-surface-2/40">
            <span
              class="h-3 w-3 shrink-0 rounded-full border border-dashed border-border-strong"
              aria-hidden="true"
            ></span>
            <span class="min-w-0 flex-1 truncate text-[13px] text-fg-muted">
              {output.label || 'Region'}
              <span class="text-[11px] text-fg-faint">: no valid geometry</span>
            </span>
            <button
              type="button"
              onclick={() =>
                deleteRegionTarget({ nodeId, outputId: output.id, mediaKind: 'video' })}
              class="shrink-0 rounded-md p-1 text-fg-faint coarse:min-h-11 coarse:min-w-11 transition-colors hover:text-failure"
              title="Delete this broken region"
              aria-label="Delete broken region {output.label || ''}"
            >
              <svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
        {/each}
      </div>
    {/if}
  </div>
{/if}

<style>
  .region-card {
    container-type: inline-size;
  }

  @container (max-width: 31rem) {
    .region-options {
      row-gap: 0.5rem;
    }

    [data-region-window] {
      width: 15rem;
      max-width: 100%;
      flex: 0 0 15rem;
    }

    [data-region-behavior] {
      min-width: 0;
      max-width: none;
      flex: 0 0 100%;
    }

    .region-group-heading {
      display: none;
    }

    .region-behavior-fields {
      margin-top: 0;
    }
  }

  .time-input {
    appearance: textfield;
  }

  .time-input::-webkit-inner-spin-button,
  .time-input::-webkit-outer-spin-button {
    margin: 0;
    appearance: none;
  }
</style>
