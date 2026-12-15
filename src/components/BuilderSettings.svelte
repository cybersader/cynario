<script lang="ts">
  // Builder Settings; flat + visual. No boxed cards: spacious sections, the
  // visual choices (Theme, Grid) are *previews you click*, toggles are a clean
  // hairline list, and the rarely-touched enums sit quietly at the bottom.
  // Reads the global `settings` store and label maps directly.
  import { Select, Switch, Segmented, Input } from '@/lib/ui';
  import DesktopLayoutThumbnail from './DesktopLayoutThumbnail.svelte';
  import MobileLayoutThumbnail from './MobileLayoutThumbnail.svelte';
  import LayoutDirectionThumbnail from './LayoutDirectionThumbnail.svelte';
  import {
    settings,
    updateSetting,
    PRESENCE_COLORS,
    type LayoutDirection,
    type LayoutEngine,
    type MobileLayout,
    type MobileMode,
    type DesktopLayout,
    type GridVariant,
    type MarkupParserId,
    type ChipOverflowMode,
    mobileLayoutLabels,
    mobileModeLabels,
    desktopLayoutLabels,
    SCENE_TAB_OVERFLOW_MODES,
    sceneTabOverflowLabels,
    type SceneTabOverflowMode,
    EDIT_PREVIEW_PLACEMENTS,
    editPreviewPlacementLabels,
    type EditPreviewPlacement,
    CHIP_CLICK_GESTURES,
    chipClickGestureLabels,
    type ChipClickGesture,
    FOCUS_MODES,
    focusModeLabels,
    type FocusMode,
  } from '@/stores/settingsStore';
  import { layoutEngineLabels } from '@/lib/layoutEngines';
  import AppThemePicker from './AppThemePicker.svelte';
  import { currentScenario, updateMeta, updateSettings } from '@/stores/scenarioStore';
  import { THEME_PRESETS, THEME_CONTRACT_VERSION } from '@/lib/theme/scenarioTheme';
  import { startTour } from '@/stores/tourStore';
  import ScenarioCoverEditor from './scenario-cover/ScenarioCoverEditor.svelte';
  import ScenarioFacilitationSettings from './ScenarioFacilitationSettings.svelte';
  import ScenarioDetailsSettings from './ScenarioDetailsSettings.svelte';
  import PlayerPresentationSettings from './PlayerPresentationSettings.svelte';
  import { getTour } from '@/lib/tours/tourRegistry';
  import type { SettingsSection } from '@/lib/builderSettingsSections';
  import type { AuthoredPresentationMode } from '@/stores/lensNavStore';
  import SettingsIcon from './SettingsIcon.svelte';

  // `onReplayTour` closes the host's Settings panel before starting the tour, since
  // the tour's dim backdrop would otherwise sit in front of Settings, stranding
  // it open underneath. Optional so this stays a self-contained component in
  // any other host.
  let {
    onReplayTour,
    section,
    presentationTarget,
    onopendocument,
  }: {
    onReplayTour?: () => void;
    section?: SettingsSection;
    presentationTarget?: AuthoredPresentationMode;
    onopendocument?: (id: string, startEditing?: boolean) => void;
  } = $props();

  // All four topologies ship (owner decision 2026-08-15); the default leads the
  // list. Which one a Scene actually uses is resolved per Mode and width by
  // `resolveWorkspaceTopology`; Image and Video open on the centre stage even
  // when this picker says Preview tab.
  const desktopLayoutOptions = Object.entries(desktopLayoutLabels);

  const grids: { value: GridVariant; label: string }[] = [
    { value: 'dots', label: 'Dots' },
    { value: 'lines', label: 'Lines' },
    { value: 'cross', label: 'Cross' },
  ];
  function setGrid(v: GridVariant) {
    settings.update((s) => ({ ...s, gridVariant: v }));
  }

  const videoLoading = $derived(
    $settings.autoLoadRemoteVideos === null
      ? 'ask'
      : $settings.autoLoadRemoteVideos
        ? 'auto'
        : 'click'
  );
  function setVideoLoading(value: string) {
    updateSetting('autoLoadRemoteVideos', value === 'ask' ? null : value === 'auto');
  }

  // Scenario theme (Slice 1); a per-scenario preset, distinct from the app
  // light/dark above. Presets are placeholders to A/B; the color model stays
  // owner-gated. 'default' clears the override (content inherits app tokens).
  const scenarioPreset = $derived($currentScenario?.settings?.theme?.preset ?? 'default');
  function setScenarioPreset(id: string) {
    updateSettings({
      theme: id === 'default' ? undefined : { v: THEME_CONTRACT_VERSION, preset: id },
    });
  }
</script>

<div class="space-y-7">
  {#if !section || section === 'appearance'}
    <AppThemePicker />
  {/if}

  {#if !section || section === 'player-defaults' || section === 'participant-comfort' || section === 'scenario-presentation'}
    <PlayerPresentationSettings {section} targetMode={presentationTarget} />
  {/if}

  {#if $currentScenario && (!section || section === 'details')}
    <ScenarioDetailsSettings quiet={!!section} />
  {/if}

  {#if $currentScenario && (!section || section === 'theme')}
    <section
      class="flex flex-wrap items-center justify-between gap-3 border-t border-border py-4"
      aria-label="Scenario theme"
    >
      <p class="text-sm font-medium text-fg">Content theme</p>
      <div class="flex flex-wrap rounded-lg bg-surface p-1">
        {#each THEME_PRESETS as p (p.id)}
          <button
            type="button"
            onclick={() => setScenarioPreset(p.id)}
            aria-pressed={scenarioPreset === p.id}
            title={`${p.label}: ${p.hint}`}
            aria-label={p.label}
            class="flex min-h-11 items-center gap-2 rounded-md px-3 text-xs font-medium text-fg-muted hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent {scenarioPreset ===
            p.id
              ? 'bg-surface-2 text-fg'
              : ''}"
          >
            <span
              class="h-3 w-3 shrink-0 rounded-full border border-border-strong"
              style={p.theme.light?.accent ? `background: rgb(${p.theme.light.accent})` : undefined}
            ></span>
            <span>{p.label}</span>
          </button>
        {/each}
      </div>
    </section>
  {/if}
  {#if $currentScenario && (!section || section === 'cover')}
    <ScenarioCoverEditor
      scenario={$currentScenario}
      onupdate={(cover) => updateMeta({ cover })}
      quiet={!!section}
    />
  {/if}
  {#if $currentScenario && (!section || section === 'facilitation')}
    <ScenarioFacilitationSettings {onopendocument} />
  {/if}

  {#if !section || section === 'presence'}
    <!-- PRESENCE (dd-2026-07-12); how you show up in the avatar stack. Real,
       editable data: today it's just you, but it's the same identity a
       future live-collaboration layer would show to peers. -->
    <section>
      {#if !section}<p
          class="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-fg-faint"
        >
          Your presence
        </p>{/if}
      <div class="flex items-center gap-3">
        <span
          class="grid h-11 w-11 flex-none place-items-center rounded-full text-xs font-bold text-white"
          style="background-color: {$settings.avatarColor};"
          aria-hidden="true"
        >
          {($settings.displayName.trim() || 'You').slice(0, 2).toUpperCase()}
        </span>
        <Input
          value={$settings.displayName}
          oninput={(e) => updateSetting('displayName', e.currentTarget.value)}
          placeholder="You"
          maxlength={40}
          aria-label="Your display name"
          class="max-w-[16rem]"
        />
      </div>
      <div class="mt-3 flex flex-wrap gap-2">
        {#each PRESENCE_COLORS as color (color)}
          <button
            type="button"
            onclick={() => updateSetting('avatarColor', color)}
            aria-label={`Use avatar color ${color}`}
            title={`Use avatar color ${color}`}
            aria-pressed={$settings.avatarColor === color}
            class="h-8 w-8 rounded-full transition-transform {$settings.avatarColor === color
              ? 'ring-2 ring-accent ring-offset-2 ring-offset-surface'
              : 'hover:scale-110'}"
            style="background-color: {color};"
          ></button>
        {/each}
      </div>
      <p class="mt-2.5 text-xs leading-snug text-fg-faint">
        This name and color show up wherever presence is shown: today just your own avatar; later,
        the same identity peers would see once live collaboration ships.
      </p>
    </section>
  {/if}

  {#if !section || section === 'canvas'}
    <!-- CANVAS; toggles as a clean hairline list -->
    <section>
      {#if !section}<p
          class="mb-1 text-[11px] font-semibold uppercase tracking-wider text-fg-faint"
        >
          Canvas
        </p>{/if}
      <!-- Each option leads with an icon + a plain-language line: "minimap",
         "edge labels", "grid" are jargon to a first-time author, so say what
         they do, not just their name. -->
      <div class="divide-y divide-border">
        <label class="flex cursor-pointer items-start justify-between gap-3 py-3">
          <span class="flex min-w-0 items-start gap-3">
            <svg
              class="mt-0.5 h-5 w-5 shrink-0 text-fg-faint"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="1.7"
                d="M9 6.75V15m6-6v8.25m.503 3.498l4.875-2.437c.381-.19.622-.58.622-1.006V4.82c0-.836-.88-1.38-1.628-1.006l-3.869 1.934c-.317.159-.69.159-1.006 0L9.503 3.252a1.125 1.125 0 00-1.006 0L3.622 5.689C3.24 5.88 3 6.27 3 6.695V19.18c0 .836.88 1.38 1.628 1.006l3.869-1.934c.317-.159.69-.159 1.006 0l4.994 2.497c.317.158.69.158 1.006 0z"
              />
            </svg>
            <span class="min-w-0">
              <span class="block text-sm text-fg">Minimap</span>
              <span class="block text-xs leading-snug text-fg-faint"
                >A small bird's-eye map of the whole graph in the corner. Click it to jump around a
                big scenario.</span
              >
            </span>
          </span>
          <Switch
            class="mt-0.5"
            checked={$settings.showMinimap}
            onchange={(e) =>
              settings.update((s) => ({ ...s, showMinimap: e.currentTarget.checked }))}
          />
        </label>
        <label class="flex cursor-pointer items-start justify-between gap-3 py-3">
          <span class="flex min-w-0 items-start gap-3">
            <svg
              class="mt-0.5 h-5 w-5 shrink-0 text-fg-faint"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="1.7"
                d="M12 9v6m3-3H9m12 0a9 9 0 11-18 0 9 9 0 0118 0z"
              />
            </svg>
            <span class="min-w-0">
              <span class="block text-sm text-fg">Follow new node</span>
              <span class="block text-xs leading-snug text-fg-faint"
                >When adding a node lands it outside the current view, ease the canvas over to it
                instead of leaving it off-screen.</span
              >
            </span>
          </span>
          <Switch
            class="mt-0.5"
            checked={$settings.followNewNode}
            onchange={(e) =>
              settings.update((s) => ({ ...s, followNewNode: e.currentTarget.checked }))}
          />
        </label>
        <label class="flex cursor-pointer items-start justify-between gap-3 py-3">
          <span class="flex min-w-0 items-start gap-3">
            <svg
              class="mt-0.5 h-5 w-5 shrink-0 text-fg-faint"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="1.7"
                d="M9.568 3H5.25A2.25 2.25 0 003 5.25v4.318c0 .597.237 1.17.659 1.591l9.581 9.581c.699.699 1.78.872 2.607.33a18.095 18.095 0 005.223-5.223c.542-.827.369-1.908-.33-2.607L11.16 3.66A2.25 2.25 0 009.568 3z"
              />
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="1.7"
                d="M6 6h.008v.008H6V6z"
              />
            </svg>
            <span class="min-w-0">
              <span class="block text-sm text-fg">Edge labels</span>
              <span class="block text-xs leading-snug text-fg-faint"
                >Show the text on each connection between nodes (e.g. the choice that leads down
                that path).</span
              >
            </span>
          </span>
          <Switch
            class="mt-0.5"
            checked={$settings.showEdgeLabels}
            onchange={(e) =>
              settings.update((s) => ({ ...s, showEdgeLabels: e.currentTarget.checked }))}
          />
        </label>
        <label class="flex cursor-pointer items-start justify-between gap-3 py-3">
          <span class="flex min-w-0 items-start gap-3">
            <svg
              class="mt-0.5 h-5 w-5 shrink-0 text-fg-faint"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="1.7"
                d="M3.75 6A2.25 2.25 0 016 3.75h2.25A2.25 2.25 0 0110.5 6v2.25a2.25 2.25 0 01-2.25 2.25H6a2.25 2.25 0 01-2.25-2.25V6zM3.75 15.75A2.25 2.25 0 016 13.5h2.25a2.25 2.25 0 012.25 2.25V18a2.25 2.25 0 01-2.25 2.25H6A2.25 2.25 0 013.75 18v-2.25zM13.5 6a2.25 2.25 0 012.25-2.25H18A2.25 2.25 0 0120.25 6v2.25A2.25 2.25 0 0118 10.5h-2.25a2.25 2.25 0 01-2.25-2.25V6zM13.5 15.75a2.25 2.25 0 012.25-2.25H18a2.25 2.25 0 012.25 2.25V18A2.25 2.25 0 0118 20.25h-2.25A2.25 2.25 0 0113.5 18v-2.25z"
              />
            </svg>
            <span class="min-w-0">
              <span class="block text-sm text-fg">Grid</span>
              <span class="block text-xs leading-snug text-fg-faint"
                >A faint background pattern behind the canvas to help you line nodes up.</span
              >
            </span>
          </span>
          <Switch
            class="mt-0.5"
            checked={$settings.showGrid}
            onchange={(e) => settings.update((s) => ({ ...s, showGrid: e.currentTarget.checked }))}
          />
        </label>
      </div>

      {#if $settings.showGrid}
        <!-- Grid style; visual pattern tiles -->
        <div
          class="mt-3 flex w-fit gap-1 rounded-lg bg-surface p-1"
          role="group"
          aria-label="Grid style"
        >
          {#each grids as g (g.value)}
            <button
              type="button"
              onclick={() => setGrid(g.value)}
              aria-pressed={$settings.gridVariant === g.value}
              aria-label={g.label}
              title={g.label}
              class="h-11 w-11 rounded-md p-2 hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent {$settings.gridVariant ===
              g.value
                ? 'bg-surface-2 text-accent-strong'
                : 'text-fg-muted'}"
            >
              <div class="h-7 overflow-hidden rounded-md bg-canvas">
                <svg class="h-full w-full text-fg-faint" aria-hidden="true">
                  <defs>
                    <pattern id="gp-{g.value}" width="9" height="9" patternUnits="userSpaceOnUse">
                      {#if g.value === 'dots'}
                        <circle cx="2" cy="2" r="1" fill="currentColor" />
                      {:else if g.value === 'lines'}
                        <path d="M9 0H0V9" fill="none" stroke="currentColor" stroke-width="0.6" />
                      {:else}
                        <path
                          d="M4.5 2.5V6.5M2.5 4.5H6.5"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="0.7"
                        />
                      {/if}
                    </pattern>
                  </defs>
                  <rect width="100%" height="100%" fill="url(#gp-{g.value})" />
                </svg>
              </div>
            </button>
          {/each}
        </div>
      {/if}
    </section>
  {/if}

  {#if !section || section === 'behavior'}
    <!-- BEHAVIOR; the rarely-touched enums, quiet -->
    <section>
      {#if !section}<p
          class="mb-3 text-[11px] font-semibold uppercase tracking-wider text-fg-faint"
        >
          Behavior
        </p>{/if}
      <div class="space-y-4">
        <div>
          <span class="mb-1 block text-sm text-fg">Layout direction</span>
          <span class="mb-1.5 block text-xs leading-snug text-fg-faint"
            >Which way the graph flows when nodes are auto-arranged: top-to-bottom or left-to-right.</span
          >
          <!-- The most literally spatial setting in the panel: both option names
             describe a picture, so the picture beats the name. Same card
             vocabulary as Desktop layout below. -->
          <div
            class="flex w-fit max-w-full flex-wrap gap-1 rounded-lg bg-surface p-1"
            role="group"
            aria-label="Layout direction"
          >
            {#each [['TB', 'Top to bottom'], ['LR', 'Left to right']] as [val, label] (val)}
              <button
                type="button"
                data-layout-direction={val}
                aria-pressed={$settings.layoutDirection === val}
                onclick={() => updateSetting('layoutDirection', val as LayoutDirection)}
                class="layout-option w-[3.75rem]"
                aria-label={label}
                title={label}
              >
                <LayoutDirectionThumbnail direction={val as LayoutDirection} />
              </button>
            {/each}
          </div>
        </div>

        <div>
          <label class="mb-1 block text-sm text-fg" for="setting-layout-engine">Layout engine</label
          >
          <span class="mb-1.5 block text-xs leading-snug text-fg-faint"
            >The algorithm behind Auto-layout. <strong>ELK</strong> routes edges around each other on
            wide fan-outs instead of crossing straight through; Dagre is the lighter-weight default.</span
          >
          <Select
            id="setting-layout-engine"
            class="w-full"
            value={$settings.layoutEngine}
            onchange={(e) =>
              settings.update((s) => ({
                ...s,
                layoutEngine: (e.target as HTMLSelectElement).value as LayoutEngine,
              }))}
          >
            {#each Object.entries(layoutEngineLabels) as [val, label] (val)}
              <option value={val}>{label}</option>
            {/each}
          </Select>
        </div>

        <div>
          <label class="mb-1 block text-sm text-fg" for="setting-mobile-mode">Mobile mode</label>
          <span class="mb-1.5 block text-xs leading-snug text-fg-faint"
            >Which app a phone opens into. <strong>Lightweight reader</strong> is play/review +
            inline edits (scene text, choice labels): no canvas. <strong>Full authoring</strong> is the
            whole builder, one column. A chip in the mobile chrome switches live too.</span
          >
          <Segmented
            value={$settings.mobileMode}
            options={Object.entries(mobileModeLabels).map(([value, label]) => ({ value, label }))}
            onchange={(v) => settings.update((s) => ({ ...s, mobileMode: v as MobileMode }))}
          />
        </div>
        <div>
          <span class="mb-1 block text-sm text-fg">Mobile layout</span>
          <span class="mb-1.5 block text-xs leading-snug text-fg-faint"
            >How the builder rearranges its panels on a phone-sized screen.</span
          >
          <!-- The difference between these three is entirely the bottom edge of
             the phone, which is exactly what the diagrams draw. -->
          <div
            id="setting-mobile-layout"
            class="flex w-fit max-w-full flex-wrap gap-1 rounded-lg bg-surface p-1"
            role="group"
            aria-label="Mobile layout"
          >
            {#each Object.entries(mobileLayoutLabels) as [val, label] (val)}
              <button
                type="button"
                data-mobile-layout={val}
                aria-pressed={$settings.mobileLayout === val}
                onclick={() => updateSetting('mobileLayout', val as MobileLayout)}
                class="layout-option w-16"
                aria-label={label}
                title={label}
              >
                <MobileLayoutThumbnail layout={val as MobileLayout} />
              </button>
            {/each}
          </div>
        </div>
        <div>
          <label class="mb-1 block text-sm text-fg" for="setting-desktop-layout"
            >Desktop layout</label
          >
          <span class="mb-1.5 block text-xs leading-snug text-fg-faint"
            >How the Scene editor is arranged: the diagrams show the centre column and the right
            rail, not the Explorer, which this setting does not move. <strong>Preview tab</strong>
            keeps the markup at full width and gives the preview the rail's full height. Image and Video
            Scenes open on the <strong>centre stage</strong> regardless, because a fixed-aspect
            stage is too cramped in a rail, so <strong>Preview tab</strong> is a policy rather than a
            single fixed shape.</span
          >
          <!-- Cards, not a dropdown (owner, 2026-08-17): this choice is entirely
             about the placement and proportion of editor surfaces, which a tiny
             diagram conveys and a name does not. Same selected-state treatment as
             the Theme and Grid pickers above, so the screen has one visual
             vocabulary for "pick a look". -->
          <div
            id="setting-desktop-layout"
            class="flex w-fit max-w-full flex-wrap gap-1 rounded-lg bg-surface p-1"
            role="group"
            aria-label="Desktop layout"
          >
            {#each desktopLayoutOptions as [val, label] (val)}
              <button
                type="button"
                data-desktop-layout={val}
                aria-pressed={$settings.desktopLayout === val}
                onclick={() => updateSetting('desktopLayout', val as DesktopLayout)}
                class="layout-option w-20"
                aria-label={label}
                title={label}
              >
                <DesktopLayoutThumbnail layout={val as DesktopLayout} />
              </button>
            {/each}
          </div>
        </div>
      </div>
    </section>
  {/if}

  {#if !section || section === 'editor'}
    <section>
      {#if !section}<p
          class="mb-1 text-[11px] font-semibold uppercase tracking-wider text-fg-faint"
        >
          Editor
        </p>{/if}
      <div class="divide-y divide-border">
        <label class="flex cursor-pointer items-start justify-between gap-3 py-3">
          <span class="min-w-0">
            <span class="block text-sm text-fg">Nested condition groups</span>
            <span class="block text-xs leading-snug text-fg-faint"
              >Author conditions as nested AND/OR groups (indentation is the grouping) instead of
              one flat list.</span
            >
          </span>
          <Switch
            class="mt-0.5"
            checked={$settings.conditionGroups}
            onchange={(e) =>
              settings.update((s) => ({ ...s, conditionGroups: e.currentTarget.checked }))}
          />
        </label>

        <label class="flex cursor-pointer items-start justify-between gap-3 py-3">
          <span class="min-w-0">
            <span class="block text-sm text-fg">Live preview</span>
            <span class="block text-xs leading-snug text-fg-faint"
              >Render headings, bold/italic, and callouts inline in the Scene editor instead of raw
              markup. The construct under your cursor reveals its raw source for editing.</span
            >
          </span>
          <Switch
            class="mt-0.5"
            checked={$settings.livePreview}
            onchange={(e) =>
              settings.update((s) => ({ ...s, livePreview: e.currentTarget.checked }))}
          />
        </label>
      </div>
    </section>
  {/if}

  {#if !section || section === 'privacy'}
    <section>
      {#if !section}<p
          class="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-fg-faint"
        >
          Privacy
        </p>{/if}
      <div>
        <span class="mb-1 block text-sm text-fg">Remote video loading</span>
        <span class="mb-1.5 block text-xs leading-snug text-fg-faint">
          YouTube and other third-party video hosts receive your network request when their player
          loads. Local uploads and videos served by this Cynario site load immediately.
        </span>
        <Segmented
          class="w-full"
          value={videoLoading}
          options={[
            { value: 'ask', label: 'Ask first' },
            { value: 'auto', label: 'Auto-load' },
            { value: 'click', label: 'Click to load' },
          ]}
          onchange={setVideoLoading}
        />
      </div>
    </section>
  {/if}

  {#if !section || section === 'lab'}
    <!-- LAB; experimental, opt-in. The markup-engine bake-off: switch which
       parser backend renders Scene content, in BOTH the builder preview and the
       player (both read `$settings.markupParser`). Default stays Legacy; the
       Markdoc and remark backends are real and render differently; including
       the placement markers, which ONLY Markdoc renders (measured; see
       `placementMarkers` in scene-editor/airy/markupCapabilities.ts). -->
    <section>
      <p class="mb-3 text-[11px] font-semibold uppercase tracking-wider text-fg-faint">
        Lab
        <span
          class="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-700 dark:bg-amber-900/40 dark:text-amber-300"
          >Experimental</span
        >
      </p>
      <!-- Owner, 2026-08-18: variants live in a SEPARATE experimental section rather
         than interleaved with settled settings. This is that section - every
         "ship three behaviours and consolidate later" setting belongs here, which
         also makes the eventual cull a matter of deleting a section instead of
         hunting markers across the screen. -->
      <p class="mb-3 text-xs leading-snug text-fg-faint">
        Behaviours still being chosen between. Expect these to change or disappear once one wins.
      </p>
      <div>
        <span class="mb-1 block text-sm text-fg">Markup engine</span>
        <span class="mb-1.5 block text-xs leading-snug text-fg-faint"
          >Which parser renders Scene content in the <strong>builder preview</strong> and the
          <strong>player</strong>. <strong>Markdoc</strong> is the shipped default;
          <strong>Legacy</strong>
          and <strong>remark</strong> are live bake-off backends. Flip between them to feel each
          (they render differently, e.g. remark supports <code>[[wiki links]]</code>, and only
          Markdoc renders placed choice and input markers).</span
        >
        <Segmented
          class="w-full"
          value={$settings.markupParser}
          options={[
            { value: 'legacy', label: 'Legacy' },
            { value: 'markdoc', label: 'Markdoc' },
            { value: 'remark', label: 'remark' },
          ]}
          onchange={(v) => settings.update((s) => ({ ...s, markupParser: v as MarkupParserId }))}
        />
      </div>

      <!-- Experimental variants; opt-in, default off. -->
      <label
        class="mt-2 flex cursor-pointer items-start justify-between gap-3 border-t border-border py-3"
      >
        <span class="min-w-0">
          <span class="block text-sm text-fg">State-aware preview (Lens)</span>
          <span class="block text-xs leading-snug text-fg-faint"
            >Show start-of-scenario values and true/false condition results in the player preview.
            Expand a result to see operand reads; hidden or disabled choices include a hint to
            reveal or enable them. The preview is unchanged when this is off.</span
          >
        </span>
        <Switch
          class="mt-0.5"
          checked={$settings.lensPreview}
          onchange={(e) => settings.update((s) => ({ ...s, lensPreview: e.currentTarget.checked }))}
        />
      </label>

      <!-- Edit/Preview placement (owner, 2026-08-17): several placements shipped
         together, because the complaint was that the switch sits where nobody
         looks and that is only settled by living with the alternatives. A Select
         rather than a Segmented: four long labels do not fit the narrow panel. -->
      <div class="mt-2 border-t border-border py-3">
        <span class="mb-1 block text-sm text-fg">Edit / Preview switch</span>
        <span class="mb-1.5 block text-xs leading-snug text-fg-faint"
          >Where the centre-stage switch lives. Affects the <strong>Center stage</strong>
          arrangement only, which Image and Video use by default. Preview-tab, panes, split and the narrow
          Write/Preview/Inspector row are unchanged. <strong>P</strong> toggles it in every placement.</span
        >
        <Select
          id="setting-edit-preview-placement"
          class="w-full"
          value={$settings.editPreviewPlacement}
          onchange={(e) =>
            updateSetting(
              'editPreviewPlacement',
              (e.currentTarget as HTMLSelectElement).value as EditPreviewPlacement
            )}
        >
          {#each EDIT_PREVIEW_PLACEMENTS as placement (placement)}
            <option value={placement}>{editPreviewPlacementLabels[placement]}</option>
          {/each}
        </Select>
      </div>

      <!-- Scene-tab overflow A/B/C (owner, 2026-08-17): three behaviours shipped
         together so the owner can live with them before one is chosen. The
         default is the field convention; no editor wraps document tabs, because
         the tab set is unbounded. -->
      <div class="mt-2 border-t border-border py-3">
        <span class="mb-1 block text-sm text-fg">Open Scene tabs</span>
        <span class="mb-1.5 block text-xs leading-snug text-fg-faint"
          >What the Scene-tab strip does when it runs out of width.
          <strong>Scroll + menu</strong> keeps one row and adds a list of every open tab;
          <strong>Wrap rows</strong> grows extra rows instead; <strong>Shrink tabs</strong> squeezes them
          toward a minimum first.</span
        >
        <Segmented
          class="w-full"
          value={$settings.sceneTabOverflowMode}
          options={SCENE_TAB_OVERFLOW_MODES.map((m) => ({
            value: m,
            label: sceneTabOverflowLabels[m],
          }))}
          onchange={(v) => updateSetting('sceneTabOverflowMode', v as SceneTabOverflowMode)}
        />
      </div>

      <!-- Logic-chip click (owner report: click = builder, but reveal-raw =
         cursor-adjacent). Two mutually exclusive readings of one gesture; only
         real use settles it, so all three are here rather than one guessed. -->
      <div class="border-t border-border py-3">
        <span class="block text-sm text-fg">Clicking a logic chip</span>
        <span class="mb-2 block text-xs leading-snug text-fg-faint"
          >A chip can mean “open the builder” or “show me the raw text”. Pick which one the click
          does: the other stays available on double-click.</span
        >
        <div role="radiogroup" aria-label="Logic chip click">
          <Segmented
            class="w-full"
            value={$settings.chipClickGesture}
            options={CHIP_CLICK_GESTURES.map((g) => ({
              value: g,
              label: chipClickGestureLabels[g],
            }))}
            onchange={(v) => updateSetting('chipClickGesture', v as ChipClickGesture)}
          />
        </div>
      </div>

      <!-- Focus mode (owner report: deep-work space is cramped). How much should
         vanish is a taste question under real work, so the shapes ship side by
         side. Off keeps today's resize-handle-and-collapse behaviour. -->
      <div class="border-t border-border py-3">
        <span class="block text-sm text-fg">Focus action</span>
        <span class="mb-2 block text-xs leading-snug text-fg-faint"
          >Adds a <strong>Focus</strong> button to the Scene header that clears space for deep work.
          Escape leaves it, and nothing you collapsed yourself is disturbed. The two shapes only
          differ under
          <strong>Center stage</strong>, where the preview sits in the middle: in every other
          desktop layout the preview lives in the rail that focus already steps aside.</span
        >
        <div role="radiogroup" aria-label="Focus action">
          <Segmented
            class="w-full"
            value={$settings.focusMode}
            options={FOCUS_MODES.map((m) => ({ value: m, label: focusModeLabels[m] }))}
            onchange={(v) => updateSetting('focusMode', v as FocusMode)}
          />
        </div>
      </div>

      <!-- Chip overflow A/B (owner decision #11, 2026-08-10): temporary Lab axis
         until the owner picks a treatment from screenshots. Builder 5's control,
         merged around the graduated Live-preview toggle (which now lives in the
         normal settings section above; its old Lab copy is NOT duplicated). -->
      <div class="border-t border-border py-3">
        <span class="block text-sm text-fg">Narrow outcome chips</span>
        <span class="mb-2 block text-xs leading-snug text-fg-faint"
          >Compare the two narrow Explorer treatments before one graduates: keep one line with a
          middle ellipsis and hover tooltip, or show the full label across at most two lines.</span
        >
        <div role="radiogroup" aria-label="Narrow outcome chip overflow">
          <Segmented
            class="w-full"
            value={$settings.chipOverflowMode}
            options={[
              { value: 'truncate', label: 'Middle truncate' },
              { value: 'wrap', label: 'Two lines' },
            ]}
            onchange={(v) => updateSetting('chipOverflowMode', v as ChipOverflowMode)}
          />
        </div>
      </div>

      <label
        class="flex cursor-pointer items-start justify-between gap-3 border-t border-border py-3"
      >
        <span class="min-w-0">
          <span class="block text-sm text-fg">Collaborative text merge</span>
          <span class="block text-xs leading-snug text-fg-faint"
            >Merge concurrent edits to a Scene's prose (word-by-word) instead of last-writer-wins.
            Only affects Scene content while live collaboration is active. Every other field is
            unchanged.</span
          >
        </span>
        <Switch
          class="mt-0.5"
          checked={$settings.collabTextCrdt}
          onchange={(e) =>
            settings.update((s) => ({ ...s, collabTextCrdt: e.currentTarget.checked }))}
        />
      </label>
    </section>
  {/if}

  {#if !section || section === 'help'}
    <!-- Help; the onboarding tour's Settings escape hatch (dd-2026-07-11 §6),
       alongside the ⌘K "Show the builder tour" command. -->
    <section>
      {#if !section}<p
          class="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-fg-faint"
        >
          Help
        </p>{/if}
      <label class="flex cursor-pointer items-start justify-between gap-3 py-3">
        <span class="min-w-0">
          <span class="block text-sm text-fg">Onboarding hints</span>
          <span class="block text-xs leading-snug text-fg-faint"
            >A quiet nudge on the canvas while it's genuinely empty. Off hides it entirely.</span
          >
        </span>
        <Switch
          class="mt-0.5"
          checked={$settings.onboardingHints}
          onchange={(e) =>
            settings.update((s) => ({ ...s, onboardingHints: e.currentTarget.checked }))}
        />
      </label>
      <div class="flex items-center justify-between gap-3 border-t border-border py-3">
        <span class="min-w-0">
          <span class="block text-sm text-fg">Builder tour</span>
          <span class="block text-xs leading-snug text-fg-faint"
            >Replay the guided walkthrough. Build a scene, place a choice, wire it, test it.</span
          >
        </span>
        <button
          type="button"
          aria-label="Replay tour"
          title="Replay tour"
          class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-accent-strong hover:bg-surface-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          onclick={() => {
            onReplayTour?.();
            startTour(getTour('builder-first-run'));
          }}
        >
          <SettingsIcon name="play" />
        </button>
      </div>
    </section>
  {/if}
</div>

<style>
  .layout-option {
    @apply inline-flex min-h-11 items-center justify-center rounded-md p-1 text-fg-muted hover:bg-surface-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent;
  }
  .layout-option[aria-pressed='true'] {
    @apply bg-surface-2 text-accent-strong;
  }
</style>
