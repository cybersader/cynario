<script lang="ts">
  import { kitAction } from '@/lib/telemetry/milestones';
  import { getSetting } from '@/stores/settingsStore';
  import { onMount } from 'svelte';
  import { Button, Input, Textarea, Badge } from '@/lib/ui';
  import ImportModal from '../ImportModal.svelte';
  import {
    AI_CONTEXT_PACK_FILENAME,
    DEFAULT_AI_CONTEXT_PACK_SELECTION,
    aiContextPackZip,
    buildAiContextPack,
    hasAiContextGuidance,
    writeAiContextPackDirectory,
    type AiContextBrief,
    type AiContextPack,
    type AiContextPackSelection,
  } from '@/lib/aiContextPack';
  import {
    clearAiContextDraft,
    loadAiContextDraft,
    saveAiContextDraft,
    type SavedAiContextDraft,
  } from '@/lib/aiContextDraft';
  import { formatBytes } from '@/lib/sourceBundle';
  import {
    createScenarioChangeContinuationTarget,
    scenarioChangeContinuationTargetText,
    type ScenarioChangeContinuationTarget,
  } from '@/lib/scenarioChanges/context';
  import type { Scenario } from '@/types/scenario';

  type NoticeTone = 'success' | 'warning' | 'failure';
  type OptionalSelectionKey = keyof AiContextPackSelection;

  let hydrated = $state(false);
  let freeformMode = $state(false);
  let audience = $state('');
  let practice = $state('');
  let decisions = $state('');
  let constraints = $state('');
  let freeform = $state('');

  let guidanceOpen = $state(false);
  let selectionOpen = $state(false);
  let technicalOpen = $state(false);
  let selection = $state<AiContextPackSelection>({ ...DEFAULT_AI_CONTEXT_PACK_SELECTION });

  let pack = $state<AiContextPack | null>(null);
  let building = $state(false);
  let buildError = $state('');
  let importOpen = $state(false);
  let importedScenario = $state<Scenario | null>(null);
  let continuationTarget = $state<ScenarioChangeContinuationTarget | null>(null);
  let continuationText = $state('');
  let continuationPreparing = $state(false);
  let continuationCopied = $state(false);

  let storedDraft = $state<SavedAiContextDraft | null>(null);
  let notice = $state('');
  let noticeTone = $state<NoticeTone>('success');
  let copied = $state(false);
  let copyFallback = $state(false);
  let fallbackArea = $state<HTMLTextAreaElement>();

  const currentBrief = $derived<AiContextBrief>({
    audience: freeformMode ? '' : audience,
    practice: freeformMode ? '' : practice,
    decisions: freeformMode ? '' : decisions,
    ...(constraints.trim() ? { constraints } : {}),
    ...(freeformMode && freeform.trim() ? { freeform } : {}),
  });
  const hasGuidance = $derived(hasAiContextGuidance(currentBrief));
  const totalPackBytes = $derived(pack?.files.reduce((sum, member) => sum + member.bytes, 0) ?? 0);

  onMount(() => {
    storedDraft = loadAiContextDraft();
    hydrated = true;
    kitAction('open');
  });

  function setNotice(message: string, tone: NoticeTone = 'success') {
    notice = message;
    noticeTone = tone;
  }

  function invalidatePack() {
    pack = null;
    buildError = '';
    copied = false;
    copyFallback = false;
    technicalOpen = false;
  }

  function switchBriefMode(next: boolean) {
    freeformMode = next;
    invalidatePack();
  }

  function updateSelection(key: OptionalSelectionKey, value: boolean) {
    selection = { ...selection, [key]: value };
    invalidatePack();
  }

  function restoreSelectionDefaults() {
    selection = { ...DEFAULT_AI_CONTEXT_PACK_SELECTION };
    invalidatePack();
  }

  async function preparePack(): Promise<AiContextPack | null> {
    if (pack) return pack;
    building = true;
    buildError = '';
    try {
      const ready = await buildAiContextPack({ brief: currentBrief, selection });
      pack = ready;
      return ready;
    } catch (error) {
      buildError =
        error instanceof Error ? error.message : 'Could not prepare these Cynario instructions.';
      return null;
    } finally {
      building = false;
    }
  }

  async function copyInstructions() {
    const ready = await preparePack();
    if (!ready) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard access is unavailable.');
      await navigator.clipboard.writeText(ready.copyText);
      kitAction('copy');
      copied = true;
      copyFallback = false;
      setNotice('Copied. Paste it into your AI chat and describe the Scenario you want.');
    } catch {
      copied = false;
      copyFallback = true;
      setNotice('Clipboard access was blocked. Select and copy the text below.', 'warning');
      requestAnimationFrame(() => selectFallback());
    }
  }

  function selectFallback() {
    fallbackArea?.focus();
    fallbackArea?.select();
    fallbackArea?.setSelectionRange(0, fallbackArea.value.length);
  }

  async function downloadFullKit() {
    const ready = await preparePack();
    if (!ready) return;
    const bytes = aiContextPackZip(ready);
    const blob = new Blob([new Uint8Array(bytes)], { type: 'application/zip' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = AI_CONTEXT_PACK_FILENAME;
    document.body.appendChild(anchor);
    anchor.click();
    kitAction('download');
    anchor.remove();
    URL.revokeObjectURL(url);
    setNotice('AI Context Pack downloaded.');
  }

  async function saveAsFolder() {
    const ready = await preparePack();
    if (!ready) return;
    const picker = (
      window as Window & {
        showDirectoryPicker?: (options?: {
          mode?: 'read' | 'readwrite';
        }) => Promise<FileSystemDirectoryHandle>;
      }
    ).showDirectoryPicker;
    if (!picker) {
      setNotice(
        'Folder saving is unavailable in this browser. Download the ZIP instead.',
        'warning'
      );
      return;
    }
    try {
      const directory = await picker({ mode: 'readwrite' });
      await writeAiContextPackDirectory(ready, directory);
      kitAction('download');
      setNotice('AI Context Pack written to the selected folder.');
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setNotice(
        error instanceof Error ? error.message : 'Could not write the selected folder.',
        'failure'
      );
    }
  }

  async function toggleTechnical() {
    if (technicalOpen) {
      technicalOpen = false;
      return;
    }
    technicalOpen = true;
    await preparePack();
  }

  function saveGuidance() {
    try {
      const saved = saveAiContextDraft(currentBrief);
      if (!saved) {
        setNotice('Add some guidance before saving it on this device.', 'warning');
        return;
      }
      storedDraft = saved;
      setNotice(`Guidance saved on this device until ${formatExpiry(saved.expiresAt)}.`);
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : 'Could not save this guidance.',
        'failure'
      );
    }
  }

  function restoreDraft() {
    if (!storedDraft) return;
    const restored = storedDraft.brief;
    freeformMode = !!restored.freeform;
    audience = restored.audience;
    practice = restored.practice;
    decisions = restored.decisions;
    constraints = restored.constraints ?? '';
    freeform = restored.freeform ?? '';
    guidanceOpen = true;
    invalidatePack();
    setNotice('Saved guidance restored. Nothing has left this device.');
  }

  function clearDraft() {
    clearAiContextDraft();
    storedDraft = null;
    setNotice('Saved guidance cleared from this device.');
  }

  function formatExpiry(value: string): string {
    return new Date(value).toLocaleString(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  }

  function openImport() {
    importOpen = true;
  }

  async function onImported(scenario: Scenario) {
    importedScenario = scenario;
    kitAction('import');
    continuationTarget = null;
    continuationText = '';
    continuationCopied = false;
    continuationPreparing = true;
    try {
      const target = await createScenarioChangeContinuationTarget(
        scenario,
        getSetting('markupParser')
      );
      continuationTarget = target;
      continuationText = scenarioChangeContinuationTargetText(target);
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : 'Could not prepare the continuation target for AI changes.',
        'failure'
      );
    } finally {
      continuationPreparing = false;
    }
  }

  async function copyContinuationTarget() {
    if (!continuationText) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard access is unavailable.');
      await navigator.clipboard.writeText(continuationText);
      kitAction('copy');
      continuationCopied = true;
      setNotice('Continuation target copied. Paste it into the same AI conversation.');
    } catch {
      continuationCopied = false;
      setNotice('Clipboard access was blocked. Select and copy the target below.', 'warning');
    }
  }
</script>

<div class="space-y-4" data-ai-context-workspace data-hydrated={hydrated}>
  <section class="rounded-2xl border border-accent/30 bg-surface p-4 shadow-sm sm:p-6">
    <div class="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div class="max-w-2xl">
        <h2 class="text-lg font-semibold text-fg">Create a Scenario in the AI you already use</h2>
        <p class="mt-1 text-sm leading-relaxed text-fg-muted">
          Copy the instructions, paste them into your AI chat, and describe the Scenario you want.
        </p>
      </div>
      <div class="flex flex-col gap-2 sm:flex-row">
        <Button class="min-h-11" disabled={building} onclick={copyInstructions}>
          {building ? 'Preparing…' : copied ? 'Copied' : 'Copy instructions'}
        </Button>
        <Button variant="secondary" class="min-h-11" onclick={openImport}>Import AI result</Button>
      </div>
    </div>

    <p class="mt-4 text-xs leading-relaxed text-fg-faint">
      Prepared on this device. Cynario does not connect to an AI provider or upload this context.
      Anything you paste elsewhere follows that service’s terms.
    </p>

    {#if notice}
      <div
        role="status"
        class="mt-4 rounded-lg border px-3 py-2 text-sm {noticeTone === 'success'
          ? 'border-success/35 bg-success/[0.07] text-success'
          : noticeTone === 'warning'
            ? 'border-warning/35 bg-warning/[0.07] text-warning'
            : 'border-failure/35 bg-failure/[0.07] text-failure'}"
      >
        {notice}
      </div>
    {/if}

    {#if buildError}<p class="mt-3 text-sm text-failure">{buildError}</p>{/if}

    {#if copyFallback && pack}
      <div class="mt-4 rounded-xl border border-warning/30 bg-warning/[0.05] p-3">
        <label class="text-sm font-medium text-fg" for="copy-fallback">Prepared instructions</label>
        <textarea
          id="copy-fallback"
          bind:this={fallbackArea}
          readonly
          value={pack.copyText}
          rows="8"
          class="mt-2 w-full resize-y rounded-md border border-border-strong bg-inset px-3 py-2 font-mono text-xs text-fg focus:outline-none focus:ring-2 focus:ring-accent"
        ></textarea>
        <div class="mt-2 flex justify-end">
          <Button variant="secondary" size="sm" class="min-h-11" onclick={selectFallback}
            >Select all</Button
          >
        </div>
      </div>
    {/if}

    {#if importedScenario}
      <div
        class="mt-4 rounded-xl border border-success/30 bg-success/[0.06] px-4 py-4"
        data-continuation-workspace
      >
        <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p class="text-sm text-fg">
              <b>“{importedScenario.meta.title}”</b> was added to My scenarios.
            </p>
            <p class="mt-1 text-xs leading-relaxed text-fg-muted">
              Cynario assigned the saved baseline its local Scenario ID. Use the target below for
              follow-up AI changes; do not reuse the ID from the external file.
            </p>
          </div>
          <a
            href={`/builder?id=${encodeURIComponent(importedScenario.id)}`}
            class="inline-flex min-h-11 flex-none items-center justify-center rounded-md px-3 text-sm font-medium text-accent-strong hover:bg-surface"
          >
            Open Scenario
          </a>
        </div>

        {#if continuationTarget}
          <div class="mt-4 border-t border-success/25 pt-4">
            <h3 class="text-sm font-semibold text-fg">Continuation target for AI changes</h3>
            <p class="mt-1 text-xs leading-relaxed text-fg-muted">
              Paste this provider-neutral target into the same AI conversation. Ask for one or many
              <b class="font-medium text-fg">Scenario change set</b> files. A later complete
              <code class="rounded bg-inset px-1 py-0.5 text-[11px]">.cynario</code> file is an explicit
              replacement, never a silent merge.
            </p>

            <dl class="mt-3 grid gap-2 text-xs sm:grid-cols-2">
              <div class="rounded-lg border border-border bg-inset/60 px-3 py-2">
                <dt class="text-fg-faint">App-assigned Scenario ID</dt>
                <dd class="mt-1 break-all font-mono text-fg" data-continuation-scenario-id>
                  {continuationTarget.scenarioId}
                </dd>
              </div>
              <div class="rounded-lg border border-border bg-inset/60 px-3 py-2">
                <dt class="text-fg-faint">Exact base fingerprint</dt>
                <dd class="mt-1 break-all font-mono text-fg" data-continuation-fingerprint>
                  {continuationTarget.baseFingerprint}
                </dd>
              </div>
            </dl>

            <textarea
              readonly
              value={continuationText}
              rows="8"
              aria-label="Scenario change set continuation target"
              class="mt-3 w-full resize-y rounded-md border border-border-strong bg-inset px-3 py-2 font-mono text-[11px] leading-relaxed text-fg focus:outline-none focus:ring-2 focus:ring-accent"
            ></textarea>

            <div class="mt-3 flex flex-col gap-2 sm:flex-row sm:justify-end">
              <Button
                variant="secondary"
                class="min-h-11"
                onclick={copyContinuationTarget}
                data-copy-continuation-target
              >
                {continuationCopied ? 'Target copied' : 'Copy continuation target'}
              </Button>
              <a
                href={`/builder?id=${encodeURIComponent(importedScenario.id)}&aiChanges=1`}
                class="inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 text-sm font-medium text-accent-fg shadow-sm hover:bg-accent-strong"
                data-ai-changes-entry
              >
                Continue with AI changes
              </a>
            </div>
          </div>
        {:else if continuationPreparing}
          <p class="mt-4 border-t border-success/25 pt-4 text-xs text-fg-muted">
            Preparing the app-assigned continuation target…
          </p>
        {/if}
      </div>
    {/if}
  </section>

  <section class="rounded-xl border border-border bg-surface">
    <button
      type="button"
      class="flex min-h-11 w-full items-center justify-between gap-3 px-4 py-3 text-left"
      aria-expanded={guidanceOpen}
      aria-controls="ai-guidance-panel"
      onclick={() => (guidanceOpen = !guidanceOpen)}
    >
      <span>
        <span class="block text-sm font-semibold text-fg">Add guidance</span>
        <span class="mt-0.5 block text-xs text-fg-muted">
          Optional: describe it here, or describe everything in your AI chat.
        </span>
      </span>
      <svg
        class="h-4 w-4 flex-none text-fg-faint transition-transform {guidanceOpen
          ? 'rotate-180'
          : ''}"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        aria-hidden="true"
        ><path stroke-linecap="round" stroke-linejoin="round" d="m6 9 6 6 6-6" /></svg
      >
    </button>

    {#if guidanceOpen}
      <div id="ai-guidance-panel" class="border-t border-border p-4 sm:p-5">
        <div class="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p class="text-sm text-fg-muted">Fill in any fields that help. None are required.</p>
          <button
            type="button"
            class="w-fit text-sm font-medium text-accent-strong hover:underline"
            onclick={() => switchBriefMode(!freeformMode)}
          >
            {freeformMode ? 'Use guided prompts' : 'Use one freeform request'}
          </button>
        </div>

        {#if freeformMode}
          <label class="block">
            <span class="mb-1.5 block text-sm font-medium text-fg">Your Scenario request</span>
            <Textarea
              value={freeform}
              rows={7}
              maxlength={12000}
              placeholder="Describe the topic, audience, choices, tone, facts, and constraints…"
              oninput={(event) => {
                freeform = (event.currentTarget as HTMLTextAreaElement).value;
                invalidatePack();
              }}
              data-brief="freeform"
            />
          </label>
        {:else}
          <div class="grid gap-4 sm:grid-cols-2">
            <label>
              <span class="mb-1.5 block text-sm font-medium text-fg">Who is this for?</span>
              <Input
                value={audience}
                maxlength={2000}
                placeholder="For example: new help-desk analysts"
                oninput={(event) => {
                  audience = (event.currentTarget as HTMLInputElement).value;
                  invalidatePack();
                }}
                data-brief="audience"
              />
            </label>
            <label>
              <span class="mb-1.5 block text-sm font-medium text-fg">
                What should they practice?
              </span>
              <Textarea
                value={practice}
                rows={3}
                maxlength={4000}
                placeholder="The skill or judgment they should rehearse…"
                oninput={(event) => {
                  practice = (event.currentTarget as HTMLTextAreaElement).value;
                  invalidatePack();
                }}
                data-brief="practice"
              />
            </label>
            <label>
              <span class="mb-1.5 block text-sm font-medium text-fg">
                What decisions should they face?
              </span>
              <Textarea
                value={decisions}
                rows={3}
                maxlength={4000}
                placeholder="The meaningful choices or trade-offs…"
                oninput={(event) => {
                  decisions = (event.currentTarget as HTMLTextAreaElement).value;
                  invalidatePack();
                }}
                data-brief="decisions"
              />
            </label>
            <label>
              <span class="mb-1.5 block text-sm font-medium text-fg">Constraints and facts</span>
              <Textarea
                value={constraints}
                rows={3}
                maxlength={4000}
                placeholder="Required facts, tone, timing, or things to avoid…"
                oninput={(event) => {
                  constraints = (event.currentTarget as HTMLTextAreaElement).value;
                  invalidatePack();
                }}
                data-brief="constraints"
              />
            </label>
          </div>
        {/if}

        <div
          class="mt-4 flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <p class="text-xs leading-relaxed text-fg-faint">
            Saving stores only these guidance fields for seven days. Instructions and AI results are
            not saved.
          </p>
          <Button
            variant="ghost"
            size="sm"
            class="min-h-11 flex-none"
            disabled={!hasGuidance}
            onclick={saveGuidance}
          >
            Save guidance on this device
          </Button>
        </div>

        {#if storedDraft}
          <div
            class="mt-3 flex flex-col gap-3 rounded-lg border border-border bg-inset/40 px-3 py-3 sm:flex-row sm:items-center sm:justify-between"
            data-saved-draft
          >
            <p class="text-xs text-fg-muted">
              Saved guidance is available until
              <b class="font-medium text-fg">{formatExpiry(storedDraft.expiresAt)}</b>.
            </p>
            <div class="flex gap-2">
              <Button variant="secondary" size="sm" class="min-h-11" onclick={restoreDraft}
                >Restore</Button
              >
              <Button variant="ghost" size="sm" class="min-h-11" onclick={clearDraft}>Clear</Button>
            </div>
          </div>
        {/if}
      </div>
    {/if}
  </section>

  <section class="rounded-xl border border-border bg-surface">
    <button
      type="button"
      class="flex min-h-11 w-full items-center justify-between gap-3 px-4 py-3 text-left"
      aria-expanded={selectionOpen}
      aria-controls="ai-selection-panel"
      onclick={() => (selectionOpen = !selectionOpen)}
    >
      <span>
        <span class="block text-sm font-semibold text-fg">Choose what to include</span>
        <span class="mt-0.5 block text-xs text-fg-muted">
          Default: lifecycle and change-set contract, capability guide, examples, and schemas.
        </span>
      </span>
      <svg
        class="h-4 w-4 flex-none text-fg-faint transition-transform {selectionOpen
          ? 'rotate-180'
          : ''}"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        aria-hidden="true"
        ><path stroke-linecap="round" stroke-linejoin="round" d="m6 9 6 6 6-6" /></svg
      >
    </button>

    {#if selectionOpen}
      <div id="ai-selection-panel" class="space-y-2 border-t border-border p-4 sm:p-5">
        <div
          class="flex min-h-11 items-center justify-between gap-3 rounded-lg bg-inset/50 px-3 py-2.5"
        >
          <div>
            <p class="text-sm font-medium text-fg">Cynario lifecycle and return rules</p>
            <p class="mt-0.5 text-xs text-fg-muted">
              Complete Scenario baseline plus the required Scenario change set contract.
            </p>
          </div>
          <Badge tone="neutral">Always included</Badge>
        </div>

        {#if hasGuidance}
          <label
            class="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg px-3 py-2.5 hover:bg-inset/50"
          >
            <input
              type="checkbox"
              class="mt-0.5 h-4 w-4 rounded border-border-strong text-accent focus:ring-accent"
              checked={selection.guidance}
              onchange={(event) => updateSelection('guidance', event.currentTarget.checked)}
            />
            <span>
              <span class="block text-sm font-medium text-fg">Your guidance</span>
              <span class="mt-0.5 block text-xs text-fg-muted">
                Only the guidance entered above: never saved Scenarios or library data.
              </span>
            </span>
          </label>
        {:else}
          <div class="flex min-h-11 items-center justify-between gap-3 px-3 py-2.5">
            <div>
              <p class="text-sm font-medium text-fg">Your guidance</p>
              <p class="mt-0.5 text-xs text-fg-muted">No guidance added.</p>
            </div>
            <Badge tone="neutral">Not included</Badge>
          </div>
        {/if}

        <label
          class="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg px-3 py-2.5 hover:bg-inset/50"
        >
          <input
            type="checkbox"
            class="mt-0.5 h-4 w-4 rounded border-border-strong text-accent focus:ring-accent"
            checked={selection.capabilities}
            onchange={(event) => updateSelection('capabilities', event.currentTarget.checked)}
          />
          <span>
            <span class="block text-sm font-medium text-fg">Capability guide (recommended)</span>
            <span class="mt-0.5 block text-xs text-fg-muted">
              Supported Scene Modes, node types, outputs, and safe defaults.
            </span>
          </span>
        </label>

        <label
          class="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg px-3 py-2.5 hover:bg-inset/50"
        >
          <input
            type="checkbox"
            class="mt-0.5 h-4 w-4 rounded border-border-strong text-accent focus:ring-accent"
            checked={selection.example}
            onchange={(event) => updateSelection('example', event.currentTarget.checked)}
          />
          <span>
            <span class="block text-sm font-medium text-fg"
              >Valid example Scenario (recommended)</span
            >
            <span class="mt-0.5 block text-xs text-fg-muted">
              A fictional branch showing the wrapper, IDs, choices, edges, and ending.
            </span>
          </span>
        </label>

        <label
          class="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg px-3 py-2.5 hover:bg-inset/50"
        >
          <input
            type="checkbox"
            class="mt-0.5 h-4 w-4 rounded border-border-strong text-accent focus:ring-accent"
            checked={selection.schema}
            onchange={(event) => updateSelection('schema', event.currentTarget.checked)}
          />
          <span>
            <span class="block text-sm font-medium text-fg"
              >Full JSON Schema (recommended for agents)</span
            >
            <span class="mt-0.5 block text-xs text-fg-muted">
              The complete machine-readable contract. Adds about 34 KB; turn it off for
              short-context tools.
            </span>
          </span>
        </label>

        <div
          class="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-start sm:justify-between"
        >
          <p class="max-w-2xl text-xs leading-relaxed text-fg-faint">
            <b class="font-semibold text-fg-muted">Never included:</b> saved Scenarios, protected content,
            play logs, learner responses, assets, credentials, browser data, provider settings, or chat
            history.
          </p>
          <Button
            variant="ghost"
            size="sm"
            class="min-h-11 flex-none"
            onclick={restoreSelectionDefaults}>Restore defaults</Button
          >
        </div>
      </div>
    {/if}
  </section>

  <section class="rounded-xl border border-border bg-surface p-4 sm:p-5">
    <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div>
        <h2 class="text-sm font-semibold text-fg">Need files instead?</h2>
        <p class="mt-1 text-xs leading-relaxed text-fg-muted">
          Download the selected context as a ZIP, or save the same context to a folder.
        </p>
      </div>
      <div class="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Button variant="secondary" class="min-h-11" disabled={building} onclick={downloadFullKit}
          >Download full kit</Button
        >
        <Button variant="secondary" class="min-h-11" disabled={building} onclick={saveAsFolder}
          >Save as folder</Button
        >
      </div>
    </div>

    <button
      type="button"
      class="mt-4 flex min-h-11 w-full items-center justify-between gap-3 border-t border-border pt-4 text-left text-xs font-medium text-fg-muted hover:text-fg"
      aria-expanded={technicalOpen}
      aria-controls="ai-technical-files"
      onclick={toggleTechnical}
    >
      <span>View files and fingerprints</span>
      <svg
        class="h-4 w-4 flex-none text-fg-faint transition-transform {technicalOpen
          ? 'rotate-180'
          : ''}"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        aria-hidden="true"
        ><path stroke-linecap="round" stroke-linejoin="round" d="m6 9 6 6 6-6" /></svg
      >
    </button>

    {#if technicalOpen}
      <div id="ai-technical-files" class="pt-3" data-technical-files>
        {#if pack}
          <div class="mb-3 flex flex-wrap items-center gap-2 text-xs text-fg-muted">
            <Badge tone="neutral">{pack.manifest.format}</Badge>
            <Badge tone="neutral">contract {pack.manifest.contractVersion}</Badge>
            <span>{formatBytes(totalPackBytes)} before ZIP compression</span>
          </div>
          <ul class="space-y-2 font-mono text-[11px] text-fg-muted">
            {#each pack.files as member (member.path)}
              <li
                class="flex flex-col gap-0.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3"
              >
                <span class="break-all text-fg">{member.path}</span>
                <span class="flex-none"
                  >{formatBytes(member.bytes)}, {member.sha256.slice(0, 12)}…</span
                >
              </li>
            {/each}
          </ul>
          <p class="mt-3 break-all text-[11px] text-fg-faint">
            Payload fingerprint: {pack.manifest.payloadFingerprint}
          </p>
        {:else if building}
          <p class="text-xs text-fg-muted">Preparing file details…</p>
        {/if}
      </div>
    {/if}
  </section>
</div>

<ImportModal open={importOpen} onclose={() => (importOpen = false)} onimported={onImported} />
