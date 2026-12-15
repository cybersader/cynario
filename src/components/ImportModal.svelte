<script lang="ts">
  // Import safety gate. An untrusted scenario (a file you opened, or pasted
  // JSON) is validated locally — against the scenario shape AND the logic
  // allow-list/caps — BEFORE anything loads. Pass → plain-language guarantees +
  // a "what's inside" summary, then Open. Fail → fail-closed: the specific
  // reason, the check ledger, and NO "load anyway" path. First-party samples
  // don't surface this modal, but they are still run through inspectImport()
  // upstream before saving — every scenario clears the same gate.
  import { failureReason, importFailed } from '@/lib/telemetry/milestones';
  import { Button, Badge } from '@/lib/ui';
  import {
    inspectImport,
    saveScenario,
    MAX_IMPORT_TEXT_LENGTH,
    type ImportInspection,
  } from '@/lib/storage';
  import type { Scenario } from '@/types/scenario';
  import {
    sniffBundleKind,
    unpackScenarioBundle,
    isUnpackError,
    commitBundleAssets,
    describeDroppedAssets,
    ASSET_BUNDLE_IMPORT_LIMITS,
    type UnpackedAsset,
  } from '@/lib/assets/scenarioBundle';

  let {
    open = false,
    onclose,
    onimported,
  }: {
    open?: boolean;
    onclose?: () => void;
    onimported?: (_scenario: Scenario) => void;
  } = $props();

  type Phase = 'choose' | 'pass' | 'fail' | 'done';

  let phase = $state<Phase>('choose');
  /** The gate passed but the local write did not land (quota is the usual cause). */
  let saveFailed = $state(false);
  let inspection = $state<ImportInspection | null>(null);
  let pasteText = $state('');
  let pasteError = $state('');
  let savedTitle = $state('');
  let fileInput: HTMLInputElement;
  let dragActive = $state(false);

  // A dropped file is routed through the hidden input rather than a parallel
  // code path, so it crosses the exact same sniff/size/inspect gate as one
  // chosen through the picker.
  function handleDrop(event: DragEvent) {
    event.preventDefault();
    dragActive = false;
    const file = event.dataTransfer?.files?.[0];
    if (!file || !fileInput) return;
    const transfer = new DataTransfer();
    transfer.items.add(file);
    fileInput.files = transfer.files;
    // `bubbles: true` is load-bearing, not tidiness. Svelte delegates `change`
    // to the root, so a non-bubbling synthetic one never reaches `onchange` and
    // the dropped file is silently dropped on the floor — which is exactly what
    // it did, in production, until a test actually performed a drop.
    fileInput.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // ── zip bundle staging (video-upload v3) ──
  // A `.cynario.zip` bundle's scenario.json runs through the SAME gate as a
  // plain file (see runInspection) — these hold the asset bytes alongside it,
  // in memory only, until the user actually commits by clicking "Open
  // scenario". A cancelled import must leave IndexedDB untouched.
  let pendingAssets = $state<UnpackedAsset[]>([]);
  /** Asset members the zip carried that were already dropped at UNPACK time
   *  (bad hash name / missing or disallowed mime) — folded into the final
   *  notice alongside whatever commitBundleAssets drops at write time. */
  let pendingSkipped = $state(0);
  /** Set once import completes — the plain-language "N media files skipped" line. */
  let droppedAssetNotice = $state('');

  // Plain-language copy for the pass-state guarantees (the three promises).
  const guarantees = [
    {
      title: 'Structure is valid',
      desc: 'The file matches the scenario format: a valid graph of nodes, paths, and endings we can read.',
    },
    {
      title: 'No code can run',
      desc: 'No scripts run. Rich media renders inside a locked-down sandbox, isolated from your library: this file can’t reach your files, network, or the rest of the app.',
    },
    {
      title: 'Logic stays inside the rails',
      desc: 'Rules use only the allowed, no-scripting set (compare, math, show / hide), within strict depth and size caps, so they always finish and can’t reach into the app.',
    },
  ];

  // Plain-language labels for each ledger row in the fail state.
  const ledgerCopy: Record<string, { label: string; sub: string }> = {
    shape: {
      label: 'Shape of the file',
      sub: 'Valid scenario layout: nodes and paths in the scenario format.',
    },
    size: { label: 'Size is sane', sub: 'Within the ceiling for nodes, paths, and rule steps.' },
    allowlist: {
      label: 'Only known rule pieces',
      sub: 'Every comparison and math piece is on the allowed list: no scripting.',
    },
    reserved: {
      label: 'No reserved names touched',
      sub: 'No rule reaches into protected internals.',
    },
    depth: { label: 'Rules stay shallow enough', sub: 'No rule nests past the depth limit.' },
  };
  const ledgerOrder = ['shape', 'size', 'allowlist', 'reserved', 'depth'] as const;

  function reset() {
    phase = 'choose';
    saveFailed = false;
    inspection = null;
    pasteText = '';
    pasteError = '';
    savedTitle = '';
    pendingAssets = [];
    pendingSkipped = 0;
    droppedAssetNotice = '';
    if (fileInput) fileInput.value = '';
  }

  function close() {
    reset();
    onclose?.();
  }

  let importBytes = NaN;
  function runInspection(
    content: string,
    source: string,
    file?: { started: number; bytes: number }
  ) {
    const result = inspectImport(content, source, { file });
    if (result.ok) importBytes = file?.bytes ?? new Blob([content]).size;
    inspection = result;
    phase = result.ok ? 'pass' : 'fail';
  }

  /** A bundle-unpack failure (bad zip, missing scenario.json…) reads through
   *  the exact same fail-state UI as a validateScenario refusal — one "shape"
   *  check, held at the door, no "load anyway". */
  function failBundle(detail: string, source: string) {
    inspection = {
      ok: false,
      verdictTitle: 'This file isn’t a valid bundle',
      verdictBody:
        'The file couldn’t be read as a scenario bundle at all. Nothing from it was loaded, run, or added to your library.',
      detail,
      checks: [{ key: 'shape', status: 'fail' }],
      source,
    };
    phase = 'fail';
  }

  async function handleFile(event: Event) {
    const target = event.target as HTMLInputElement;
    const file = target.files?.[0];
    if (!file) return;
    const source = `opened from file: ${file.name}`;
    try {
      await inspectFile(target, file, source);
    } catch (error) {
      importFailed(file.size, failureReason(error));
      throw error;
    }
  }

  async function inspectFile(target: HTMLInputElement, file: File, source: string) {
    const timing = { started: performance.now(), bytes: file.size };
    pendingAssets = [];
    pendingSkipped = 0;

    // Sniff a small prefix before allocating the whole untrusted file. JSON and
    // zip use separate byte budgets; unknown files never get fully buffered.
    const prefix = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
    const kind = sniffBundleKind(prefix);

    if (kind === 'zip') {
      if (file.size > ASSET_BUNDLE_IMPORT_LIMITS.compressedBytes) {
        target.value = '';
        importFailed(file.size, 'unsupported');
        failBundle(
          `This bundle is too large to inspect safely (max ${ASSET_BUNDLE_IMPORT_LIMITS.compressedBytes} compressed bytes).`,
          source
        );
        return;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      const unpacked = unpackScenarioBundle(bytes);
      target.value = '';
      if (isUnpackError(unpacked)) {
        importFailed(file.size, 'invalid');
        failBundle(unpacked.error, source);
        return;
      }
      pendingAssets = unpacked.assets;
      pendingSkipped = unpacked.skipped;
      runInspection(unpacked.scenarioText, source, timing);
      return;
    }

    if (kind === 'json') {
      // UTF-8 may use up to four bytes per decoded character. The downstream
      // import gate still enforces its exact text and compact-scenario limits.
      if (file.size > MAX_IMPORT_TEXT_LENGTH * 4) {
        target.value = '';
        importFailed(file.size, 'unsupported');
        failBundle('This scenario file is too large to inspect safely.', source);
        return;
      }
      const content = await file.text();
      runInspection(content, source, timing);
      target.value = '';
      return;
    }

    target.value = '';
    importFailed(file.size, 'unsupported');
    failBundle('This file is neither scenario JSON nor a .cynario.zip bundle.', source);
  }

  function handlePaste() {
    pasteError = '';
    if (!pasteText.trim()) {
      pasteError = 'Paste a scenario’s JSON first.';
      return;
    }
    pendingAssets = [];
    pendingSkipped = 0;
    runInspection(pasteText, 'pasted JSON');
  }

  async function handleOpen() {
    if (!inspection || !inspection.ok) return;
    // Commit staged asset bytes ONLY now, on explicit confirm — cancelling at
    // any earlier phase leaves IndexedDB untouched. Reuses the store's own
    // hash/mime/size verify (commitBundleAssets → putAsset); anything that
    // doesn't check out is dropped, not the scenario import.
    const commit =
      pendingAssets.length > 0
        ? await commitBundleAssets(
            pendingAssets,
            new Set(
              inspection.scenario.nodes.flatMap((node) => {
                const src = node.data.image?.src;
                const match =
                  typeof src === 'string' ? /^asset:sha256-([0-9a-f]{64})$/.exec(src) : null;
                return match ? [match[1]] : [];
              })
            )
          )
        : { written: 0, dropped: 0 };
    droppedAssetNotice = describeDroppedAssets(pendingSkipped + commit.dropped)[0] ?? '';
    // `persisted` is not decoration: saveScenario writes the Scenario body and
    // then appends its id to the library index as a SEPARATE write, so the body
    // can land while the index append fails on quota. Announcing success there
    // would be a lie the user discovers later — the caller reloads through the
    // index, the Scenario is not in it, and it appears to vanish while an
    // orphaned body (and the assets committed just above) stay on disk.
    const result = saveScenario(inspection.scenario);
    savedTitle = result.scenario.meta.title;
    saveFailed = !result.persisted;
    // Don't hand a Scenario the library cannot see to the caller.
    if (saveFailed) importFailed(importBytes, 'unknown');
    else onimported?.(result.scenario);
    phase = 'done';
  }

  // Reset whenever the modal is (re)opened.
  $effect(() => {
    if (open) reset();
  });

  function onKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') close();
  }
</script>

<svelte:window onkeydown={open ? onKeydown : undefined} />

{#if open}
  <!-- scrim -->
  <div
    class="fixed inset-0 z-[80] flex items-end justify-center overflow-y-auto bg-canvas/70 p-0 backdrop-blur-sm fine:items-center fine:p-6"
    role="dialog"
    aria-modal="true"
    aria-label="Import a scenario"
  >
    <!-- backdrop click closes (only from non-done states with no destructive risk) -->
    <button type="button" class="absolute inset-0 cursor-default" aria-label="Close" onclick={close}
    ></button>

    <div
      class="relative z-[81] flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-2xl border border-border-strong bg-surface shadow-2xl fine:max-w-2xl fine:rounded-2xl"
    >
      {#if phase === 'choose'}
        <!-- ── CHOOSE: pick a file or paste JSON ── -->
        <header class="flex items-start gap-3 border-b border-border px-5 py-4">
          <span
            class="grid h-10 w-10 flex-none place-items-center rounded-xl bg-accent/12 text-accent-strong"
            aria-hidden="true"
          >
            <svg
              class="h-5 w-5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M4 16v1a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-1M16 8l-4-4m0 0L8 8m4-4v12" />
            </svg>
          </span>
          <div class="min-w-0 flex-1">
            <h2 class="text-base font-semibold text-fg">Import a scenario</h2>
            <p class="mt-0.5 text-xs text-fg-muted">
              Checked here on your device, before anything runs. Nothing is uploaded.
              <a
                href="/security"
                class="font-medium text-accent-strong underline-offset-2 hover:underline"
                >How this stays safe →</a
              >
            </p>
          </div>
        </header>

        <div class="space-y-5 overflow-y-auto px-5 py-5">
          <!-- file picker -->
          <button
            type="button"
            onclick={() => fileInput.click()}
            ondragover={(e) => {
              e.preventDefault();
              dragActive = true;
            }}
            ondragenter={(e) => {
              e.preventDefault();
              dragActive = true;
            }}
            ondragleave={() => (dragActive = false)}
            ondrop={handleDrop}
            data-import-dropzone="true"
            class="flex w-full items-center gap-3 rounded-xl border border-dashed bg-inset px-4 py-4 text-left transition-colors hover:border-accent hover:bg-surface-2 {dragActive
              ? 'border-accent bg-surface-2'
              : 'border-border-strong'}"
          >
            <span
              class="grid h-10 w-10 flex-none place-items-center rounded-lg bg-surface-2 text-fg-muted"
              aria-hidden="true"
            >
              <svg
                class="h-5 w-5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M14 3v4a1 1 0 0 0 1 1h4" /><path
                  d="M5 3h9l5 5v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"
                />
              </svg>
            </span>
            <span class="min-w-0">
              <span class="block text-sm font-medium text-fg">Choose a file, or drop one here</span>
              <span class="block text-xs text-fg-muted"
                >A <code class="rounded bg-surface-2 px-1 text-[11px]">.cynario</code>,
                <code class="rounded bg-surface-2 px-1 text-[11px]">.json</code>, or
                <code class="rounded bg-surface-2 px-1 text-[11px]">.cynario.zip</code> scenario</span
              >
            </span>
          </button>

          <div class="flex items-center gap-3 text-[11px] uppercase tracking-wide text-fg-faint">
            <span class="h-px flex-1 bg-border"></span>or paste JSON<span
              class="h-px flex-1 bg-border"
            ></span>
          </div>

          <!-- paste JSON -->
          <div>
            <textarea
              bind:value={pasteText}
              rows="5"
              placeholder={'{\n  "cynario": "2.0",\n  "scenario": { ... }\n}'}
              class="w-full resize-y rounded-md border border-border-strong bg-inset px-3 py-2 font-mono text-xs text-fg placeholder:text-fg-faint focus:outline-none focus:ring-2 focus:ring-accent"
            ></textarea>
            {#if pasteError}
              <p class="mt-1.5 text-xs text-failure">{pasteError}</p>
            {/if}
          </div>

          <input
            type="file"
            accept=".cynario,.json,application/json,.zip,application/zip"
            bind:this={fileInput}
            onchange={handleFile}
            class="hidden"
          />
        </div>

        <footer class="flex items-center gap-2 border-t border-border bg-inset/50 px-5 py-4">
          <span class="hidden items-center gap-1.5 text-[11px] text-fg-faint sm:flex">
            <svg
              class="h-3.5 w-3.5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" />
            </svg>
            Checked on this device
          </span>
          <span class="flex-1"></span>
          <Button variant="secondary" onclick={close}>Cancel</Button>
          <Button variant="primary" onclick={handlePaste}>Review</Button>
        </footer>
      {:else if phase === 'pass' && inspection?.ok}
        <!-- ── PASS: safe to open ── -->
        <header
          class="flex items-start gap-3 border-b border-border px-5 py-4"
          style="background: linear-gradient(180deg, rgb(var(--success) / 0.12), rgb(var(--success) / 0.02));"
        >
          <span
            class="grid h-11 w-11 flex-none place-items-center rounded-xl text-success"
            style="background: rgb(var(--success) / 0.14); box-shadow: 0 0 0 1px rgb(var(--success) / 0.4) inset;"
            aria-hidden="true"
          >
            <svg
              class="h-6 w-6"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2.2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M12 2 4 5v6c0 5 3.4 7.7 8 9 4.6-1.3 8-4 8-9V5l-8-3Z" /><path
                d="m9 12 2 2 4-4"
              />
            </svg>
          </span>
          <div class="min-w-0 flex-1">
            <div class="text-[11px] font-bold uppercase tracking-wider text-success">
              Safe to open
            </div>
            <h2 class="mt-0.5 text-base font-semibold leading-snug text-fg">
              “{inspection.summary.title}” passed the safety check
            </h2>
            <p class="mt-1 text-xs text-fg-muted">
              Checked on your device, before anything ran. Nothing left your machine.
            </p>
          </div>
          <Badge tone="warning" class="flex-none">Imported</Badge>
        </header>

        <div class="grid gap-5 overflow-y-auto px-5 py-5 sm:grid-cols-[1fr_260px]">
          <!-- the three guarantees -->
          <div>
            <p class="mb-3 text-[11px] font-bold uppercase tracking-wider text-fg-faint">
              What we verified
            </p>
            <div class="space-y-2.5">
              {#each guarantees as g (g.title)}
                <div class="flex gap-3 rounded-lg border border-border bg-surface-2/50 px-3 py-2.5">
                  <span
                    class="mt-0.5 grid h-5 w-5 flex-none place-items-center rounded-full bg-success/15 text-success"
                    aria-hidden="true"
                  >
                    <svg
                      class="h-3.5 w-3.5"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="3"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                    >
                      <path d="m5 12 5 5 9-11" />
                    </svg>
                  </span>
                  <div class="min-w-0">
                    <div class="flex items-center gap-2 text-sm font-medium text-fg">
                      {g.title}<Badge tone="success">Passed</Badge>
                    </div>
                    <p class="mt-0.5 text-xs leading-relaxed text-fg-muted">{g.desc}</p>
                  </div>
                </div>
              {/each}
            </div>
            <div
              class="mt-3 flex gap-3 rounded-lg border border-accent/30 bg-accent/[0.06] px-3 py-2.5"
            >
              <span
                class="mt-0.5 grid h-5 w-5 flex-none place-items-center rounded-full bg-accent/15 text-accent-strong"
                aria-hidden="true"
              >
                <svg
                  class="h-3.5 w-3.5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <circle cx="12" cy="12" r="9" /><path d="M12 16v-4M12 8h.01" />
                </svg>
              </span>
              <div class="min-w-0">
                <div class="text-sm font-medium text-fg">In plain terms</div>
                <p class="mt-0.5 text-xs leading-relaxed text-fg-muted">
                  It’s a story with branching choices and a scoreboard, not a program. The worst it
                  can do is show you a confusing scenario.
                </p>
              </div>
            </div>
          </div>

          <!-- what's inside -->
          <div class="overflow-hidden rounded-xl border border-border bg-inset">
            <div
              class="border-b border-border px-3.5 py-2.5 text-[11px] font-bold uppercase tracking-wider text-fg-faint"
            >
              What’s inside
            </div>
            <div class="space-y-1 p-3.5">
              {#if inspection.summary.description}
                <p class="mb-2 line-clamp-3 text-xs leading-relaxed text-fg-muted">
                  {inspection.summary.description}
                </p>
              {/if}
              {#each [['Nodes & paths', `${inspection.summary.nodes} nodes and ${inspection.summary.edges} paths`], ['Endings', `${inspection.summary.outcomes}`], ['Variables', inspection.summary.variables ? `${inspection.summary.variables}` : 'none'], ['Gated choices', inspection.summary.gatedChoices ? `${inspection.summary.gatedChoices}` : 'none'], ['Est. time', `~${inspection.summary.estimatedMinutes} min`]] as [label, value] (label)}
                <div
                  class="flex items-center justify-between gap-2 border-t border-border py-1.5 text-xs first:border-t-0"
                >
                  <span class="text-fg-muted">{label}</span>
                  <span class="font-semibold tabular-nums text-fg">{value}</span>
                </div>
              {/each}
              {#if pendingAssets.length || pendingSkipped}
                <div
                  class="flex items-center justify-between gap-2 border-t border-border py-1.5 text-xs"
                >
                  <span class="text-fg-muted">Media files</span>
                  <span class="font-semibold tabular-nums text-fg"
                    >{pendingAssets.length} bundled{pendingSkipped
                      ? `, ${pendingSkipped} skipped`
                      : ''}</span
                  >
                </div>
              {/if}
              {#if inspection.summary.contentTypes.length}
                <div class="flex flex-wrap gap-1.5 pt-2">
                  {#each inspection.summary.contentTypes as ct (ct)}
                    <span
                      class="rounded border border-border bg-surface-2 px-2 py-0.5 text-[11px] text-fg-muted"
                      >{ct}</span
                    >
                  {/each}
                </div>
              {/if}
            </div>
          </div>
        </div>

        <footer
          class="flex flex-col-reverse gap-2 border-t border-border bg-inset/50 px-5 py-4 sm:flex-row sm:items-center"
        >
          <span class="hidden items-center gap-1.5 text-[11px] text-fg-faint sm:flex">
            <svg
              class="h-3.5 w-3.5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" />
            </svg>
            No file was uploaded anywhere
          </span>
          <span class="hidden flex-1 sm:block"></span>
          <Button variant="secondary" class="w-full sm:w-auto" onclick={close}>Cancel</Button>
          <Button variant="primary" class="w-full sm:w-auto" onclick={handleOpen}
            >Open scenario</Button
          >
        </footer>
      {:else if phase === 'fail' && inspection && !inspection.ok}
        <!-- ── FAIL: held at the door (fail-closed) ── -->
        <header
          class="flex items-start gap-3 border-b border-border px-5 py-4"
          style="background: rgb(var(--warning) / 0.06);"
        >
          <span
            class="grid h-11 w-11 flex-none place-items-center rounded-xl text-warning"
            style="background: rgb(var(--warning) / 0.14); border: 1px solid rgb(var(--warning) / 0.45);"
            aria-hidden="true"
          >
            <svg
              class="h-6 w-6"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M12 3l7 3v5c0 4.5-3 8.4-7 10-4-1.6-7-5.5-7-10V6z" /><path
                d="M12 8.5v4M12 16h.01"
              />
            </svg>
          </span>
          <div class="min-w-0 flex-1">
            <h2 class="text-base font-semibold text-fg">This scenario was held at the door</h2>
            <p class="mt-1 text-xs leading-relaxed text-fg-muted">
              It came from outside your library, so it was checked before anything opened. The check
              did not pass: nothing from this file has run, loaded, or been added to your work.
            </p>
            <span
              class="mt-2 inline-flex items-center gap-1.5 rounded-full border border-border bg-inset px-2 py-1 font-mono text-[11px] text-fg-muted"
            >
              <svg
                class="h-3 w-3 text-fg-faint"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M14 3v4a1 1 0 0 0 1 1h4" /><path
                  d="M5 3h9l5 5v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"
                />
              </svg>
              {inspection.source}
            </span>
          </div>
        </header>

        <div class="space-y-4 overflow-y-auto px-5 py-5">
          <!-- the specific reason -->
          <div
            class="flex items-start gap-3 rounded-xl border border-failure/30 bg-failure/[0.06] px-4 py-3.5"
          >
            <span class="mt-0.5 flex-none text-failure" aria-hidden="true">
              <svg
                class="h-5 w-5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path
                  d="M10.3 4l-7 12a2 2 0 0 0 1.7 3h14a2 2 0 0 0 1.7-3l-7-12a2 2 0 0 0-3.4 0z"
                /><path d="M12 9v4m0 4h.01" />
              </svg>
            </span>
            <div class="min-w-0">
              <div class="text-sm font-semibold text-fg">{inspection.verdictTitle}</div>
              <p class="mt-1 text-xs leading-relaxed text-fg-muted">{inspection.verdictBody}</p>
              <div
                class="mt-2.5 overflow-x-auto rounded-md border border-border bg-inset px-3 py-2 font-mono text-[11px] leading-relaxed text-fg-muted"
              >
                {inspection.detail}
              </div>
            </div>
          </div>

          <!-- the check ledger -->
          <div class="overflow-hidden rounded-xl border border-border">
            <div
              class="flex items-center justify-between border-b border-border bg-surface-2 px-3.5 py-2"
            >
              <span class="text-[11px] font-bold uppercase tracking-wider text-fg-faint"
                >What was checked, before anything opened</span
              >
              <Badge tone="failure">Refused</Badge>
            </div>
            {#each ledgerOrder as key (key)}
              {@const row = inspection.checks.find((c) => c.key === key)}
              {#if row}
                <div
                  class="flex items-center gap-3 border-t border-border px-3.5 py-2.5 first:border-t-0"
                >
                  {#if row.status === 'pass'}
                    <span
                      class="grid h-4.5 w-4.5 flex-none place-items-center rounded-full bg-success/15 text-success"
                      aria-hidden="true"
                    >
                      <svg
                        class="h-3 w-3"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="3"
                        stroke-linecap="round"
                        stroke-linejoin="round"><path d="M20 6L9 17l-5-5" /></svg
                      >
                    </span>
                  {:else if row.status === 'fail'}
                    <span
                      class="grid h-4.5 w-4.5 flex-none place-items-center rounded-full bg-failure/15 text-failure"
                      aria-hidden="true"
                    >
                      <svg
                        class="h-3 w-3"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="3"
                        stroke-linecap="round"
                        stroke-linejoin="round"><path d="M6 6l12 12M18 6L6 18" /></svg
                      >
                    </span>
                  {:else}
                    <span
                      class="grid h-4.5 w-4.5 flex-none place-items-center rounded-full border border-border-strong bg-surface-2 text-fg-faint"
                      aria-hidden="true"
                    >
                      <svg
                        class="h-3 w-3"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        ><circle cx="12" cy="12" r="9" /><path d="M8 12h8" /></svg
                      >
                    </span>
                  {/if}
                  <span class="min-w-0 flex-1">
                    <span class="block text-xs text-fg">{ledgerCopy[key].label}</span>
                    <span class="mt-0.5 block text-[11px] text-fg-faint">{ledgerCopy[key].sub}</span
                    >
                  </span>
                  <span
                    class="flex-none font-mono text-[10.5px] {row.status === 'fail'
                      ? 'text-failure'
                      : 'text-fg-faint'}">{row.cap}</span
                  >
                </div>
              {/if}
            {/each}
          </div>
        </div>

        <!-- fail-closed footer: the only way out is back. No "load anyway". -->
        <footer class="flex items-center gap-2 border-t border-border bg-inset/50 px-5 py-4">
          <span class="hidden items-center gap-1.5 text-[11px] text-fg-faint sm:flex">
            <svg
              class="h-3.5 w-3.5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <rect x="4" y="4" width="16" height="16" rx="2" /><path d="M8 9h8M8 13h5" />
            </svg>
            Checked on your device. The file never left it.
          </span>
          <span class="flex-1"></span>
          <Button variant="ghost" size="sm" onclick={() => (phase = 'choose')}>Try another</Button>
          <Button variant="primary" onclick={close}>Back to safety</Button>
        </footer>
      {:else if phase === 'done'}
        <!-- ── DONE: imported confirmation ── -->
        <div class="flex flex-col items-center px-6 py-10 text-center">
          <span
            class={saveFailed
              ? 'grid h-14 w-14 place-items-center rounded-2xl bg-warning/15 text-warning'
              : 'grid h-14 w-14 place-items-center rounded-2xl bg-success/15 text-success'}
            aria-hidden="true"
          >
            <svg
              class="h-7 w-7"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2.2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M20 6L9 17l-5-5" />
            </svg>
          </span>
          {#if saveFailed}
            <h2 class="mt-4 text-lg font-semibold text-fg">Couldn’t save it on this device</h2>
            <p class="mt-1.5 max-w-sm text-sm text-fg-muted">
              “{savedTitle}” passed every check, but this browser had no room to store it, so it is
              not in My scenarios. Free up space: deleting a large scenario or its media usually
              does it, and import the file again.
            </p>
          {:else}
            <h2 class="mt-4 text-lg font-semibold text-fg">Added to your library</h2>
            <p class="mt-1.5 max-w-sm text-sm text-fg-muted">
              “{savedTitle}” is now in My scenarios on this device. Open it in the builder to edit,
              or play it through.
            </p>
          {/if}
          {#if droppedAssetNotice}
            <p
              class="mt-3 max-w-sm rounded-lg border border-warning/30 bg-warning/[0.06] px-3.5 py-2.5 text-left text-[12px] leading-relaxed text-warning"
            >
              {droppedAssetNotice}
            </p>
          {/if}
          <div class="mt-6 flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
            <Button variant="secondary" class="w-full sm:w-auto" onclick={close}>Done</Button>
            <Button variant="primary" class="w-full sm:w-auto" onclick={() => (phase = 'choose')}
              >Import another</Button
            >
          </div>
        </div>
      {/if}
    </div>
  </div>
{/if}
