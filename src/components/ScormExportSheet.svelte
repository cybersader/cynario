<script module lang="ts">
  import type { Scenario } from '@/types/scenario';
  import type { ScormScorePolicy as PackageScorePolicy } from '@/lib/learning/scorm12/export';

  /** The sheet stays content-kind keyed so a future learning content type can reuse the journey. */
  export type ScormExportContent =
    | { kind: 'scenario'; scenario: Scenario }
    | { kind: string; title: string };

  export type ScormScorePolicy = PackageScorePolicy;

  export interface ScormPreflightIssue {
    message: string;
    detail?: string;
    path?: string;
  }

  export interface ScormPreflightReport {
    ok: boolean;
    contentKind: string;
    sceneCount: number;
    modes: Array<{ label: string; count: number }>;
    assetCount: number;
    assetBytes: number;
    packageClosed: boolean;
    unsupportedDependencies: string[];
    errors: ScormPreflightIssue[];
  }

  export interface ScormPackageArtifact {
    blob: Blob;
    filename: string;
    sha256: string;
    compressedBytes: number;
    versions: {
      packageFormat: string;
      adapter: number;
      resumeCodec: number;
      runtime?: string;
    };
  }

  export interface ScormExportApi {
    preflight(input: {
      content: ScormExportContent;
      scorePolicy: ScormScorePolicy;
    }): Promise<ScormPreflightReport>;
    build(input: {
      content: ScormExportContent;
      scorePolicy: ScormScorePolicy;
      preflight: ScormPreflightReport;
    }): Promise<ScormPackageArtifact>;
  }

  export type ScormPackageBuilder = ScormExportApi['build'];
</script>

<script lang="ts">
  import { exportCompleted } from '@/lib/telemetry/milestones';
  import { tick, untrack } from 'svelte';
  import { Button, IconButton } from '@/lib/ui';
  import { preflightScorm12Export } from '@/lib/learning/scorm12/export';
  import { formatBytes } from '@/lib/sourceBundle';
  import { scenarioAssetHashes } from '@/lib/assets/scenarioBundle';
  import { summarizeSceneModes } from '@/lib/sceneModeSummary';

  function productionApi(onBuildPackage?: ScormPackageBuilder): ScormExportApi {
    return {
      async preflight({ content, scorePolicy }) {
        const result = await preflightScorm12Export({ content, scorePolicy });
        if ('summary' in result) {
          const scenarioContent = content.kind === 'scenario' ? content.scenario : null;
          const modes = scenarioContent ? summarizeSceneModes(scenarioContent).modes : [];
          return {
            ok: result.ok,
            contentKind: result.summary.contentKind,
            sceneCount: result.summary.sceneCount,
            modes: modes.map(({ label, count }) => ({ label, count })),
            assetCount: result.summary.assetCount,
            assetBytes: result.summary.assetBytes,
            packageClosed: result.ok,
            unsupportedDependencies: [],
            errors: [],
          };
        }
        if (!result.ok && 'issues' in result) {
          return {
            ok: false,
            contentKind: result.contentKind ?? content.kind,
            sceneCount: result.sceneCount ?? 0,
            modes: result.modes ?? [],
            assetCount: result.assetCount ?? 0,
            assetBytes: result.assetBytes ?? 0,
            packageClosed: result.packageClosed ?? false,
            unsupportedDependencies: result.unsupportedDependencies ?? [],
            errors: result.issues.map(({ message, detail, path }) => ({ message, detail, path })),
          };
        }
        return {
          ok: result.ok,
          contentKind: result.contentKind ?? content.kind,
          sceneCount: result.sceneCount ?? 0,
          modes: result.modes ?? [],
          assetCount: result.assetCount ?? 0,
          assetBytes: result.assetBytes ?? 0,
          packageClosed: result.packageClosed ?? false,
          unsupportedDependencies: result.unsupportedDependencies ?? [],
          errors: result.errors ?? [],
        };
      },
      async build(input) {
        if (!onBuildPackage) {
          throw new Error('SCORM package runtime resources are not available in this build.');
        }
        return onBuildPackage(input);
      },
    };
  }

  let {
    open = false,
    content,
    api,
    onBuildPackage,
    onclose,
  }: {
    open?: boolean;
    content: ScormExportContent;
    api?: ScormExportApi;
    /** Integration-owned build bridge; it supplies compiled runtime/index/font resources. */
    onBuildPackage?: ScormPackageBuilder;
    onclose?: () => void;
  } = $props();

  const exportApi = $derived(api ?? productionApi(onBuildPackage));

  type ScoreChoice = ScormScorePolicy['kind'];

  let scoreChoice = $state<ScoreChoice>('none');
  let pointsMin = $state<string | number>('0');
  let pointsMax = $state<string | number>('100');
  let preflight = $state<ScormPreflightReport | null>(null);
  let preflightBusy = $state(false);
  let buildBusy = $state(false);
  let error = $state('');
  let artifact = $state<ScormPackageArtifact | null>(null);
  let openGeneration = 0;
  let preflightRequest = 0;

  const scenario = $derived(content.kind === 'scenario' ? content.scenario : null);
  const title = $derived(
    scenario?.meta.title?.trim() || ('title' in content ? content.title : '') || 'Untitled scenario'
  );
  const localModes = $derived(scenario ? summarizeSceneModes(scenario) : null);
  const localAssetCount = $derived(scenario ? scenarioAssetHashes(scenario).length : 0);

  const parsedMin = $derived(Number(pointsMin));
  const parsedMax = $derived(Number(pointsMax));
  const localScoreError = $derived.by(() => {
    if (scoreChoice !== 'bounded-points') return '';
    if (!String(pointsMin).trim() || !String(pointsMax).trim()) {
      return 'Enter both the minimum and maximum points.';
    }
    if (!Number.isFinite(parsedMin) || !Number.isFinite(parsedMax)) {
      return 'Point bounds must be finite numbers.';
    }
    if (parsedMin >= parsedMax) return 'Maximum points must be greater than minimum points.';
    return '';
  });

  const scorePolicy = $derived.by((): ScormScorePolicy => {
    if (scoreChoice === 'percentage') return { kind: 'percentage' };
    if (scoreChoice === 'bounded-points') {
      return { kind: 'bounded-points', min: parsedMin, max: parsedMax };
    }
    return { kind: 'none' };
  });

  function reset() {
    scoreChoice = 'none';
    pointsMin = '0';
    pointsMax = '100';
    preflight = null;
    preflightBusy = false;
    buildBusy = false;
    error = '';
    artifact = null;
  }

  let wasOpen = false;
  $effect(() => {
    const isOpen = open;
    if (isOpen && !wasOpen) {
      const generation = ++openGeneration;
      untrack(reset);
      void untrack(() => runPreflight(generation));
    }
    wasOpen = isOpen;
  });

  async function runPreflight(generation = openGeneration): Promise<ScormPreflightReport | null> {
    if (localScoreError) {
      preflight = null;
      return null;
    }
    const request = ++preflightRequest;
    preflightBusy = true;
    error = '';
    artifact = null;
    try {
      const report = await exportApi.preflight({ content, scorePolicy });
      if (generation !== openGeneration || request !== preflightRequest || !open) return null;
      preflight = report;
      return report;
    } catch (reason) {
      if (generation !== openGeneration || request !== preflightRequest || !open) return null;
      preflight = null;
      error = reason instanceof Error ? reason.message : 'Strict package preflight could not run.';
      return null;
    } finally {
      if (generation === openGeneration && request === preflightRequest) preflightBusy = false;
    }
  }

  async function changeScorePolicy(choice: ScoreChoice) {
    scoreChoice = choice;
    await tick();
    await runPreflight();
  }

  async function refreshBoundedPolicy() {
    if (scoreChoice !== 'bounded-points' || localScoreError) {
      preflight = null;
      artifact = null;
      return;
    }
    await runPreflight();
  }

  function download(result: ScormPackageArtifact) {
    const href = URL.createObjectURL(result.blob);
    const anchor = document.createElement('a');
    anchor.href = href;
    anchor.download = result.filename;
    anchor.click();
    URL.revokeObjectURL(href);
  }

  async function buildPackage() {
    if (buildBusy || localScoreError) return;
    buildBusy = true;
    error = '';
    artifact = null;
    try {
      // Re-run the strict preflight at the point of export. A stale green summary
      // must never authorize a partial or degraded package.
      const current = await runPreflight();
      if (!current?.ok) return;
      const result = await exportApi.build({ content, scorePolicy, preflight: current });
      artifact = result;
      download(result);
      exportCompleted('scorm', result.blob.size);
    } catch (reason) {
      error = reason instanceof Error ? reason.message : 'The SCORM package could not be built.';
    } finally {
      buildBusy = false;
    }
  }

  function close() {
    openGeneration++;
    onclose?.();
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && !buildBusy) close();
  }
</script>

<svelte:window onkeydown={open ? onKeydown : undefined} />

{#if open}
  <div
    class="fixed inset-0 z-[80] flex items-end justify-center overflow-y-auto bg-canvas/70 p-0 backdrop-blur-sm fine:items-center fine:p-6"
    role="dialog"
    aria-modal="true"
    aria-label="Export for LMS"
  >
    <button
      type="button"
      class="absolute inset-0 cursor-default"
      aria-label="Close"
      onclick={close}
      disabled={buildBusy}
    ></button>

    <div
      class="relative z-[81] flex max-h-[94vh] w-full flex-col overflow-hidden rounded-t-2xl border border-border-strong bg-surface shadow-2xl fine:max-w-2xl fine:rounded-2xl"
    >
      <header class="flex items-start gap-3 border-b border-border px-5 py-4">
        <span
          class="grid h-10 w-10 flex-none place-items-center rounded-xl bg-accent/12 text-accent-strong"
          aria-hidden="true"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            class="h-5 w-5"
          >
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              d="M4 4h16v16H4zM8 9h8M8 13h5M8 17h3"
            />
          </svg>
        </span>
        <div class="min-w-0 flex-1">
          <h2 class="text-base font-semibold text-fg">Export for LMS</h2>
          <p class="mt-0.5 text-xs text-fg-muted">SCORM 1.2 (single activity)</p>
        </div>
        <IconButton size="sm" aria-label="Close" onclick={close} disabled={buildBusy}>
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            class="h-4 w-4"
          >
            <path d="M6 6l12 12M18 6L6 18"></path>
          </svg>
        </IconButton>
      </header>

      <div class="space-y-5 overflow-y-auto px-5 py-5">
        <section
          aria-labelledby="scorm-preflight-heading"
          class="overflow-hidden rounded-xl border border-border bg-inset"
        >
          <div class="flex items-center justify-between gap-3 border-b border-border px-3.5 py-2.5">
            <h3
              id="scorm-preflight-heading"
              class="text-[11px] font-bold uppercase tracking-wider text-fg-faint"
            >
              Package preflight
            </h3>
            {#if preflightBusy}
              <span class="text-[11px] text-fg-faint">Checking…</span>
            {:else if preflight?.ok}
              <span class="inline-flex items-center gap-1.5 text-[11px] font-semibold text-success">
                <span class="h-1.5 w-1.5 rounded-full bg-success"></span> Ready
              </span>
            {:else if preflight}
              <span class="inline-flex items-center gap-1.5 text-[11px] font-semibold text-failure">
                <span class="h-1.5 w-1.5 rounded-full bg-failure"></span> Blocked
              </span>
            {/if}
          </div>
          <dl class="grid grid-cols-[minmax(7rem,auto)_1fr] gap-x-4 gap-y-2 px-3.5 py-3 text-xs">
            <dt class="text-fg-faint">Scenario</dt>
            <dd class="min-w-0 truncate text-right font-medium text-fg" {title}>{title}</dd>
            <dt class="text-fg-faint">Scenes &amp; modes</dt>
            <dd class="text-right text-fg-muted">
              {#if preflight}
                {preflight.sceneCount} total: {preflight.modes
                  .map((mode) => `${mode.label} ${mode.count}`)
                  .join(', ') || 'None'}
              {:else if localModes}
                {localModes.totalScenes} total: {localModes.text}
              {:else}
                Unsupported content kind
              {/if}
            </dd>
            <dt class="text-fg-faint">Local assets</dt>
            <dd class="text-right text-fg-muted">
              {preflight
                ? `${preflight.assetCount} (${formatBytes(preflight.assetBytes)})`
                : `${localAssetCount} referenced`}
            </dd>
            <dt class="text-fg-faint">Package closure</dt>
            <dd
              class="text-right font-medium {preflight?.packageClosed
                ? 'text-success'
                : preflight
                  ? 'text-failure'
                  : 'text-fg-faint'}"
            >
              {preflight?.packageClosed
                ? 'Self-contained'
                : preflight
                  ? 'Not self-contained'
                  : 'Checking…'}
            </dd>
          </dl>

          {#if preflight?.unsupportedDependencies.length}
            <div class="border-t border-border px-3.5 py-3">
              <p class="text-xs font-semibold text-failure">Unsupported dependencies</p>
              <ul class="mt-1.5 list-disc space-y-1 pl-4 text-xs leading-relaxed text-fg-muted">
                {#each preflight.unsupportedDependencies as dependency}
                  <li>{dependency}</li>
                {/each}
              </ul>
            </div>
          {/if}

          {#if preflight && !preflight.ok && preflight.errors.length}
            <div class="border-t border-failure/25 bg-failure/[0.05] px-3.5 py-3" role="alert">
              <p class="text-xs font-semibold text-failure">Fix these before exporting</p>
              <ul class="mt-1.5 space-y-2 text-xs leading-relaxed text-fg-muted">
                {#each preflight.errors as issue}
                  <li>
                    <span class="font-medium text-fg">{issue.message}</span>
                    {#if issue.path}<span class="ml-1 font-mono text-[11px] text-fg-faint"
                        >{issue.path}</span
                      >{/if}
                    {#if issue.detail}<span class="block text-fg-muted">{issue.detail}</span>{/if}
                  </li>
                {/each}
              </ul>
            </div>
          {/if}
        </section>

        <section aria-labelledby="scorm-score-heading" class="space-y-3">
          <div>
            <h3 id="scorm-score-heading" class="text-sm font-semibold text-fg">LMS score</h3>
            <p class="mt-0.5 text-xs leading-relaxed text-fg-muted">
              Choose what this package is allowed to report. A score never decides pass or fail.
            </p>
          </div>
          <div class="grid gap-2 sm:grid-cols-3">
            {#each [{ value: 'none' as const, label: 'No LMS score', detail: 'Default' }, { value: 'percentage' as const, label: 'Percentage (0 to 100)', detail: 'Use final score unchanged' }, { value: 'bounded-points' as const, label: 'Bounded points', detail: 'Normalize declared range' }] as option}
              <label
                class="flex cursor-pointer gap-2.5 rounded-xl border px-3 py-2.5 transition-colors {scoreChoice ===
                option.value
                  ? 'border-accent bg-accent/[0.06]'
                  : 'border-border bg-surface hover:border-border-strong'}"
              >
                <input
                  type="radio"
                  name="scorm-score-policy"
                  value={option.value}
                  checked={scoreChoice === option.value}
                  onchange={() => changeScorePolicy(option.value)}
                  class="mt-0.5 accent-cynario-600"
                />
                <span class="min-w-0">
                  <span class="block text-xs font-medium text-fg">{option.label}</span>
                  <span class="mt-0.5 block text-[11px] leading-snug text-fg-faint"
                    >{option.detail}</span
                  >
                </span>
              </label>
            {/each}
          </div>
          {#if scoreChoice === 'bounded-points'}
            <div class="grid grid-cols-2 gap-3 rounded-xl border border-border bg-inset p-3">
              <label class="space-y-1 text-xs text-fg-muted">
                <span>Minimum points</span>
                <input
                  type="number"
                  bind:value={pointsMin}
                  onblur={refreshBoundedPolicy}
                  aria-invalid={!!localScoreError}
                  class="w-full rounded-lg border border-border-strong bg-surface px-3 py-2 text-sm text-fg focus:outline-none focus:ring-2 focus:ring-accent"
                />
              </label>
              <label class="space-y-1 text-xs text-fg-muted">
                <span>Maximum points</span>
                <input
                  type="number"
                  bind:value={pointsMax}
                  onblur={refreshBoundedPolicy}
                  aria-invalid={!!localScoreError}
                  class="w-full rounded-lg border border-border-strong bg-surface px-3 py-2 text-sm text-fg focus:outline-none focus:ring-2 focus:ring-accent"
                />
              </label>
              {#if localScoreError}
                <p class="col-span-2 text-xs text-failure" role="alert">{localScoreError}</p>
              {/if}
            </div>
          {/if}
        </section>

        <details class="group rounded-xl border border-border bg-surface px-3.5 py-3">
          <summary class="cursor-pointer list-none text-sm font-medium text-fg">
            <span class="flex items-center justify-between gap-3">
              How completion is reported
              <svg
                class="h-4 w-4 text-fg-faint transition-transform group-open:rotate-180"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                ><path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2"
                  d="M19 9l-7 7-7-7"
                /></svg
              >
            </span>
          </summary>
          <div class="mt-2 space-y-2 text-xs leading-relaxed text-fg-muted">
            <p>
              Cynario remains one LMS activity. Its internal branches, choices, cycles, variables,
              and outcomes stay inside the Scenario.
            </p>
            <p>
              A playthrough completes only at a Scene with no Outputs and no outgoing edges. A
              resolved success or failure outcome reports passed or failed; other terminal endings
              report completed.
            </p>
          </div>
        </details>

        <details class="group rounded-xl border border-border bg-surface px-3.5 py-3">
          <summary class="cursor-pointer list-none text-sm font-medium text-fg">
            <span class="flex items-center justify-between gap-3">
              Resume limitation
              <svg
                class="h-4 w-4 text-fg-faint transition-transform group-open:rotate-180"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                ><path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2"
                  d="M19 9l-7 7-7-7"
                /></svg
              >
            </span>
          </summary>
          <div class="mt-2 space-y-2 text-xs leading-relaxed text-fg-muted">
            <p>
              Exact portable resume is available only while the complete validated checkpoint fits
              within 4,096 ASCII characters.
            </p>
            <p>
              If a later checkpoint is too large, the last LMS-verified checkpoint is retained. A
              relaunch may need to restart. Same-browser recovery, when available, is separate and
              is not portable SCORM resume.
            </p>
          </div>
        </details>

        <section
          class="rounded-xl border border-warning/30 bg-warning/[0.05] px-3.5 py-3"
          aria-labelledby="scorm-privacy-heading"
        >
          <h3 id="scorm-privacy-heading" class="text-sm font-semibold text-fg">
            Plaintext and LMS disclosure
          </h3>
          <ul class="mt-2 list-disc space-y-1 pl-4 text-xs leading-relaxed text-fg-muted">
            <li>The ZIP gives the LMS plaintext Scenario prose and packaged media.</li>
            <li>
              The package reports activity-level status, session time, compact location, and only
              the score policy selected above.
            </li>
            <li>
              Exact suspend state may include captured input and record-once values because complete
              replay requires the full checkpoint.
            </li>
          </ul>
        </section>

        {#if error}
          <p
            class="rounded-lg border border-failure/30 bg-failure/[0.06] px-3.5 py-2.5 text-xs leading-relaxed text-failure"
            role="alert"
          >
            {error}
          </p>
        {/if}

        {#if artifact}
          <section
            class="rounded-xl border border-success/30 bg-success/[0.05] px-3.5 py-3"
            aria-labelledby="scorm-success-heading"
            role="status"
          >
            <h3 id="scorm-success-heading" class="text-sm font-semibold text-success">
              Package downloaded
            </h3>
            <dl class="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-xs">
              <dt class="text-fg-faint">Filename</dt>
              <dd class="min-w-0 break-all text-right font-mono text-fg">{artifact.filename}</dd>
              <dt class="text-fg-faint">SHA-256</dt>
              <dd class="min-w-0 break-all text-right font-mono text-[11px] text-fg-muted">
                {artifact.sha256}
              </dd>
              <dt class="text-fg-faint">Compressed</dt>
              <dd class="text-right text-fg-muted">{formatBytes(artifact.compressedBytes)}</dd>
              <dt class="text-fg-faint">Versions</dt>
              <dd class="text-right text-fg-muted">
                {artifact.versions.packageFormat}, adapter {artifact.versions.adapter}, codec {artifact
                  .versions.resumeCodec}{artifact.versions.runtime
                  ? `, runtime ${artifact.versions.runtime}`
                  : ''}
              </dd>
            </dl>
          </section>
        {/if}
      </div>

      <footer class="flex items-center gap-2 border-t border-border bg-inset/50 px-5 py-4">
        <span class="min-w-0 flex-1 text-[11px] leading-relaxed text-fg-faint">
          Builds locally. Upload and LMS credentials are not part of this export.
        </span>
        <Button variant="secondary" onclick={close} disabled={buildBusy}>Cancel</Button>
        <Button
          variant="primary"
          onclick={buildPackage}
          disabled={preflightBusy || buildBusy || !!localScoreError || !preflight?.ok}
        >
          {buildBusy ? 'Building package…' : 'Download SCORM package'}
        </Button>
      </footer>
    </div>
  </div>
{/if}
