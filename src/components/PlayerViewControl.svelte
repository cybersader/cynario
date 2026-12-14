<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { settings, updateSetting } from '@/stores/settingsStore';
  import { initTheme, setTheme, theme } from '@/stores/themeStore';
  import { APP_THEME_OPTIONS } from '@/lib/theme/appTheme';
  import type { ScenarioNode } from '@/types/scenario';
  import {
    applyParticipantComfortPatch,
    DEFAULT_PLAYER_LAYOUT,
    normalizeParticipantComfort,
    resolvePlayerLayout,
    type ParticipantComfortPatch,
    type ViewerTextSize,
  } from '@/lib/presentation/presentationSettings';
  import {
    isSetAt,
    normalizeViewCascade,
    overrideBelow,
    resolveChoiceTextSize,
    resolveViewValue,
    sceneKey,
    setViewValue,
    type ViewKey,
    type ViewLevel,
    type ViewSceneType,
    type ViewTarget,
    type ViewValues,
  } from '@/lib/presentation/viewCascade';
  import { portal, popoverDismiss, popoverPosition } from '@/lib/ui/popoverPortal';
  import ThemeSwatch from './PlayerThemeSwatch.svelte';
  import ViewSettingGroup from './ViewSettingGroup.svelte';

  let {
    activeMode,
    touchFrame,
    align,
    scenarioId = null,
    sceneId = null,
    slideChoices = false,
  }: {
    /** The Slides Scene on screen ends in choice buttons. */
    slideChoices?: boolean;
    scenarioId?: string | null;
    sceneId?: string | null;
    activeMode: NonNullable<ScenarioNode['data']['sceneMode']> | null;
    touchFrame: boolean;
    align: 'left' | 'right';
  } = $props();

  const id = $props.id();
  const sizes = [
    { value: 'standard', label: 'Standard' },
    { value: 'large', label: 'Large' },
    { value: 'extra-large', label: 'Extra large' },
  ] as const satisfies readonly { value: ViewerTextSize; label: string }[];
  const comfort = $derived(normalizeParticipantComfort($settings.participantComfort));
  const decision = $derived(comfort.enabled ? comfort.decision : undefined);
  const layout = $derived(resolvePlayerLayout(comfort));
  const cascade = $derived(normalizeViewCascade($settings.viewCascade));
  /** Scene type on screen, if it has View settings of its own. */
  const sceneType = $derived<ViewSceneType | null>(
    activeMode === 'slides' || activeMode === 'decision' ? activeMode : null
  );
  const target = $derived<ViewTarget>({
    type: sceneType,
    scene: scenarioId && sceneId ? sceneKey(scenarioId, sceneId) : null,
  });
  const typeLabel = $derived(sceneType === 'decision' ? 'Decision scenes' : 'Slide scenes');
  const levels = $derived([
    { value: 'all', label: 'All scenes' },
    ...(sceneType ? [{ value: 'type', label: typeLabel }] : []),
    ...(target.scene && sceneType ? [{ value: 'scene', label: 'This Scene' }] : []),
  ] as { value: ViewLevel; label: string }[]);
  let level = $state<ViewLevel>('all');
  const editLevel = $derived<ViewLevel>(levels.some((l) => l.value === level) ? level : 'all');
  const showSlides = $derived(sceneType !== 'decision');
  const showDecision = $derived(sceneType !== 'slides');

  const textIcons = { standard: 'text-1', large: 'text-2', 'extra-large': 'text-3' } as const;
  const sectionClass = 'space-y-1.5 border-t border-border pt-2 mt-2.5';
  const scopeLine = $derived(
    editLevel === 'all'
      ? 'Changes apply to every scene.'
      : editLevel === 'type'
        ? `Changes apply to every ${sceneType === 'decision' ? 'Decision scene' : 'slide'} and replace All scenes.`
        : 'Changes apply to this Scene only.'
  );

  const levelNames: Record<ViewLevel, string> = {
    all: 'all scenes',
    type: 'this type',
    scene: 'this Scene',
  };
  function overrideName(at: ViewLevel): string {
    if (at === 'scene') return 'Set for this Scene';
    if (at === 'type') return sceneType === 'decision' ? 'Set for decisions' : 'Set for slides';
    return 'Set for all scenes';
  }

  function value<K extends ViewKey>(key: K) {
    return resolveViewValue(cascade, key, target, editLevel).value;
  }
  function labelOf(key: ViewKey, v: string): string {
    const lists: Record<ViewKey, readonly { value: string; label: string }[]> = {
      textSize: sizes,
      slideColors: slideColorOptions,
      slideSize: slideSizeOptions,
      decisionSize: decisionSizeOptions,
      choiceTextSize: sizes,
    };
    return lists[key].find((o) => o.value === v)?.label ?? v;
  }
  /** Marker for a value overridden below the level being edited. */
  function note(key: ViewKey): string | undefined {
    const below = overrideBelow(cascade, key, target, editLevel);
    if (!below) return undefined;
    const effective = resolveViewValue(cascade, key, target).value as string;
    return `${overrideName(below)}: ${labelOf(key, effective)}`;
  }
  function reset(key: ViewKey, label: string) {
    if (editLevel === 'all') return undefined;
    if (!isSetAt(cascade, key, target, editLevel)) return null;
    return {
      label: `Reset ${label} for ${levelNames[editLevel]} to default`,
      onreset: () => write(key, undefined),
    };
  }
  function write<K extends ViewKey>(key: K, v: ViewValues[K] | undefined) {
    updateSetting('viewCascade', setViewValue($settings.viewCascade, key, v, editLevel, target));
  }

  // Choice buttons under a Slides Scene share the Decision scenes Text size.
  // At Slide scenes the controls edit Decision scenes; at This Scene they set
  // this Scene's own choice size.
  const showSlideChoices = $derived(sceneType === 'slides' && slideChoices && editLevel !== 'all');
  const decisionTarget: ViewTarget = { type: 'decision', scene: null };
  const choiceSize = $derived(
    editLevel === 'scene'
      ? resolveChoiceTextSize(cascade, target.scene).value
      : resolveViewValue(cascade, 'textSize', decisionTarget, 'type').value
  );
  const choiceNote = $derived.by(() => {
    if (editLevel !== 'type' || !target.scene) return undefined;
    const own = cascade.scenes?.[target.scene]?.choiceTextSize;
    return own ? `Set for this Scene: ${labelOf('choiceTextSize', own)}` : undefined;
  });
  const choiceReset = $derived.by(() => {
    const set =
      editLevel === 'scene'
        ? isSetAt(cascade, 'choiceTextSize', target, 'scene')
        : isSetAt(cascade, 'textSize', decisionTarget, 'type');
    if (!set) return null;
    return {
      label:
        editLevel === 'scene'
          ? 'Reset choice button text size for this Scene to default'
          : 'Reset choice button text size for decisions to default',
      onreset: () => writeChoiceSize(undefined),
    };
  });
  function writeChoiceSize(v: ViewerTextSize | undefined) {
    updateSetting(
      'viewCascade',
      editLevel === 'scene'
        ? setViewValue($settings.viewCascade, 'choiceTextSize', v, 'scene', target)
        : setViewValue($settings.viewCascade, 'textSize', v, 'type', decisionTarget)
    );
  }

  const slideColorOptions = [
    { value: 'slide', label: 'Use slide colors' },
    { value: 'app', label: 'Use app colors' },
  ] as const;
  const slideSizeOptions = [
    {
      value: 'fit',
      label: 'Keep shape',
      help: 'The slide keeps its 16:9 shape and grows to the largest size the window allows.',
    },
    {
      value: 'readable',
      label: 'Fill page',
      help: 'The slide uses the full page width, and more height when the window is tall.',
    },
    {
      value: 'fit-all',
      label: 'Fit all',
      help: 'The whole slide shrinks to fit the window, so nothing needs scrolling.',
    },
  ] as const;
  const decisionSizeOptions = [
    { value: 'normal', label: 'Normal' },
    {
      value: 'fit-all',
      label: 'Fit all',
      help: 'The whole Scene shrinks evenly to fit the window, so nothing needs scrolling. Choices stay easy to tap.',
    },
  ] as const;

  function patch(change: ParticipantComfortPatch) {
    updateSetting(
      'participantComfort',
      applyParticipantComfortPatch($settings.participantComfort, change)
    );
  }

  onMount(initTheme);

  let trigger: HTMLButtonElement;
  let panel = $state<HTMLElement>();
  let open = $state(false);
  let style = $state('');

  function place(measured?: DOMRect) {
    const rect = trigger.getBoundingClientRect();
    const pos = popoverPosition(rect, { maxWidth: 328, maxHeight: 440, gap: 6, align, measured });
    const available = pos.openUp ? rect.top - 14 : window.innerHeight - rect.bottom - 14;
    style = `${pos.style} max-height: ${Math.max(1, Math.floor(available))}px;`;
  }

  function close(returnFocus = false) {
    open = false;
    if (returnFocus) void tick().then(() => trigger?.focus({ preventScroll: true }));
  }

  async function toggle() {
    if (open) {
      close(true);
      return;
    }
    level = 'all';
    place();
    open = true;
    await tick();
    if (open && panel) {
      place(panel.getBoundingClientRect());
      panel.focus({ preventScroll: true });
    }
  }

  $effect(() => {
    if (!open) return;
    const dismiss = popoverDismiss({
      inside: () => [trigger, panel],
      panel: () => panel,
      onDismiss: (reason) => close(reason === 'escape'),
    });
    const onFocus = (event: FocusEvent) => {
      if (
        event.target instanceof Node &&
        event.target !== trigger &&
        !panel?.contains(event.target)
      )
        close();
    };
    window.addEventListener('focusin', onFocus);
    return () => {
      dismiss();
      window.removeEventListener('focusin', onFocus);
    };
  });
</script>

<span class="inline-flex shrink-0" data-runtime-display-trigger>
  <button
    bind:this={trigger}
    type="button"
    aria-expanded={open}
    aria-haspopup="dialog"
    aria-controls={open ? id : undefined}
    onclick={toggle}
    class="inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 text-sm font-medium text-fg-muted underline-offset-4 hover:text-fg hover:underline focus-visible:outline-2 focus-visible:outline-accent"
  >
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      ><rect x="2" y="3" width="16" height="14" rx="2" /><path d="M2 7h16m-6 0v10" /></svg
    >
    View
  </button>
</span>

{#if open}
  <div
    {id}
    bind:this={panel}
    use:portal
    role="dialog"
    aria-labelledby="{id}-title"
    tabindex="-1"
    {style}
    data-runtime-display-panel
    class="fixed z-[110] w-[20.5rem] max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain rounded-lg border border-border bg-surface text-fg shadow-xl focus:outline-none"
  >
    <header class="flex items-center justify-between border-b border-border pl-3 pr-1">
      <h2 id="{id}-title" class="text-sm font-semibold">View</h2>
      <button
        type="button"
        aria-label="Close View"
        onclick={() => close(true)}
        class="min-h-11 min-w-11 rounded text-lg leading-none text-fg-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"
        >×</button
      >
    </header>
    <div class="space-y-1.5 px-3 py-2">
      <p class="text-[0.625rem] font-semibold uppercase tracking-wider text-fg-muted">
        Across scenes
      </p>
      <ViewSettingGroup
        label="Appearance"
        value={$theme}
        baseline="system"
        options={APP_THEME_OPTIONS}
        onchange={setTheme}
        swatches
      >
        {#snippet optionContent(value, label, selected)}
          <ThemeSwatch {value} {label} {selected} />
        {/snippet}
      </ViewSettingGroup>
      <ViewSettingGroup
        label="Layout"
        value={layout}
        baseline={DEFAULT_PLAYER_LAYOUT}
        options={[
          {
            value: 'standard',
            label: 'Standard',
            help: 'A narrower column for reading scenes. Slides always use the full window.',
          },
          { value: 'wide', label: 'Wide' },
        ] as const}
        icons={{ standard: 'column-medium', wide: 'column-wide' }}
        onchange={(v) => patch({ room: v === 'standard' ? 'reading' : null })}
      />
    </div>
    <div data-view-local class="border-t border-border px-3 pb-3 pt-1">
      <div
        role="radiogroup"
        aria-label="Set for"
        data-view-levels
        class="mb-1 flex gap-1 border-b border-border"
      >
        {#each levels as item (item.value)}
          <button
            type="button"
            role="radio"
            aria-checked={editLevel === item.value}
            tabindex={editLevel === item.value ? 0 : -1}
            data-view-level={item.value}
            onclick={() => (level = item.value)}
            onkeydown={(event) => {
              const direction = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[
                event.key
              ];
              if (!direction) return;
              event.preventDefault();
              event.stopPropagation();
              const index = levels.findIndex((l) => l.value === editLevel);
              const next = levels[(index + direction + levels.length) % levels.length];
              level = next.value;
              void tick().then(() =>
                panel
                  ?.querySelector<HTMLButtonElement>(`[data-view-level="${next.value}"]`)
                  ?.focus()
              );
            }}
            class="panel-action -mb-px min-h-8 whitespace-nowrap border-b-2 border-transparent px-2 text-xs font-medium text-fg-muted hover:text-fg aria-checked:border-accent aria-checked:text-fg focus-visible:outline-2 focus-visible:outline-accent"
            >{item.label}</button
          >
        {/each}
      </div>
      {#if sceneType}
        <p data-view-scope class="pb-1.5 text-xs leading-relaxed text-fg-muted">
          {scopeLine}
        </p>
      {:else}
        <p data-view-applies class="pb-1.5 text-xs leading-relaxed text-fg-muted">
          These apply when a Slides or Decision scene is showing.
        </p>
      {/if}
      <ViewSettingGroup
        label="Text size"
        value={value('textSize')}
        baseline="standard"
        options={sizes}
        icons={textIcons}
        note={note('textSize')}
        reset={reset('textSize', 'Text size')}
        onchange={(v) => write('textSize', v)}
      />

      <section data-view-section="slides" class={sectionClass}>
        {@render heading('Slides')}
        {#if showSlides}
          <ViewSettingGroup
            label="Slide colors"
            value={value('slideColors')}
            baseline="slide"
            options={slideColorOptions}
            icons={{ slide: 'colors-slide', app: 'colors-app' }}
            note={note('slideColors')}
            reset={reset('slideColors', 'Slide colors')}
            onchange={(v) => write('slideColors', v)}
          />
          {#if touchFrame}
            {@render muted('Slide size: on touch screens slides keep their 16:9 shape.')}
          {:else}
            <ViewSettingGroup
              label="Slide size"
              value={value('slideSize')}
              baseline="fit"
              options={slideSizeOptions}
              icons={{ fit: 'size-shape', readable: 'size-fill', 'fit-all': 'size-fit-all' }}
              note={note('slideSize')}
              reset={reset('slideSize', 'Slide size')}
              onchange={(v) => write('slideSize', v)}
            />
          {/if}
        {:else}
          {@render muted('Applies when a slide is showing.')}
        {/if}
      </section>

      <section data-view-section="decision" class={sectionClass}>
        {@render heading('Decision scenes')}
        {#if showDecision}
          <ViewSettingGroup
            label="Size"
            value={value('decisionSize')}
            baseline="normal"
            options={decisionSizeOptions}
            icons={{ normal: 'size-fill', 'fit-all': 'size-fit-all' }}
            note={note('decisionSize')}
            reset={reset('decisionSize', 'Size')}
            onchange={(v) => write('decisionSize', v)}
          />
          {#if editLevel === 'scene'}
            {@render muted('Width and Spacing are set for every Decision scene.')}
          {:else}
            {#if layout === 'standard'}
              <ViewSettingGroup
                label="Width"
                value={decision?.width ?? 'authored'}
                baseline="authored"
                options={[
                  { value: 'authored', label: 'Authored' },
                  { value: 'narrow', label: 'Narrow' },
                  { value: 'comfortable', label: 'Comfortable' },
                  { value: 'wide', label: 'Wide' },
                ] as const}
                icons={{
                  authored: 'column-authored',
                  narrow: 'column-narrow',
                  comfortable: 'column-medium',
                  wide: 'column-wide',
                }}
                onchange={(v) => patch({ width: v === 'authored' ? null : v })}
              />
            {/if}
            <ViewSettingGroup
              label="Spacing"
              value={decision?.density ?? 'authored'}
              baseline="authored"
              options={[
                { value: 'authored', label: 'Authored' },
                { value: 'compact', label: 'Compact' },
                { value: 'relaxed', label: 'Relaxed' },
              ] as const}
              icons={{
                authored: 'spacing-authored',
                compact: 'spacing-compact',
                relaxed: 'spacing-relaxed',
              }}
              onchange={(v) => patch({ density: v === 'authored' ? null : v })}
            />
          {/if}
        {:else}
          {@render muted('Applies when a Decision scene is showing.')}
        {/if}
      </section>

      <section data-view-section="choices" class={sectionClass}>
        {@render heading('Choice buttons')}
        {#if showSlideChoices}
          <div data-view-slide-choices class="space-y-1.5">
            {@render muted(
              editLevel === 'scene'
                ? 'The buttons under this slide.'
                : 'Shared with Decision scenes, so choices look the same everywhere.'
            )}
            <ViewSettingGroup
              label="Choice text size"
              value={choiceSize}
              baseline="standard"
              options={sizes}
              icons={textIcons}
              note={choiceNote}
              reset={choiceReset}
              onchange={(v) => writeChoiceSize(v)}
            />
            {#if editLevel === 'type'}
              {@render choiceLayout()}
            {/if}
          </div>
        {:else if sceneType === 'slides' && !slideChoices}
          {@render muted('This slide has no choice buttons.')}
        {:else if sceneType === 'slides'}
          {@render muted(
            'They follow Text size. Pick Slide scenes or This Scene to size them on their own.'
          )}
        {:else if editLevel === 'scene'}
          {@render muted('They follow Text size. Choices is set for every Decision scene.')}
        {:else}
          {@render choiceLayout()}
        {/if}
      </section>
    </div>
  </div>
{/if}

{#snippet heading(text: string)}
  <h3 class="text-[0.625rem] font-semibold uppercase tracking-wider text-fg-muted">{text}</h3>
{/snippet}

{#snippet muted(text: string)}
  <p data-view-muted class="text-xs leading-relaxed text-fg-muted">{text}</p>
{/snippet}

{#snippet choiceLayout()}
  <ViewSettingGroup
    label="Choices"
    value={decision?.choiceLayout ?? 'list'}
    baseline="list"
    options={[
      { value: 'list', label: 'List' },
      { value: 'cards', label: 'Cards' },
    ] as const}
    icons={{ list: 'choices-list', cards: 'choices-cards' }}
    onchange={(v) => patch({ choiceLayout: v })}
  />
{/snippet}

<style>
  @media (pointer: coarse) {
    .panel-action {
      min-height: 44px;
      min-width: 44px;
    }
  }
</style>
