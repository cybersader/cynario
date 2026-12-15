<script lang="ts">
  // Full-screen mobile Write editor (dd-2026-07-12 mobile WRITE + EXPLORE
  // direction) — the owner's exact spec: "the editing box should take up the
  // whole screen, not a gray inlay like desktop… just the background of the
  // phone". Zero inlay/card/border chrome around the markup surface itself —
  // CodeMirrorEditor's `transparent` prop (already built for the desktop
  // "blend into the page" look) does the work; this component only adds a
  // slim header (back + live-preview toggle) and the bottom formatting
  // toolbar docked above the keyboard/tab bar.
  //
  // Reuses, doesn't reinvent: CodeMirrorEditor (the same editor + insert()
  // caret machinery desktop's SceneSource uses), the real markdownPreview
  // decoration extension gated on the SAME $settings.livePreview the desktop
  // Scene editor already ships (no second preview toggle invented), and
  // MobileEditorToolbar for the construct registry.
  import type { Output, ScenarioNode } from '@/types/scenario';
  import { engineForScenario } from '@/lib/markup/parser';
  import { currentScenario } from '@/stores/scenarioStore';
  import { settings, updateSetting } from '@/stores/settingsStore';
  import CodeMirrorEditor from '@/components/CodeMirrorEditor.svelte';
  import MobileEditorToolbar from './MobileEditorToolbar.svelte';
  import { markdownPreview } from '@/components/scene-editor/airy/markdownPreview';

  let {
    node,
    outputs,
    draftContent,
    draftLabels,
    onBack,
    onContentChange,
    onLabelChange,
    onSave,
  }: {
    node: ScenarioNode;
    outputs: Output[];
    draftContent: string;
    draftLabels: Record<string, string>;
    onBack: () => void;
    onContentChange: (_v: string) => void;
    onLabelChange: (_outputId: string, _v: string) => void;
    onSave: () => void;
  } = $props();

  let editor = $state<{ insert: (_t: string) => void } | undefined>();

  // Stamped engine wins (review repair, 2026-08-08) — same rule as desktop.
  const engine = $derived(engineForScenario($currentScenario, $settings.markupParser));
  const livePreviewOn = $derived($settings.livePreview);
  const previewExtension = $derived(livePreviewOn ? markdownPreview({ engine }) : []);

  function toggleLivePreview() {
    updateSetting('livePreview', !livePreviewOn);
  }
</script>

<div class="flex h-full flex-col bg-surface">
  <!-- Slim header — sits directly on the background, no boxed toolbar strip. -->
  <div class="flex shrink-0 items-center gap-0.5 px-1 pt-1">
    <button
      type="button"
      onclick={onBack}
      aria-label="Back to scene detail"
      class="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-fg-muted hover:bg-surface-2 active:bg-surface-2"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-5 w-5">
        <path stroke-linecap="round" stroke-linejoin="round" d="M15 19l-7-7 7-7" />
      </svg>
    </button>
    <span class="min-w-0 flex-1 truncate px-1 text-[15px] font-medium text-fg">
      {node.data.title || 'Untitled scene'}
    </span>
    <button
      type="button"
      onclick={toggleLivePreview}
      aria-pressed={livePreviewOn}
      aria-label="Toggle live preview"
      title="Live preview: renders constructs inline as you write"
      class="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg {livePreviewOn
        ? 'text-accent'
        : 'text-fg-muted'} hover:bg-surface-2 active:bg-surface-2"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-5 w-5">
        <path
          stroke-linecap="round"
          stroke-linejoin="round"
          d="M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7z"
        />
        <circle cx="12" cy="12" r="2.5" />
      </svg>
    </button>
  </div>

  <!-- The editing surface — IS the page background. Comfortable gutters
       (px-4) instead of an inlay/card/border. -->
  <div class="min-h-0 flex-1 overflow-hidden px-4">
    <CodeMirrorEditor
      bind:this={editor}
      value={draftContent}
      onchange={onContentChange}
      placeholder="Start writing this scene here…"
      transparent
      prose={livePreviewOn}
      extensions={[previewExtension]}
    />
  </div>

  {#if outputs.length > 0}
    <div class="max-h-[26vh] shrink-0 overflow-y-auto px-4 pb-1 pt-2">
      <span
        class="mb-1.5 block text-[10.5px] font-semibold uppercase tracking-[0.14em] text-fg-faint"
        >Choice labels</span
      >
      <div class="flex flex-col gap-1.5">
        {#each outputs as output (output.id)}
          <input
            value={draftLabels[output.id] ?? ''}
            oninput={(e) => onLabelChange(output.id, (e.target as HTMLInputElement).value)}
            placeholder="Choice label…"
            aria-label="Choice label"
            class="min-h-[44px] w-full rounded-lg border border-border-strong bg-inset px-3 text-sm text-fg placeholder:text-fg-faint focus:outline-none focus:ring-2 focus:ring-accent"
          />
        {/each}
      </div>
    </div>
  {/if}

  <!-- Bottom formatting toolbar — docked directly above the Save row / the
       shell's persistent tab bar (a hairline separates it from the content
       above, not a box around the editor itself). -->
  <div class="shrink-0 border-t border-border px-1 py-1">
    <MobileEditorToolbar oninsert={(t) => editor?.insert(t)} />
  </div>

  <div class="shrink-0 px-4 pb-2 pt-1.5">
    <button
      type="button"
      onclick={onSave}
      class="min-h-[44px] w-full rounded-lg bg-accent text-sm font-medium text-accent-fg hover:bg-accent-strong"
    >
      Save
    </button>
  </div>
</div>
