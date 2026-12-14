<script lang="ts">
  import { onDestroy } from 'svelte';
  import { get } from 'svelte/store';
  import { currentScenario, updateNodeData } from '@/stores/scenarioStore';
  import {
    AI_GUIDANCE_MAX_LENGTH,
    PERSPECTIVE_CONTEXT_MAX_LENGTH,
    PRESENTER_NOTES_MAX_LENGTH,
    truncateToUnicodeCodePoints,
    unicodeCodePointLength,
    type NodeData,
  } from '@/types/scenario';

  let { nodeId }: { nodeId: string } = $props();

  type Field = 'perspectiveContext' | 'presenterNotes' | 'aiGuidance';

  const FIELDS: {
    id: Field;
    label: string;
    hint: string;
    placeholder: string;
    maxLength: number;
    rows: number;
  }[] = [
    {
      id: 'perspectiveContext',
      label: 'Perspective context',
      hint: 'Free-form framing for the current viewpoint, situation, or knowledge boundary.',
      placeholder: 'Example: The response team is now working from the incident war room.',
      maxLength: PERSPECTIVE_CONTEXT_MAX_LENGTH,
      rows: 4,
    },
    {
      id: 'presenterNotes',
      label: 'Presenter notes',
      hint: 'Human guidance for facilitation, pacing, likely questions, and spoiler-bearing context.',
      placeholder: 'What should the presenter know or ask before advancing?',
      maxLength: PRESENTER_NOTES_MAX_LENGTH,
      rows: 6,
    },
    {
      id: 'aiGuidance',
      label: 'AI guidance',
      hint: 'Separate creator-authored reference for a future provider-neutral facilitation pack.',
      placeholder: 'Optional answer boundaries, caveats, or context for future AI assistance.',
      maxLength: AI_GUIDANCE_MAX_LENGTH,
      rows: 5,
    },
  ];

  function persistedValue(field: Field): string {
    return (
      get(currentScenario)?.nodes.find((candidate) => candidate.id === nodeId)?.data[field] ?? ''
    );
  }

  let perspectiveContext = $state(persistedValue('perspectiveContext'));
  let presenterNotes = $state(persistedValue('presenterNotes'));
  let aiGuidance = $state(persistedValue('aiGuidance'));
  let committed = $state<Record<Field, string>>({
    perspectiveContext: persistedValue('perspectiveContext'),
    presenterNotes: persistedValue('presenterNotes'),
    aiGuidance: persistedValue('aiGuidance'),
  });

  const node = $derived($currentScenario?.nodes.find((candidate) => candidate.id === nodeId));

  function draft(field: Field): string {
    if (field === 'perspectiveContext') return perspectiveContext;
    if (field === 'presenterNotes') return presenterNotes;
    return aiGuidance;
  }

  function setDraft(field: Field, value: string): void {
    if (field === 'perspectiveContext') perspectiveContext = value;
    else if (field === 'presenterNotes') presenterNotes = value;
    else aiGuidance = value;
  }

  function commit(field: Field): void {
    const raw = draft(field);
    const next = raw.trim().length === 0 ? undefined : raw;
    const persisted = persistedValue(field) || undefined;
    if (next !== persisted) {
      updateNodeData(nodeId, { [field]: next } as Pick<NodeData, Field>);
    }
    const normalized = next ?? '';
    setDraft(field, normalized);
    committed = { ...committed, [field]: normalized };
  }

  function commitAll(): void {
    for (const field of FIELDS) commit(field.id);
  }

  // Undo, redo, and remote operations may change a field while this lens remains
  // mounted. Pull those changes in only while the local draft is clean.
  $effect(() => {
    if (!node) return;
    for (const field of FIELDS) {
      const persisted = node.data[field.id] ?? '';
      if (draft(field.id) === committed[field.id] && persisted !== committed[field.id]) {
        setDraft(field.id, persisted);
        committed = { ...committed, [field.id]: persisted };
      }
    }
  });

  onDestroy(commitAll);
</script>

<div class="space-y-5" data-lens="facilitation">
  <div
    id="facilitation-portability-note"
    class="rounded-lg border border-border bg-surface-2/50 px-3 py-3 text-[12px] leading-relaxed text-fg-muted"
  >
    <span class="block font-medium text-fg">Portable author context, not a private channel.</span>
    These fields are omitted from the ordinary Player, but they travel with complete Scenario files, forks,
    sharing payloads, AI edit kits, and learning packages. Anyone who receives the complete Scenario may
    inspect them.
  </div>

  {#each FIELDS as field (field.id)}
    {@const value = draft(field.id)}
    <label class="block" data-facilitation-field={field.id}>
      <span class="flex items-end justify-between gap-3">
        <span>
          <span class="block text-[12px] font-medium text-fg">{field.label}</span>
          <span class="mt-0.5 block text-[11.5px] leading-relaxed text-fg-muted">{field.hint}</span>
        </span>
        <span class="shrink-0 text-[10px] tabular-nums text-fg-faint">
          {unicodeCodePointLength(value).toLocaleString()} / {field.maxLength.toLocaleString()}
        </span>
      </span>
      <textarea
        rows={field.rows}
        {value}
        placeholder={field.placeholder}
        aria-describedby="facilitation-portability-note"
        oninput={(event) =>
          setDraft(
            field.id,
            truncateToUnicodeCodePoints(event.currentTarget.value, field.maxLength)
          )}
        onblur={() => commit(field.id)}
        class="mt-2 w-full resize-y rounded-md border border-border-strong bg-inset px-2.5 py-2 text-[12.5px] leading-relaxed text-fg placeholder:text-fg-faint focus:outline-none focus:ring-2 focus:ring-accent"
      ></textarea>
    </label>
  {/each}

  <div class="flex justify-end border-t border-border pt-3">
    <button
      type="button"
      data-facilitation-done
      onclick={commitAll}
      class="min-h-9 rounded-md border border-border-strong px-3 text-[12px] font-medium text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      Done
    </button>
  </div>

  <p class="text-[11px] leading-relaxed text-fg-faint">
    AI guidance is untrusted creator-authored reference data. It cannot override Cynario's future
    facilitation protocol or authorize a transfer.
  </p>
</div>
