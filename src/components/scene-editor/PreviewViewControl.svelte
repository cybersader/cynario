<script lang="ts">
  // "Preview as": try the Player's View settings and common screens while
  // authoring. Every change here is Preview-only (`previewViewStore`, in memory);
  // the Player's own View settings and the Scenario are never written.
  import { tick } from 'svelte';
  import { APP_THEME_OPTIONS } from '@/lib/theme/appTheme';
  import { theme as builderTheme } from '@/stores/themeStore';
  import {
    PREVIEW_SCREENS,
    matchPlayerSettings,
    previewViewStore,
    setPreviewValue,
    type EffectivePreviewView,
    type PreviewScreenChoice,
  } from '@/lib/presentation/previewView';
  import type { ViewKey, ViewSceneType, ViewValues } from '@/lib/presentation/viewCascade';
  import { portal, popoverDismiss, popoverPosition } from '@/lib/ui/popoverPortal';
  import ThemeSwatch from '../PlayerThemeSwatch.svelte';
  import ViewSettingGroup from '../ViewSettingGroup.svelte';

  let {
    view,
    sceneType,
    screensAvailable = true,
  }: {
    view: EffectivePreviewView;
    /** Scene type on screen, if it has View settings of its own. */
    sceneType: ViewSceneType | null;
    /** Image and Video authoring stays in the pane, where regions are drawn. */
    screensAvailable?: boolean;
  } = $props();

  const id = $props.id();
  const screenOptions = [
    {
      value: 'pane',
      label: 'This pane',
      help: 'The preview fits the Builder pane. Pick a screen to see the Player layout and sizes.',
    },
    ...PREVIEW_SCREENS.map((s) => ({ value: s.id, label: s.label, help: s.help })),
  ] as { value: PreviewScreenChoice; label: string; help: string }[];
  const sizes = [
    { value: 'standard', label: 'Standard' },
    { value: 'large', label: 'Large' },
    { value: 'extra-large', label: 'Extra large' },
  ] as const;
  const slideColorOptions = [
    { value: 'slide', label: 'Use slide colors' },
    { value: 'app', label: 'Use app colors' },
  ] as const;
  const slideSizeOptions = [
    {
      value: 'fit',
      label: 'Keep shape',
      help: 'The slide keeps its 16:9 shape. Content that does not fit scrolls inside it.',
    },
    {
      value: 'readable',
      label: 'Fill page',
      help: 'The slide uses the full page width, and more height when the screen is tall.',
    },
    {
      value: 'fit-all',
      label: 'Fit all',
      help: 'The whole slide shrinks to fit the screen, so nothing needs scrolling.',
    },
  ] as const;
  const decisionSizeOptions = [
    { value: 'normal', label: 'Normal' },
    {
      value: 'fit-all',
      label: 'Fit all',
      help: 'The whole Scene shrinks evenly to fit the screen. Choices stay easy to tap.',
    },
  ] as const;

  const screenHelp = $derived(screenOptions.find((o) => o.value === screenChoice)?.help);
  /** Icon outline for each screen, by its shape. */
  function screenShape(value: PreviewScreenChoice): { w: number; h: number } {
    const screen = PREVIEW_SCREENS.find((s) => s.id === value);
    if (!screen) return { w: 14, h: 10 };
    const ratio = screen.width / screen.height;
    return ratio >= 1
      ? { w: 15, h: Math.max(6, 15 / ratio) }
      : { w: Math.max(6, 15 * ratio), h: 15 };
  }
  const showSlides = $derived(sceneType !== 'decision');
  const showDecision = $derived(sceneType !== 'slides');
  const screenChoice = $derived((view.screen?.id ?? 'pane') as PreviewScreenChoice);
  const changedNote = 'Preview only';
  const differs = $derived(view.changed.length > 0 || view.appearance !== null);
  const triggerLabel = $derived(view.screen ? view.screen.short : 'Preview as');

  function write<K extends ViewKey>(key: K, value: ViewValues[K]) {
    previewViewStore.update((current) => setPreviewValue(current, key, value));
  }
  function note(key: ViewKey) {
    return view.changed.includes(key) ? changedNote : undefined;
  }

  let trigger: HTMLButtonElement;
  let panel = $state<HTMLElement>();
  let open = $state(false);
  let style = $state('');

  function place(measured?: DOMRect) {
    const rect = trigger.getBoundingClientRect();
    const pos = popoverPosition(rect, {
      maxWidth: 328,
      maxHeight: 520,
      gap: 6,
      align: 'right',
      measured,
    });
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
    return popoverDismiss({
      inside: () => [trigger, panel],
      panel: () => panel,
      onDismiss: (reason) => close(reason === 'escape'),
    });
  });
</script>

<button
  bind:this={trigger}
  type="button"
  aria-expanded={open}
  aria-haspopup="dialog"
  aria-controls={open ? id : undefined}
  onclick={toggle}
  data-preview-view-trigger
  class="inline-flex min-h-11 items-center gap-1.5 rounded-md border px-3 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent {view.screen ||
  differs
    ? 'border-accent bg-accent/10 text-accent'
    : 'border-border bg-surface text-fg-muted hover:bg-surface-2 hover:text-fg'}"
>
  <svg
    aria-hidden="true"
    width="16"
    height="16"
    viewBox="0 0 20 20"
    fill="none"
    stroke="currentColor"
    stroke-width="1.5"
    ><rect x="2" y="3" width="16" height="11" rx="1.5" /><path d="M7 17h6m-3-3v3" /></svg
  >
  <span>{triggerLabel}</span>
</button>

{#if open}
  <div
    {id}
    bind:this={panel}
    use:portal
    role="dialog"
    aria-labelledby="{id}-title"
    tabindex="-1"
    {style}
    data-preview-view-panel
    class="fixed z-[110] w-[20.5rem] max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain rounded-lg border border-border bg-surface text-fg shadow-xl focus:outline-none"
  >
    <header class="flex items-center justify-between border-b border-border pl-3 pr-1">
      <h2 id="{id}-title" class="text-sm font-semibold">Preview as</h2>
      <button
        type="button"
        aria-label="Close Preview as"
        onclick={() => close(true)}
        class="min-h-11 min-w-11 rounded text-lg leading-none text-fg-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"
        >×</button
      >
    </header>
    <div class="space-y-1.5 px-3 py-2">
      <p class="text-xs leading-relaxed text-fg-muted" data-preview-view-scope>
        Try what a viewer can choose. Only this preview changes; your Player View settings and the
        Scenario stay as they are.
      </p>
      {#if screensAvailable}
        <fieldset class="m-0 min-w-0 border-0 p-0" data-preview-screens>
          <legend class="mb-0.5 text-xs font-semibold text-fg-muted">Screen</legend>
          <div class="grid grid-cols-2 gap-0.5 rounded-md border border-border bg-canvas p-0.5">
            {#each screenOptions as option (option.value)}
              {@const shape = screenShape(option.value)}
              <button
                type="button"
                aria-pressed={option.value === screenChoice}
                onclick={() => previewViewStore.update((c) => ({ ...c, screen: option.value }))}
                class="screen-option flex min-h-9 min-w-0 items-center gap-2 rounded px-2 text-left text-xs text-fg-muted hover:bg-surface-2 hover:text-fg aria-pressed:bg-surface-2 aria-pressed:font-semibold aria-pressed:text-fg focus-visible:outline-2 focus-visible:outline-accent {option.value ===
                'pane'
                  ? 'col-span-2'
                  : ''}"
              >
                <svg
                  aria-hidden="true"
                  width="18"
                  height="18"
                  viewBox="0 0 18 18"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.3"
                  class="shrink-0"
                >
                  <rect
                    x={9 - shape.w / 2}
                    y={9 - shape.h / 2}
                    width={shape.w}
                    height={shape.h}
                    rx="1.5"
                  />
                </svg>
                <span class="min-w-0 leading-tight">{option.label}</span>
              </button>
            {/each}
          </div>
          {#if screenHelp}
            <p class="mt-1 text-xs leading-snug text-fg-muted">{screenHelp}</p>
          {/if}
        </fieldset>
      {:else}
        <p class="text-xs leading-relaxed text-fg-muted">
          Image and Video scenes preview in this pane, where you draw regions. Use Test Scene to see
          them in the Player.
        </p>
      {/if}
      <ViewSettingGroup
        label="Appearance"
        value={view.appearance ?? $builderTheme}
        baseline={$builderTheme}
        options={APP_THEME_OPTIONS}
        note={view.appearance !== null ? changedNote : undefined}
        onchange={(v) =>
          previewViewStore.update((c) => ({ ...c, appearance: v === $builderTheme ? null : v }))}
        swatches
      >
        {#snippet optionContent(value, label, selected)}
          <ThemeSwatch {value} {label} {selected} />
        {/snippet}
      </ViewSettingGroup>
    </div>
    <div class="space-y-1.5 border-t border-border px-3 pb-3 pt-2">
      {#if !view.screen}
        <p class="text-xs leading-relaxed text-fg-muted" data-preview-view-needs-screen>
          Text size and size settings show when you pick a screen.
        </p>
      {/if}
      <ViewSettingGroup
        label="Text size"
        value={view.textSize}
        baseline="standard"
        options={sizes}
        note={note('textSize')}
        onchange={(v) => write('textSize', v)}
      />
      {#if showDecision}
        <ViewSettingGroup
          label={sceneType ? 'Size' : 'Decision size'}
          value={view.decisionSize}
          baseline="normal"
          options={decisionSizeOptions}
          note={note('decisionSize')}
          onchange={(v) => write('decisionSize', v)}
        />
      {/if}
      {#if showSlides}
        <ViewSettingGroup
          label="Slide colors"
          value={view.slideColors}
          baseline="slide"
          options={slideColorOptions}
          note={note('slideColors')}
          onchange={(v) => write('slideColors', v)}
        />
        {#if view.screen?.touch}
          <p class="text-xs leading-relaxed text-fg-muted" data-preview-touch-note>
            On phones and tablets the Player always keeps the slide shape, so Slide size does not
            apply on this screen.
          </p>
        {:else}
          <ViewSettingGroup
            label="Slide size"
            value={view.slideSize}
            baseline="fit"
            options={slideSizeOptions}
            note={note('slideSize')}
            onchange={(v) => write('slideSize', v)}
          />
        {/if}
      {/if}
      <div class="flex items-center justify-between gap-2 pt-1">
        <p class="text-xs text-fg-muted">
          {differs ? 'Differs from your Player settings.' : 'Matches your Player settings.'}
        </p>
        {#if differs}
          <button
            type="button"
            data-preview-match-player
            onclick={() => previewViewStore.update(matchPlayerSettings)}
            class="panel-action min-h-8 shrink-0 rounded-md border border-border px-2 text-xs font-medium text-fg-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"
            >Match Player</button
          >
        {/if}
      </div>
    </div>
  </div>
{/if}

<style>
  @media (pointer: coarse) {
    .panel-action,
    .screen-option {
      min-height: 44px;
    }
  }
</style>
