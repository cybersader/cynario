<script lang="ts">
  // The CAPTURE-EFFECT editor for the Rules lens (dd-2026-07-10 capture split).
  // A capture (player-input output) is authored here as a DO-effect — "DO capture
  // → var (type)" — consistent with the WHEN/IF/DO rule idiom already in the Rules
  // lens. This is the config half of the dissolved InputsSection: the type, the
  // bound variable, validation/options, min/max, required/default. The capture's
  // LABEL, placement tie, and remove live on its Paths-lens row; only its BEHAVIOUR
  // lives here. No schema change — a capture is still a `node.data.outputs[]` entry
  // whose value flows into `input.var` via a `capture` Action in the Scene's onExit
  // (the same record-once path the runtime replays).
  //
  // Self-contained off nodeId (store-only, like the old InputsSection), so it drops
  // into the Rules body with no new prop threading.
  import { currentScenario, updateNodeData } from '@/stores/scenarioStore';
  import type { Output } from '@/types/scenario';
  import { LogicPicker, type PickerOption } from '@/lib/ui';
  import { FAMILY } from '../shared';
  import {
    INPUT_TYPE_DEFS,
    isInputOutput,
    setInputVar as makeSetInputVar,
    setInputType as makeSetInputType,
    patchInputConfig as makePatchInputConfig,
    addOption as makeAddOption,
    renameOption as makeRenameOption,
    removeOption as makeRemoveOption,
    moveOption as makeMoveOption,
    type InputType,
    type InputEdit,
  } from '../inputsLogic';

  let { nodeId }: { nodeId: string } = $props();

  const scenario = $derived($currentScenario);
  const node = $derived(scenario?.nodes.find((n) => n.id === nodeId));
  const captures = $derived((node?.data.outputs ?? []).filter((o) => isInputOutput(o)));

  // The bound-var edit commits BOTH the outputs array and the Scene onExit in ONE
  // store update so the capture Action can never desync from `input.var` (the pure
  // round-trip lives in ../inputsLogic — same lockstep the old InputsSection used).
  const curOutputs = () => node?.data.outputs ?? [];
  const curOnExit = () => node?.data.logic?.onExit ?? [];
  function commitInputEdit(edit: InputEdit) {
    updateNodeData(nodeId, {
      outputs: edit.outputs,
      logic: { ...(node?.data.logic ?? {}), onExit: edit.onExit },
    });
  }
  function setInputVar(id: string, v: string) {
    commitInputEdit(makeSetInputVar(curOutputs(), curOnExit(), id, v));
  }
  function setInputType(id: string, t: InputType) {
    updateNodeData(nodeId, { outputs: makeSetInputType(curOutputs(), id, t) });
  }
  function setInputBound(id: string, which: 'min' | 'max', raw: string) {
    const value = raw.trim() === '' ? undefined : Number(raw);
    updateNodeData(nodeId, {
      outputs: makePatchInputConfig(curOutputs(), id, { [which]: value }),
    });
  }
  function setInputRequired(id: string, required: boolean) {
    updateNodeData(nodeId, { outputs: makePatchInputConfig(curOutputs(), id, { required }) });
  }
  function setInputDefault(id: string, def: boolean) {
    updateNodeData(nodeId, { outputs: makePatchInputConfig(curOutputs(), id, { default: def }) });
  }
  function addOption(id: string) {
    updateNodeData(nodeId, { outputs: makeAddOption(curOutputs(), id) });
  }
  function renameOption(id: string, idx: number, value: string) {
    updateNodeData(nodeId, { outputs: makeRenameOption(curOutputs(), id, idx, value) });
  }
  function removeOption(id: string, idx: number) {
    updateNodeData(nodeId, { outputs: makeRemoveOption(curOutputs(), id, idx) });
  }
  function moveOption(id: string, from: number, to: number) {
    updateNodeData(nodeId, { outputs: makeMoveOption(curOutputs(), id, from, to) });
  }

  const inputTypeOptions: PickerOption[] = INPUT_TYPE_DEFS.map((d) => ({
    value: d.type,
    label: d.label,
  }));
  function labelOf(o: Output): string {
    return o.label?.trim() || 'this capture';
  }
</script>

{#if node && captures.length}
  <section class="space-y-3">
    <div class="text-[10px] font-semibold uppercase tracking-wider text-fg-faint">Captures</div>
    {#each captures as capture (capture.id)}
      <div class="rounded-xl bg-inset px-3.5 pb-2.5 pt-0.5">
        <!-- header: DO capture → var (type) — the effect idiom. -->
        <div class="flex items-start gap-3 py-2.5">
          <span class="w-9 shrink-0 pt-1.5 text-[10px] font-bold tracking-wider text-fg-faint"
            >DO</span
          >
          <div class="min-w-0 flex-1 space-y-2.5">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="h-2 w-2 rounded-sm {FAMILY.memory.dot}"></span>
              <span class="text-[11px] font-semibold {FAMILY.memory.text}">capture</span>
              <span class="text-[12px] text-fg-muted">
                → {labelOf(capture)}
              </span>
            </div>

            <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
              <LogicPicker
                class="w-28 flex-none"
                value={capture.type ?? 'text'}
                options={inputTypeOptions}
                ariaLabel="Capture type"
                onchange={(v) => setInputType(capture.id, v as InputType)}
              />
              <!-- bound variable -->
              <label class="inline-flex items-center gap-1.5 font-mono text-[12px] text-fg-muted">
                <span class="font-semibold text-fg-faint">→</span>
                <input
                  value={capture.input?.var ?? ''}
                  onchange={(e) => setInputVar(capture.id, (e.target as HTMLInputElement).value)}
                  placeholder="variable"
                  spellcheck="false"
                  aria-label="Capture into variable: {labelOf(capture)}"
                  class="w-28 rounded-md bg-surface px-1.5 py-1 text-[12px] text-fg focus:outline-none focus:ring-1 focus:ring-accent"
                />
              </label>

              {#if capture.type === 'number'}
                <label class="inline-flex items-center gap-1.5 text-[12px] text-fg-muted">
                  min
                  <input
                    type="number"
                    value={capture.input?.min ?? ''}
                    onchange={(e) =>
                      setInputBound(capture.id, 'min', (e.target as HTMLInputElement).value)}
                    class="w-16 rounded-md bg-surface px-1.5 py-1 text-[12px] text-fg focus:outline-none focus:ring-1 focus:ring-accent"
                  />
                </label>
                <label class="inline-flex items-center gap-1.5 text-[12px] text-fg-muted">
                  max
                  <input
                    type="number"
                    value={capture.input?.max ?? ''}
                    onchange={(e) =>
                      setInputBound(capture.id, 'max', (e.target as HTMLInputElement).value)}
                    class="w-16 rounded-md bg-surface px-1.5 py-1 text-[12px] text-fg focus:outline-none focus:ring-1 focus:ring-accent"
                  />
                </label>
              {/if}

              {#if capture.type === 'boolean'}
                <label class="inline-flex items-center gap-1.5 text-[12px] text-fg-muted">
                  <input
                    type="checkbox"
                    checked={capture.input?.default ?? false}
                    onchange={(e) =>
                      setInputDefault(capture.id, (e.target as HTMLInputElement).checked)}
                    class="h-3.5 w-3.5 rounded text-accent focus:ring-accent"
                  />
                  on by default
                </label>
              {:else}
                <label class="inline-flex items-center gap-1.5 text-[12px] text-fg-muted">
                  <input
                    type="checkbox"
                    checked={capture.input?.required ?? false}
                    onchange={(e) =>
                      setInputRequired(capture.id, (e.target as HTMLInputElement).checked)}
                    class="h-3.5 w-3.5 rounded text-accent focus:ring-accent"
                  />
                  required
                </label>
              {/if}
            </div>

            {#if capture.type === 'enum' || capture.type === 'multi'}
              <!-- inline options editor (add / rename / remove / reorder) -->
              <div class="flex flex-col gap-1.5">
                {#each capture.input?.options ?? [] as opt, oi (oi)}
                  <div class="flex items-center gap-1.5">
                    <input
                      value={opt}
                      onchange={(e) =>
                        renameOption(capture.id, oi, (e.target as HTMLInputElement).value)}
                      placeholder={`Option ${oi + 1}`}
                      class="min-w-0 flex-1 rounded-md bg-surface px-2 py-1 text-[13px] text-fg focus:outline-none focus:ring-1 focus:ring-accent"
                    />
                    <button
                      type="button"
                      onclick={() => moveOption(capture.id, oi, oi - 1)}
                      disabled={oi === 0}
                      class="flex-none rounded p-1 text-fg-faint hover:text-fg disabled:opacity-30"
                      title="Move up"
                      aria-label="Move option up"
                    >
                      <svg
                        class="h-3.5 w-3.5"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                      >
                        <path stroke-linecap="round" stroke-linejoin="round" d="M5 15l7-7 7 7" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      onclick={() => moveOption(capture.id, oi, oi + 1)}
                      disabled={oi === (capture.input?.options?.length ?? 0) - 1}
                      class="flex-none rounded p-1 text-fg-faint hover:text-fg disabled:opacity-30"
                      title="Move down"
                      aria-label="Move option down"
                    >
                      <svg
                        class="h-3.5 w-3.5"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                      >
                        <path stroke-linecap="round" stroke-linejoin="round" d="M19 9l-7 7-7-7" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      onclick={() => removeOption(capture.id, oi)}
                      class="flex-none rounded p-1 text-fg-faint hover:text-failure"
                      title="Remove option"
                      aria-label="Remove option"
                    >
                      <svg
                        class="h-3.5 w-3.5"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                      >
                        <path
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          d="M6 6l12 12M18 6L6 18"
                        />
                      </svg>
                    </button>
                  </div>
                {/each}
                <button
                  type="button"
                  onclick={() => addOption(capture.id)}
                  class="inline-flex items-center gap-1.5 self-start rounded-md px-1 py-1 text-[12px] font-medium text-fg-faint transition-colors hover:text-accent"
                >
                  <svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M12 5v14M5 12h14" />
                  </svg>
                  option
                </button>
              </div>
            {/if}
          </div>
        </div>
      </div>
    {/each}
  </section>
{/if}
