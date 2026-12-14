<script lang="ts">
  /**
   * ENDING lens — the authoring half of a Scene's finish.
   *
   * Owner-decided 2026-08-05: a Scene with NO paths is an ending/leaf. Until now
   * that was only ever a derived fact — `data.outcome` and the Scenario's ranked
   * `outcomeRules` were modelled, scored, rendered in the Player, and recorded in
   * result evidence, but `scenarioStore` had ZERO write paths for them, so an
   * ending's status could only arrive through imported or fixture JSON. That is
   * why a Playground node was green with nothing in the Builder to explain it.
   *
   * Deliberately NOT a new mechanism: writes go through the existing
   * `updateNodeData` field-level helper (undo/redo and the operation log come for
   * free), and the two layers are shown exactly as `outcomePresentation()`
   * already resolves them — a matching ranked rule wins at runtime, otherwise
   * this Scene's own status and score are used.
   */
  import { currentScenario, updateNodeData } from '@/stores/scenarioStore';
  import { addEndingStatus, removeEndingStatus, updateEndingStatus } from '@/stores/scenarioStore';
  import {
    getNodeOutputs,
    type EndingStatus,
    type OutcomeData,
    type ScenarioNode,
  } from '@/types/scenario';
  import { outcomePresentation } from '@/lib/outcomePresentation';
  import {
    ENDING_STATUS_NAME_MAX_LENGTH,
    ENDING_STATUS_PALETTE,
    isEndingStatusColour,
  } from '@/lib/endingStatuses';
  import OutcomeIndicator from '@/components/OutcomeIndicator.svelte';
  import { settings } from '@/stores/settingsStore';

  let { nodeId }: { nodeId: string } = $props();

  const node = $derived<ScenarioNode | undefined>(
    $currentScenario?.nodes.find((n) => n.id === nodeId)
  );
  const outputs = $derived(node ? getNodeOutputs(node) : []);
  const isEnding = $derived(outputs.length === 0);
  const outcome = $derived(node?.data.outcome ?? null);
  const scenarioStatuses = $derived($currentScenario?.statuses ?? []);
  const selectedCustomStatus = $derived(
    outcome?.statusId
      ? (scenarioStatuses.find((status) => status.id === outcome.statusId) ?? null)
      : null
  );
  const preview = $derived(
    outcomePresentation({ terminalOutcome: outcome, statuses: scenarioStatuses })
  );
  const usedColours = $derived(
    Array.from(
      new Set(
        scenarioStatuses
          .map((status) => status.colour)
          .filter((colour): colour is string => isEndingStatusColour(colour))
      )
    )
  );
  let statusManagerOpen = $state(false);

  /** Ranked rules live on the Scenario, not the Scene — shown here read-only so
   *  the override relationship is visible where the score is authored. */
  const rankedRules = $derived($currentScenario?.outcomeRules ?? []);

  const STATUSES: { value: OutcomeData['type']; label: string; hint: string }[] = [
    { value: 'success', label: 'Successful', hint: 'The participant reached a good result.' },
    { value: 'failure', label: 'Unsuccessful', hint: 'The participant reached a bad result.' },
    { value: 'neutral', label: 'Neutral', hint: 'It ended, without being good or bad.' },
  ];

  function setStatus(value: OutcomeData['type'] | null) {
    if (!node) return;
    if (value === null) {
      updateNodeData(nodeId, { outcome: undefined });
      return;
    }
    const { statusId: _drop, ...rest } = outcome ?? {};
    updateNodeData(nodeId, { outcome: { ...rest, type: value } });
  }

  function setCustomStatus(status: EndingStatus) {
    if (!node) return;
    updateNodeData(nodeId, {
      outcome: { ...(outcome ?? {}), type: status.semanticType, statusId: status.id },
    });
  }

  function createStatus() {
    const status = addEndingStatus({
      name: 'New status',
      semanticType: 'neutral',
      colour: ENDING_STATUS_PALETTE[0].value,
    });
    if (status) statusManagerOpen = true;
  }

  function setStatusColour(status: EndingStatus, colour: string | null) {
    updateEndingStatus(status.id, { colour });
  }

  function setScore(raw: string) {
    if (!node || !outcome) return;
    const trimmed = raw.trim();
    if (trimmed === '') {
      const { score: _drop, ...rest } = outcome;
      updateNodeData(nodeId, { outcome: rest });
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) return;
    updateNodeData(nodeId, { outcome: { ...outcome, score: parsed } });
  }

  function setFeedback(raw: string) {
    if (!node || !outcome) return;
    const trimmed = raw.trim();
    if (trimmed === '') {
      const { feedback: _drop, ...rest } = outcome;
      updateNodeData(nodeId, { outcome: rest });
      return;
    }
    updateNodeData(nodeId, { outcome: { ...outcome, feedback: raw } });
  }
</script>

<div class="space-y-5" data-lens="ending">
  {#if !isEnding}
    <!-- Not an error state — this is where the model gets explained. -->
    <div
      class="rounded-lg border border-border bg-surface-2/50 px-3 py-3 text-[12.5px] leading-relaxed text-fg-muted"
      data-ending-state="continues"
    >
      <span class="block font-medium text-fg">This scene continues.</span>
      It has {outputs.length}
      {outputs.length === 1 ? 'path' : 'paths'} leading onward, so it is not an ending. A scene becomes
      an ending when it has no paths left to take.
    </div>
  {:else}
    <div data-ending-state="ending">
      <div class="mb-2 flex items-center justify-between gap-2">
        <span class="text-[10px] font-semibold uppercase tracking-wider text-fg-faint">
          How it finishes
        </span>
        <OutcomeIndicator
          presentation={preview}
          dense
          overflowMode={$settings.chipOverflowMode === 'wrap' ? 'wrap' : 'middle'}
        />
      </div>

      <div class="flex flex-wrap gap-1.5">
        {#each STATUSES as status (status.value)}
          <button
            type="button"
            title={status.hint}
            aria-pressed={!selectedCustomStatus && outcome?.type === status.value}
            data-ending-status={status.value}
            onclick={() => setStatus(status.value)}
            class="rounded-md border px-2.5 py-1.5 text-[12px] font-medium transition-colors {!selectedCustomStatus &&
            outcome?.type === status.value
              ? 'border-accent bg-accent/10 text-fg'
              : 'border-border-strong text-fg-muted hover:bg-surface-2 hover:text-fg'}"
          >
            {status.label}
          </button>
        {/each}
        {#each scenarioStatuses as status (status.id)}
          <button
            type="button"
            title={`${status.name} (${status.semanticType})`}
            aria-pressed={selectedCustomStatus?.id === status.id}
            data-ending-status={status.id}
            onclick={() => setCustomStatus(status)}
            class="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[12px] font-medium transition-colors {selectedCustomStatus?.id ===
            status.id
              ? 'border-accent bg-accent/10 text-fg'
              : 'border-border-strong text-fg-muted hover:bg-surface-2 hover:text-fg'}"
          >
            {#if isEndingStatusColour(status.colour)}
              <span
                class="h-2.5 w-2.5 rounded-[3px] border border-current/20 forced-colors:hidden"
                style:background-color={status.colour}
                aria-hidden="true"
              ></span>
            {/if}
            {status.name}
          </button>
        {/each}
        <button
          type="button"
          title="No particular result. The Player just says the scenario is complete."
          aria-pressed={!outcome}
          data-ending-status="unspecified"
          onclick={() => setStatus(null)}
          class="rounded-md border px-2.5 py-1.5 text-[12px] font-medium transition-colors {!outcome
            ? 'border-accent bg-accent/10 text-fg'
            : 'border-border-strong text-fg-muted hover:bg-surface-2 hover:text-fg'}"
        >
          Unspecified
        </button>
      </div>
    </div>

    {#if outcome}
      <div class="space-y-3">
        <label class="block">
          <span class="mb-1 block text-[11px] font-medium text-fg-muted">Score</span>
          <input
            type="number"
            inputmode="numeric"
            value={outcome.score ?? ''}
            placeholder="No score"
            data-ending-score
            onchange={(e) => setScore(e.currentTarget.value)}
            class="w-full rounded-md border border-border-strong bg-inset px-2.5 py-1.5 text-[12.5px] text-fg placeholder:text-fg-faint focus:outline-none focus:ring-2 focus:ring-accent"
          />
        </label>

        <label class="block">
          <span class="mb-1 block text-[11px] font-medium text-fg-muted">Closing feedback</span>
          <textarea
            rows="3"
            value={outcome.feedback ?? ''}
            placeholder="What the participant should take away"
            data-ending-feedback
            onchange={(e) => setFeedback(e.currentTarget.value)}
            class="w-full resize-y rounded-md border border-border-strong bg-inset px-2.5 py-1.5 text-[12.5px] text-fg placeholder:text-fg-faint focus:outline-none focus:ring-2 focus:ring-accent"
          ></textarea>
        </label>
      </div>
    {/if}

    {#if rankedRules.length}
      <!-- The other half of the score answer: scenario-level ranked rules can
           override what this Scene says, so the relationship is stated where the
           score is set rather than being discoverable only by finishing a run. -->
      <div class="rounded-lg border border-border bg-surface-2/50 px-3 py-3" data-ending-ranked>
        <span class="block text-[11px] font-medium text-fg">
          This scenario also has {rankedRules.length} ranked
          {rankedRules.length === 1 ? 'ending rule' : 'ending rules'}
        </span>
        <span class="mt-0.5 block text-[11.5px] leading-relaxed text-fg-muted">
          The first rule whose condition matches wins at the end of a run and supplies the heading,
          feedback, and score band. If none match, this scene's own status and score are used.
        </span>
        <ul class="mt-2 space-y-1">
          {#each rankedRules as rule (rule.id)}
            <li class="flex items-baseline gap-2 text-[11.5px] text-fg-muted">
              <span class="font-medium text-fg">{rule.ending}</span>
              {#if rule.scoreBand}<span class="text-fg-faint">{rule.scoreBand}</span>{/if}
              {#if !rule.when}<span class="text-fg-faint">fallback</span>{/if}
            </li>
          {/each}
        </ul>
      </div>
    {/if}
  {/if}

  <div class="border-t border-border pt-4">
    <button
      type="button"
      class="flex w-full items-center justify-between gap-3 rounded-md px-1 py-1 text-left text-[12px] font-medium text-fg-muted transition-colors hover:text-fg"
      aria-expanded={statusManagerOpen}
      onclick={() => (statusManagerOpen = !statusManagerOpen)}
    >
      <span>Manage statuses</span>
      <span class="text-[10px] font-normal text-fg-faint">
        {scenarioStatuses.length} defined, {statusManagerOpen ? 'Hide' : 'Show'}
      </span>
    </button>

    {#if statusManagerOpen}
      <div class="mt-3 space-y-3" data-status-manager>
        <div class="flex items-start justify-between gap-3">
          <p class="text-[11.5px] leading-relaxed text-fg-muted">
            Define a name once here, then assign it to any ending in this scenario.
          </p>
          <button
            type="button"
            onclick={createStatus}
            class="shrink-0 rounded-md border border-border-strong px-2 py-1 text-[11px] font-medium text-fg-muted transition-colors hover:border-accent hover:text-fg"
          >
            + Add status
          </button>
        </div>

        {#if scenarioStatuses.length === 0}
          <div
            class="rounded-lg border border-dashed border-border-strong px-3 py-4 text-center text-[11.5px] text-fg-faint"
          >
            No custom statuses yet. The three built-ins remain available everywhere.
          </div>
        {/if}

        {#each scenarioStatuses as status (status.id)}
          <section class="space-y-3 rounded-lg border border-border bg-surface-2/35 p-3">
            <div class="grid grid-cols-[minmax(0,1fr)_8.5rem] gap-2">
              <label class="block min-w-0">
                <span class="mb-1 block text-[10.5px] font-medium text-fg-muted">Name</span>
                <input
                  value={status.name}
                  maxlength={ENDING_STATUS_NAME_MAX_LENGTH}
                  onchange={(e) => {
                    if (!updateEndingStatus(status.id, { name: e.currentTarget.value })) {
                      e.currentTarget.value = status.name;
                    }
                  }}
                  class="w-full rounded-md border border-border-strong bg-inset px-2 py-1.5 text-[12px] text-fg focus:outline-none focus:ring-2 focus:ring-accent"
                />
              </label>
              <label class="block">
                <span class="mb-1 block text-[10.5px] font-medium text-fg-muted">Meaning</span>
                <select
                  value={status.semanticType}
                  onchange={(e) =>
                    updateEndingStatus(status.id, {
                      semanticType: e.currentTarget.value as EndingStatus['semanticType'],
                    })}
                  class="w-full rounded-md border border-border-strong bg-inset px-2 py-1.5 text-[12px] text-fg focus:outline-none focus:ring-2 focus:ring-accent"
                >
                  <option value="success">Successful</option>
                  <option value="failure">Unsuccessful</option>
                  <option value="neutral">Neutral</option>
                </select>
              </label>
            </div>

            <div>
              <span class="mb-1.5 block text-[10.5px] font-medium text-fg-muted"
                >Curated colours</span
              >
              <div class="flex flex-wrap gap-1.5">
                {#each ENDING_STATUS_PALETTE as colour (colour.value)}
                  <button
                    type="button"
                    title={colour.label}
                    aria-label={`Use ${colour.label}`}
                    aria-pressed={status.colour === colour.value}
                    onclick={() => setStatusColour(status, colour.value)}
                    class="h-7 w-7 rounded-md border-2 transition-transform hover:scale-105 {status.colour ===
                    colour.value
                      ? 'border-fg'
                      : 'border-transparent ring-1 ring-border-strong'} forced-colors:border-current"
                    style:background-color={colour.value}
                  ></button>
                {/each}
              </div>
            </div>

            {#if usedColours.length}
              <div>
                <span class="mb-1.5 block text-[10.5px] font-medium text-fg-muted">
                  Colours used in this scenario
                </span>
                <div class="flex flex-wrap gap-1.5">
                  {#each usedColours as colour (colour)}
                    <button
                      type="button"
                      aria-label={`Reuse ${colour}`}
                      title={colour}
                      onclick={() => setStatusColour(status, colour)}
                      class="h-6 w-6 rounded-md border border-border-strong transition-transform hover:scale-105 forced-colors:border-current"
                      style:background-color={colour}
                    ></button>
                  {/each}
                </div>
              </div>
            {/if}

            <div class="flex items-end gap-2">
              <label class="block min-w-0 flex-1">
                <span class="mb-1 block text-[10.5px] font-medium text-fg-muted">Custom colour</span
                >
                <input
                  type="color"
                  value={isEndingStatusColour(status.colour)
                    ? status.colour
                    : ENDING_STATUS_PALETTE[0].value}
                  onchange={(e) => setStatusColour(status, e.currentTarget.value)}
                  class="h-8 w-full cursor-pointer rounded-md border border-border-strong bg-inset p-1"
                  aria-label={`Custom colour for ${status.name}`}
                />
              </label>
              {#if status.colour}
                <button
                  type="button"
                  onclick={() => setStatusColour(status, null)}
                  class="rounded-md px-2 py-1.5 text-[11px] text-fg-faint hover:text-fg"
                >
                  No colour
                </button>
              {/if}
              <button
                type="button"
                onclick={() => removeEndingStatus(status.id)}
                class="rounded-md px-2 py-1.5 text-[11px] text-fg-faint hover:text-failure"
                aria-label={`Delete ${status.name}`}
              >
                Delete
              </button>
            </div>
          </section>
        {/each}
      </div>
    {/if}
  </div>
</div>
