<script lang="ts">
  import { onMount } from 'svelte';
  import ScenarioPlayer from '@/components/ScenarioPlayer.svelte';
  import type { Scenario } from '@/types/scenario';
  import { validateScenario } from '@/lib/validateScenario';
  import type { PlayLog } from '@/lib/runtime/playLog';
  import type {
    HostDiagnostic,
    HostLaunchContext,
    LearningCheckpoint,
    LearningCompletion,
    LearningHostAdapter,
    LearningPlayerCheckpoint,
    LearningPlayerCompletion,
    LearningPlayerHost,
  } from '@/lib/learning/contract';
  import type { AssetResolver } from '@/lib/learning/assetResolver';
  import {
    decodeScorm12Resume,
    encodeScorm12Resume,
    SCORM12_RESUME_LIMIT,
    SCORM12_WATCH_KEY_COST,
  } from '@/lib/learning/resume';
  import { decodeWatchCoverage } from '@/lib/video/watchCoverage';
  import { isTerminalStatus } from '@/lib/learning/scorm12/adapter';
  import {
    projectScorm12Completion,
    type ScormScorePolicy,
  } from '@/lib/learning/scorm12/projection';
  import type {
    LearningPackageDescriptorV1,
    PackageAssetManifestV1,
  } from '@/lib/learning/scorm12/types';

  interface Props {
    adapter: LearningHostAdapter;
    descriptor?: LearningPackageDescriptorV1;
    scenario?: Scenario;
    assetManifest?: PackageAssetManifestV1;
    assetResolver?: AssetResolver;
    scorePolicy?: ScormScorePolicy;
  }

  let {
    adapter,
    descriptor,
    scenario,
    assetManifest,
    assetResolver,
    scorePolicy = { kind: 'none' },
  }: Props = $props();

  let state = $state<'loading' | 'ready' | 'blocked'>('loading');
  let message = $state('Starting learning activity…');
  let diagnostics = $state<readonly HostDiagnostic[]>([]);
  let reportingStatus = $state('');
  let launch = $state<HostLaunchContext | null>(null);
  let initialLog = $state<PlayLog | null>(null);
  let lastCheckpoint = $state<LearningCheckpoint | null>(null);
  let initialWatch = $state<string | null>(null);
  let player = $state<{
    suspend(): void;
    watchCheckpointString(budget: number): string | null;
  } | null>(null);
  let completionReported = $state(false);
  let finished = $state(false);
  let initialized = $state(false);
  let restartAvailable = $state(false);
  let lifecycleClosing = false;
  let packageHeader = $state<HTMLElement>();

  const fingerprint = $derived(descriptor?.content.fingerprint ?? null);

  function refreshDiagnostics(extra?: HostDiagnostic): void {
    diagnostics = extra ? [...adapter.diagnostics(), extra] : adapter.diagnostics();
    const latest = diagnostics[diagnostics.length - 1];
    if (latest) reportingStatus = `LMS reporting issue. ${latest.message}`;
  }

  function reportSaved(): void {
    if (reportingStatus) reportingStatus = 'Progress saved to LMS.';
  }

  function block(text: string, code: string): void {
    state = 'blocked';
    message = text;
    refreshDiagnostics({ code, message: text, severity: 'error' });
  }

  function compatibility() {
    if (!scenario || !fingerprint) return null;
    return {
      fingerprint,
      scenarioId: scenario.id,
      scenarioModified: scenario.meta.modified,
      undoModel: scenario.settings?.undoModel ?? 'linear',
    } as const;
  }

  function checkpointFor(update: LearningPlayerCheckpoint): LearningCheckpoint | null {
    const accepted = compatibility();
    if (!accepted) return null;
    // The play log is encoded FIRST and never competes with coverage: the
    // player fits coverage into whatever the log leaves of the 4,096 budget,
    // and a checkpoint that cannot carry coverage still carries the log.
    const logOnly = encodeScorm12Resume(update.log, accepted, scenario);
    const watch =
      update.watch ??
      (logOnly.ok
        ? (player?.watchCheckpointString(
            SCORM12_RESUME_LIMIT - logOnly.serialized.length - SCORM12_WATCH_KEY_COST
          ) ?? null)
        : null);
    const encoded = encodeScorm12Resume(update.log, accepted, scenario, watch);
    if (!encoded.ok) {
      refreshDiagnostics({
        code: encoded.reason === 'too-large' ? 'resume-too-large' : 'resume-encode-failed',
        message:
          encoded.reason === 'too-large'
            ? 'The current exact resume state exceeds 4,096 ASCII characters; the last LMS-verified checkpoint will be retained.'
            : `Exact resume was not updated (${encoded.reason}).`,
        severity: 'warning',
        operation: 'checkpoint',
      });
      return null;
    }
    const location = `s1:${update.nodeId}`;
    if ([...location].some((char) => char.charCodeAt(0) > 0x7f) || location.length > 255) {
      refreshDiagnostics({
        code: 'location-invalid',
        message: 'The current Scene bookmark cannot be reported to this SCORM host.',
        severity: 'warning',
        operation: 'checkpoint',
      });
      return null;
    }
    return { location, resume: encoded.serialized, elapsedMs: update.elapsedMs };
  }

  const learningHost: LearningPlayerHost = {
    onCheckpoint(update) {
      const candidate = checkpointFor(update);
      if (!candidate) {
        if (update.reason !== 'suspend' || !lastCheckpoint) return;
        const retained = { ...lastCheckpoint, elapsedMs: update.elapsedMs };
        const suspended = adapter.suspend(retained);
        if (!suspended.ok) {
          refreshDiagnostics();
          return;
        }
        const finish = adapter.finish('suspend');
        if (!finish.ok) refreshDiagnostics();
        else finished = true;
        return;
      }
      const result =
        update.reason === 'suspend' ? adapter.suspend(candidate) : adapter.checkpoint(candidate);
      if (result.ok) {
        reportSaved();
        lastCheckpoint = candidate;
        if (update.reason === 'suspend') {
          const finish = adapter.finish('suspend');
          if (!finish.ok) refreshDiagnostics();
          else finished = true;
        }
      } else {
        refreshDiagnostics();
      }
    },
    onComplete(update: LearningPlayerCompletion) {
      const projection = projectScorm12Completion(update.result, scorePolicy);
      if (!projection) return;
      const checkpoint = checkpointFor({ ...update, reason: 'route' }) ?? lastCheckpoint;
      if (!checkpoint) {
        refreshDiagnostics({
          code: 'completion-without-checkpoint',
          message: 'Completion remains in memory because no host-safe checkpoint is available.',
          severity: 'error',
          operation: 'complete',
        });
        return;
      }
      const completion: LearningCompletion = {
        ...checkpoint,
        status: projection.status,
        ...(projection.score ? { score: projection.score } : {}),
      };
      const result = adapter.complete(completion);
      if (!result.ok) {
        refreshDiagnostics();
      } else {
        const finish = adapter.finish('complete');
        if (!finish.ok) refreshDiagnostics();
        else {
          completionReported = true;
          finished = true;
        }
      }
      if (projection.diagnostic) {
        refreshDiagnostics({
          code: 'score-omitted',
          message: projection.diagnostic,
          severity: 'warning',
          operation: 'complete',
        });
      }
    },
    onTerminate(reason) {
      if (reason === 'suspend') return;
      const result = adapter.finish(reason);
      if (!result.ok) refreshDiagnostics();
      else finished = true;
    },
  };

  onMount(() => {
    if (!descriptor || descriptor.format !== 'cynario-learning-package/1') {
      block('The learning package descriptor is missing or invalid.', 'descriptor-invalid');
      return;
    }
    if (descriptor.content.kind !== 'scenario') {
      block(
        `Unsupported learning content kind: ${String(descriptor.content.kind)}`,
        'content-unsupported'
      );
      return;
    }
    if (!scenario || !validateScenario(scenario).ok) {
      block('The packaged Scenario is missing or invalid.', 'scenario-invalid');
      return;
    }
    if (!assetManifest || assetManifest.format !== 'cynario-assets/1') {
      block('The package asset manifest is missing or invalid.', 'asset-manifest-invalid');
      return;
    }

    const initialization = adapter.initialize();
    if (!initialization.ok) {
      block(initialization.error.message, initialization.error.code);
      return;
    }
    launch = initialization.value;
    initialized = true;
    const accepted = compatibility();
    if (launch.entry === 'resume' && accepted) {
      const decoded = decodeScorm12Resume(launch.resumeData, scenario, accepted);
      if (!decoded.ok) {
        restartAvailable = scenario.settings?.allowReplay !== false;
        block(
          decoded.reason === 'fingerprint-mismatch'
            ? 'This saved attempt belongs to a different package. Restart is required.'
            : 'The LMS resume state could not be restored. Restart is required.',
          `resume-${decoded.reason}`
        );
        const cleanup = adapter.finish('error');
        if (!cleanup.ok) refreshDiagnostics();
        else finished = true;
        return;
      }
      initialLog = decoded.log;
      // Only now, with the attempt already secured, do we look at the optional
      // coverage string. A malformed one degrades to a diagnostic — it is never
      // allowed to become a `resume-*` block that costs the learner an attempt.
      const coverage = decodeWatchCoverage(
        decoded.envelope.watch,
        (index) => scenario?.nodes[index]?.id ?? null
      );
      if (coverage.ok) {
        initialWatch = decoded.envelope.watch ?? null;
        if (coverage.dropped > 0) {
          refreshDiagnostics({
            code: 'watch-coverage-dropped',
            message:
              'Part of the saved video playback record could not be read; some video may need replaying.',
            severity: 'warning',
            operation: 'checkpoint',
          });
        }
      } else if (coverage.reason === 'malformed') {
        refreshDiagnostics({
          code: 'watch-coverage-invalid',
          message:
            'The saved video playback record could not be read; video in this attempt may need replaying.',
          severity: 'warning',
          operation: 'checkpoint',
        });
      }
    }
    diagnostics = adapter.diagnostics();
    state = 'ready';
  });

  function suspend(): void {
    player?.suspend();
  }

  function restartActivity(): void {
    window.location.reload();
  }

  function bestEffortExit(): void {
    if (!initialized || finished || lifecycleClosing) return;
    lifecycleClosing = true;
    const result = adapter.finish(lastCheckpoint ? 'suspend' : 'exit');
    if (result.ok) finished = true;
  }

  function copyDiagnostics(): void {
    const text = diagnostics
      .map((diagnostic) =>
        [diagnostic.code, diagnostic.operation, diagnostic.lmsErrorCode, diagnostic.message]
          .filter(Boolean)
          .join(' | ')
      )
      .join('\n');
    if (text) void navigator.clipboard?.writeText(text);
  }
</script>

<svelte:window onpagehide={bestEffortExit} />

<div class="min-h-screen bg-canvas text-fg" data-scorm-package-shell>
  <p class="sr-only" role="status" aria-live="polite" aria-atomic="true" data-reporting-live>
    {state === 'ready' ? (finished ? 'Reported to LMS.' : reportingStatus) : ''}
  </p>
  {#if state === 'blocked'}
    <main class="mx-auto flex min-h-screen max-w-2xl items-center px-5 py-12">
      <section
        class="w-full rounded-xl border border-failure/30 bg-surface p-6 shadow-lg"
        role="alert"
      >
        <p class="text-xs font-semibold uppercase tracking-[0.16em] text-failure">
          Package launch blocked
        </p>
        <h1 class="mt-2 text-xl font-bold">Unable to start this activity</h1>
        <p class="mt-3 text-fg-muted">{message}</p>
        {#if restartAvailable}
          <button
            type="button"
            onclick={restartActivity}
            class="mt-5 min-h-11 rounded-lg bg-accent px-4 text-sm font-semibold text-accent-fg"
          >
            Restart activity
          </button>
        {/if}
      </section>
    </main>
  {:else if state === 'ready' && scenario}
    <header
      bind:this={packageHeader}
      class="sticky top-0 z-20 border-b border-border bg-surface/95 backdrop-blur"
    >
      <div class="mx-auto flex max-w-3xl items-center justify-between gap-4 px-4 py-3">
        <div class="min-w-0">
          <!-- No standard/version eyebrow here. A learner is doing an activity,
               not inspecting a packaging format; the manifest, the adapter's
               protocol identifiers and `hostProfile` are unchanged. -->
          <h1 class="truncate text-sm font-semibold">{scenario.meta.title}</h1>
        </div>
        {#if !finished && !completionReported}
          <button
            type="button"
            onclick={suspend}
            class="min-h-11 shrink-0 rounded-lg border border-border-strong px-4 text-sm font-semibold text-fg-muted hover:bg-surface-2"
          >
            Save and exit
          </button>
        {:else}
          <span class="text-xs font-semibold text-success">Reported to LMS</span>
        {/if}
      </div>
    </header>

    {#if diagnostics.length > 0}
      <aside class="border-b border-warning/30 bg-warning/10" data-package-diagnostics>
        <div
          class="mx-auto flex max-w-3xl items-start justify-between gap-4 px-4 py-3 text-sm text-fg-muted"
        >
          <p>
            <strong class="text-fg">LMS reporting issue.</strong>
            {diagnostics[diagnostics.length - 1]?.message}
          </p>
          <button
            type="button"
            onclick={copyDiagnostics}
            class="min-h-11 min-w-11 shrink-0 rounded-md border border-border-strong px-3 text-xs font-semibold text-fg"
          >
            Copy diagnostics
          </button>
        </div>
      </aside>
    {/if}

    <ScenarioPlayer
      bind:this={player}
      liveScenario={scenario}
      {initialLog}
      {initialWatch}
      hostEntry={launch?.entry ?? ''}
      hostAttemptFinalized={isTerminalStatus(launch?.lessonStatus ?? '')}
      embedded
      manageSceneFocus
      sceneFocusHeader={packageHeader}
      packageMode
      presentationPreferencePolicy="authored-only"
      {learningHost}
      {assetResolver}
      showNavigation={false}
      showResultExport={false}
      allowReplay={!finished}
    />
  {:else}
    <div class="flex min-h-screen items-center justify-center text-fg-faint">{message}</div>
  {/if}
</div>
