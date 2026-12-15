<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { scenarios, loadScenarios, remove } from '@/stores/scenarioStore';
  import { downloadScenario, exportScenario } from '@/lib/storage';
  import { duplicateScenarioAction } from '@/lib/scenarioHome/actions';
  import {
    ASSET_BUNDLE_WARN_BYTES,
    estimateBundleBytes,
    scenarioNeedsBundle,
  } from '@/lib/assets/scenarioBundle';
  import { BUNDLE_VOCAB, formatBytes } from '@/lib/sourceBundle';
  import { getScenarioProvenance, readScenarioProvenance } from '@/lib/scenarioProvenance';
  import {
    ensurePlaygroundScenario,
    keepPlaygroundCopyThroughLatest,
    replacePlaygroundWithLatest,
    type PlaygroundOpenResult,
  } from '@/lib/playgroundScenario';
  import { navigateToBuilderScenario } from '@/lib/builderNavigation';
  import { createPlayerUrl } from '@/lib/playerLaunch';
  import { Button, IconButton, Input, Badge, ConfirmDialog } from '@/lib/ui';
  import Listbox, { type ListboxOption } from '@/lib/ui/Listbox.svelte';
  import { confirmAction } from '@/stores/confirmStore';
  import ImportModal from './ImportModal.svelte';
  import PublishWizard from './marketplace/PublishWizard.svelte';
  import SubmissionTrigger from './marketplace/SubmissionTrigger.svelte';
  import { inspectProtectedTransferPolicy } from '@/lib/protectedTransferPolicy';
  import MarketplaceBoothIcon from './marketplace/MarketplaceBoothIcon.svelte';
  import ExportBundleSheet from './ExportBundleSheet.svelte';
  import ScenarioCover from './scenario-cover/ScenarioCover.svelte';
  import type { Scenario } from '@/types/scenario';

  // Both public variants expose the same one-click Playground entry. Internal
  // fixture taxonomy belongs in tests, not in first-run product navigation.
  let { variant = 'full' }: { variant?: 'full' | 'landing' } = $props();

  type SortKey = 'modified' | 'title' | 'nodes';

  const SORT_OPTIONS: ListboxOption[] = [
    { value: 'modified', label: 'Last modified' },
    { value: 'title', label: 'Title (A to Z)' },
    { value: 'nodes', label: 'Most nodes' },
  ];

  let search = $state('');
  let sortBy = $state<SortKey>('modified');
  let importOpen = $state(false);
  let publishOpen = $state(false);
  let publishScenario = $state<Scenario | null>(null);
  let submissionScenario = $state.raw<Scenario | null>(null);
  let playgroundError = $state('');
  let playgroundOffer = $state<Extract<PlaygroundOpenResult, { kind: 'refresh-offer' }> | null>(
    null
  );
  let playgroundBusy = $state(false);
  let playgroundOpener = $state<HTMLElement | null>(null);

  let selectedIds = $state<Set<string>>(new Set());
  let exportOpen = $state(false);
  let bulkBusy = $state(false);

  let library: HTMLDivElement;
  let lastToggle: HTMLInputElement | undefined;

  async function clearAndFocus() {
    clearSelection();
    await tick();
    const target = lastToggle?.isConnected
      ? lastToggle
      : library.querySelector<HTMLElement>('[data-select-toggle], [data-empty-primary-action]');
    target?.focus({ preventScroll: true });
  }
  function toggleSelect(id: string, input: HTMLInputElement) {
    lastToggle = input;
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    selectedIds = next;
  }
  /** Select everything currently listed (search/sort filtered), like Protect's Select all. */
  function selectAllVisible() {
    selectedIds = new Set(visible.map((s) => s.id));
  }
  function clearSelection() {
    selectedIds = new Set();
  }
  const selectedScenarios = $derived($scenarios.filter((s) => selectedIds.has(s.id)));

  async function returnPlaygroundFocus(target: HTMLElement | null = playgroundOpener) {
    // A disabled button cannot receive focus. Clear the busy state first, then
    // wait for Svelte to remove `disabled` before restoring the initiating action.
    playgroundBusy = false;
    await tick();
    target?.focus();
  }

  async function handleOpenPlayground(event: MouseEvent) {
    if (playgroundBusy) return;
    const button = event.currentTarget as HTMLElement;
    playgroundOpener = button.closest('details')?.querySelector('summary') ?? button;
    playgroundError = '';
    playgroundOffer = null;
    playgroundBusy = true;
    try {
      const result = await ensurePlaygroundScenario();
      if (!result.ok) {
        playgroundError = result.message;
        await returnPlaygroundFocus();
        return;
      }
      if (result.kind === 'refresh-offer') {
        playgroundOffer = result;
        await tick();
        document.querySelector<HTMLElement>('[data-playground-refresh-primary]')?.focus();
        return;
      }
      navigateToBuilderScenario(result.scenarioId);
    } catch {
      playgroundError = 'This browser could not prepare the playground. Nothing was opened.';
      await returnPlaygroundFocus();
    } finally {
      playgroundBusy = false;
    }
  }

  async function openCurrentPlayground(event: MouseEvent) {
    if (!playgroundOffer || playgroundBusy) return;
    const initiator = event.currentTarget as HTMLElement;
    playgroundBusy = true;
    playgroundError = '';
    try {
      if (!keepPlaygroundCopyThroughLatest()) {
        playgroundError =
          'This browser could not remember your choice. The current Playground is unchanged.';
        await returnPlaygroundFocus(initiator);
        return;
      }
      navigateToBuilderScenario(playgroundOffer.scenarioId);
    } finally {
      playgroundBusy = false;
    }
  }

  async function updatePlayground(initiator: MouseEvent | HTMLElement) {
    if (!playgroundOffer || playgroundBusy) return;
    const focusTarget =
      initiator instanceof HTMLElement ? initiator : (initiator.currentTarget as HTMLElement);
    playgroundBusy = true;
    playgroundError = '';
    try {
      const result = await replacePlaygroundWithLatest();
      if (!result.ok) {
        playgroundError = result.message;
        await returnPlaygroundFocus(focusTarget);
        return;
      }
      navigateToBuilderScenario(result.scenarioId);
    } catch {
      playgroundError =
        'This browser could not update the playground. The current copy is unchanged.';
      await returnPlaygroundFocus(focusTarget);
    } finally {
      playgroundBusy = false;
    }
  }

  async function confirmReplacePlayground(event: MouseEvent) {
    if (!playgroundOffer || playgroundBusy) return;
    const initiator = event.currentTarget as HTMLElement;
    const confirmed = await confirmAction({
      title: 'Replace the current Playground?',
      message:
        'The current Playground Scenario body will be replaced at the same library entry. No second Playground will be added. Existing runs remain stored but may be marked stale. Export the current copy first if it needs to be retained as a file.',
      confirmLabel: 'Replace with latest',
      danger: true,
    });
    if (!confirmed) {
      await returnPlaygroundFocus(initiator);
      return;
    }
    await updatePlayground(initiator);
  }

  onMount(() => {
    loadScenarios();
  });

  function formatDate(dateString: string): string {
    return new Date(dateString).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  }

  /** Rough read-time estimate — mirrors the import gate's heuristic. */
  function estMinutes(s: Scenario): number {
    return Math.max(1, Math.round((s.nodes.length * 25 + s.edges.length * 5) / 60));
  }

  /** Terminal nodes read as outcomes/endings. */
  function outcomeCount(s: Scenario): number {
    return s.nodes.filter(
      (n) => (n.data.outputs?.length ?? 0) === 0 && (n.data.choices?.length ?? 0) === 0
    ).length;
  }

  /** Derive a difficulty label from logic complexity (meta has no difficulty field). */
  function difficulty(s: Scenario): { label: string; tone: 'success' | 'warning' | 'failure' } {
    const vars = (s.variables?.length ?? 0) + (s.computed?.length ?? 0);
    const gated = s.edges.filter((e) => e.data?.logic?.visibility).length;
    const score = s.nodes.length + vars * 3 + gated * 2;
    if (vars > 0 || gated > 0 || score > 24) return { label: 'Advanced', tone: 'failure' };
    if (score > 10) return { label: 'Intermediate', tone: 'warning' };
    return { label: 'Beginner', tone: 'success' };
  }

  // Filtered + sorted view of the library.
  const visible = $derived.by(() => {
    const q = search.trim().toLowerCase();
    let list = $scenarios.filter((s) => {
      if (!q) return true;
      const inTitle = s.meta.title.toLowerCase().includes(q);
      const inTags = (s.meta.tags ?? []).some((t) => t.toLowerCase().includes(q));
      return inTitle || inTags;
    });
    list = [...list].sort((a, b) => {
      if (sortBy === 'title') return a.meta.title.localeCompare(b.meta.title);
      if (sortBy === 'nodes') return b.nodes.length - a.nodes.length;
      return new Date(b.meta.modified).getTime() - new Date(a.meta.modified).getTime();
    });
    return list;
  });

  // Bulk actions only apply to cards still visible in the library.
  $effect(() => {
    const live = new Set(visible.map((s) => s.id));
    if ([...selectedIds].some((id) => !live.has(id))) {
      selectedIds = new Set([...selectedIds].filter((id) => live.has(id)));
    }
  });

  // Downloads a `.cynario` file — or a `.cynario.zip` bundle when the scenario
  // references uploaded media (video-upload v3; downloadScenario decides,
  // zero change for asset-less scenarios). Warns first on a large bundle,
  // mirroring ExportBundleSheet's "large" tone/threshold.
  let singleExportBusy = $state(false);
  let exportMessage = $state('');
  async function handleExport(scenario: Scenario) {
    if (singleExportBusy || bulkBusy) return;
    singleExportBusy = true;
    exportMessage = '';
    try {
      const protectedSource = !!getScenarioProvenance(scenario.id);
      if (protectedSource) {
        const disclosed = await confirmAction({
          title: 'Export this protected-source scenario?',
          message:
            'This creates a plaintext copy outside Cynario. Anyone who receives it can read, edit, and redistribute it. The original protected link does not provide DRM or revoke this copy.',
          confirmLabel: 'Export plaintext copy',
        });
        if (!disclosed) {
          exportMessage = 'Export cancelled.';
          return;
        }
      }
      const outcome = await downloadScenario(scenario, {
        allowProtectedDisclosure: protectedSource,
      });
      exportMessage = outcome === 'cancelled' ? 'Export cancelled.' : 'Scenario downloaded.';
    } catch {
      exportMessage = 'The Scenario could not be exported. It remains stored in this browser.';
    } finally {
      singleExportBusy = false;
    }
  }

  function openSubmission(scenario: Scenario) {
    if (!inspectProtectedTransferPolicy(scenario.id).ok) {
      exportMessage =
        'Submission is unavailable because protected-source handling could not be checked.';
      return;
    }
    exportMessage = '';
    submissionScenario = scenario;
  }

  async function handlePublish(scenario: Scenario) {
    if (getScenarioProvenance(scenario.id)) {
      const disclosed = await confirmAction({
        title: 'Publish this protected-source scenario?',
        message:
          'Publishing creates a new distributable plaintext-derived copy. Only continue if you are allowed to republish the original protected content.',
        confirmLabel: 'Continue to publish',
      });
      if (!disclosed) return;
    }
    publishScenario = scenario;
    publishOpen = true;
  }

  async function openExportBundle() {
    const protectedCount = selectedScenarios.filter((scenario) =>
      getScenarioProvenance(scenario.id)
    ).length;
    if (protectedCount > 0) {
      const disclosed = await confirmAction({
        title: 'Include protected-source scenarios?',
        message: `This source file will contain plaintext copies of ${protectedCount} protected-source ${protectedCount === 1 ? 'scenario' : 'scenarios'}. Anyone receiving it can read and redistribute them.`,
        confirmLabel: 'Include plaintext copies',
      });
      if (!disclosed) return;
    }
    exportOpen = true;
  }

  async function handleDuplicate(scenario: Scenario) {
    const ok = await confirmAction({
      title: `Duplicate “${scenario.meta.title}”?`,
      message: 'This makes a full copy of every node, path, and setting in this scenario.',
      confirmLabel: 'Duplicate',
    });
    if (!ok) return;
    const result = duplicateScenarioAction(scenario);
    if (result.ok) window.location.href = result.destination;
    else playgroundError = 'The scenario could not be duplicated. The original is unchanged.';
  }

  async function handleDelete(scenario: Scenario) {
    const ok = await confirmAction({
      title: `Delete “${scenario.meta.title}”?`,
      message:
        'This removes it from this device. You can’t undo this. Export it first to keep a copy.',
      confirmLabel: 'Delete',
      danger: true,
    });
    if (ok && !remove(scenario.id)) {
      playgroundError = 'The scenario could not be deleted. It remains stored in this browser.';
    }
  }

  /** Sequential preparation keeps only one Scenario's media in memory. */
  async function handleBulkExport() {
    const targets = [...selectedScenarios];
    if (targets.length === 0 || bulkBusy || singleExportBusy) return;
    bulkBusy = true;
    exportMessage = '';
    let downloaded = 0;
    try {
      const protectedTargets = targets.filter((s) => !!getScenarioProvenance(s.id));
      if (protectedTargets.length > 0) {
        const disclosed = await confirmAction({
          title: `Export ${protectedTargets.length} protected-source ${protectedTargets.length === 1 ? 'scenario' : 'scenarios'}?`,
          message:
            'This creates plaintext copies outside Cynario. Anyone who receives them can read, edit, and redistribute them. The original protected links do not provide DRM or revoke these copies.',
          confirmLabel: 'Export plaintext copies',
        });
        if (!disclosed) {
          exportMessage = 'Export cancelled. 0 scenarios downloaded; selection retained.';
          return;
        }
      }
      // Preserve the aggregate size heads-up using metadata only, never buffering a batch.
      let estimatedBytes = 0;
      for (const s of targets) {
        if (scenarioNeedsBundle(s))
          estimatedBytes += await estimateBundleBytes(s, exportScenario(s));
      }
      let largeSizeAcknowledged = false;
      if (estimatedBytes > ASSET_BUNDLE_WARN_BYTES) {
        largeSizeAcknowledged = await confirmAction({
          title: 'This export includes media',
          message: `These files are large (${formatBytes(estimatedBytes)}) because they pack your uploaded video/images alongside the scenarios. They may take a moment to save.`,
          confirmLabel: 'Export anyway',
        });
        if (!largeSizeAcknowledged) {
          exportMessage = 'Export cancelled. 0 scenarios downloaded; selection retained.';
          return;
        }
      }
      for (const s of targets) {
        const outcome = await downloadScenario(s, {
          allowProtectedDisclosure: !!getScenarioProvenance(s.id),
          largeSizeAcknowledged,
        });
        if (outcome === 'cancelled') {
          exportMessage = `Export cancelled. ${downloaded} of ${targets.length} scenarios downloaded; selection retained.`;
          return;
        }
        downloaded++;
      }
      exportMessage = `${downloaded} scenarios downloaded.`;
      await clearAndFocus();
    } catch {
      exportMessage = `Export stopped after an error. ${downloaded} of ${targets.length} scenarios downloaded; selection retained.`;
    } finally {
      bulkBusy = false;
    }
  }

  /** Bulk delete — one confirmation for the whole selection, via confirmAction. */
  async function handleBulkDelete() {
    const targets = selectedScenarios;
    if (targets.length === 0 || bulkBusy) return;
    const single = targets.length === 1 ? targets[0] : null;
    const ok = await confirmAction({
      title: single ? `Delete “${single.meta.title}”?` : `Delete ${targets.length} scenarios?`,
      message: single
        ? 'This removes it from this device. You can’t undo this. Export it first to keep a copy.'
        : 'This removes them from this device. You can’t undo this. Export them first to keep copies.',
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    bulkBusy = true;
    try {
      for (const s of targets) remove(s.id);
    } finally {
      bulkBusy = false;
    }
    await clearAndFocus();
  }

  function actionDisclosure(node: HTMLDetailsElement) {
    const summary = node.querySelector('summary');
    function dismiss(event: Event) {
      if (event.target instanceof Node && !node.contains(event.target)) node.open = false;
    }
    function escape(event: KeyboardEvent) {
      if (node.open && event.key === 'Escape') {
        event.preventDefault();
        node.open = false;
        summary?.focus();
      }
    }
    function activate(event: MouseEvent) {
      if (event.target instanceof Element && event.target.closest('button, a')) {
        node.open = false;
        summary?.focus();
      }
    }
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    node.addEventListener('keydown', escape);
    node.addEventListener('click', activate);
    return {
      destroy() {
        document.removeEventListener('pointerdown', dismiss);
        document.removeEventListener('focusin', dismiss);
        node.removeEventListener('keydown', escape);
        node.removeEventListener('click', activate);
      },
    };
  }

  function onImported() {
    loadScenarios();
  }
</script>

{#snippet actionIcon(d: string)}
  <svg
    width="17"
    height="17"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.75"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"><path {d} /></svg
  >
{/snippet}

<div
  bind:this={library}
  class:home-library={variant === 'landing'}
  data-app-refresh-idle={!importOpen &&
  !exportOpen &&
  !publishOpen &&
  !submissionScenario &&
  !bulkBusy &&
  !singleExportBusy &&
  !playgroundBusy &&
  !playgroundOffer
    ? 'true'
    : 'false'}
>
  {#if exportMessage}<p role="status" class="mb-3 text-sm text-fg-muted">{exportMessage}</p>{/if}
  <!-- ── primary actions: populated libraries use the compact toolbar; the
       empty library gives these choices enough room in its onboarding panel. ── -->
  {#if $scenarios.length > 0}
    <div class="library-bar mb-5" data-primary-actions>
      <div class="library-actions flex flex-wrap items-center gap-x-1">
        <a
          href="/builder?new=1"
          class="inline-flex min-h-11 cursor-pointer list-none items-center justify-center gap-2 rounded-lg bg-cynario-600 px-4 text-sm font-semibold text-white hover:bg-cynario-500"
          >{@render actionIcon('M12 5v14M5 12h14')} New scenario</a
        >
        <button
          type="button"
          class="inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-2 text-sm font-medium text-fg-muted hover:bg-surface-2 hover:text-fg"
          onclick={() => (importOpen = true)}
          >{@render actionIcon('M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4')} Import</button
        >
        <a
          href="/create/with-ai"
          class="inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-2 text-sm font-medium text-fg-muted hover:bg-surface-2 hover:text-fg"
          >{@render actionIcon('m12 3 2.3 6.7L21 12l-6.7 2.3L12 21l-2.3-6.7L3 12l6.7-2.3z')} Create with
          AI</a
        >
        <details use:actionDisclosure class="ml-auto relative">
          <summary
            class="inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-2 text-sm font-medium text-fg-muted hover:bg-surface-2 hover:text-fg cursor-pointer list-none"
            >Library tools {@render actionIcon('m7 10 5 5 5-5')}</summary
          >
          <div
            class="absolute right-0 top-full z-20 mt-1 w-52 rounded-lg border border-border bg-surface p-1 shadow-lg"
          >
            {#if variant === 'full'}<a
                href="/results"
                class="flex min-h-11 w-full items-center gap-3 rounded-md px-3 text-left text-sm text-fg hover:bg-inset"
                >{@render actionIcon('M4 19h16M6 15v-4m5 4V7m5 8v-6')} Review result files</a
              >{/if}
            <a
              href="/protect"
              class="flex min-h-11 w-full items-center gap-3 rounded-md px-3 text-left text-sm text-fg hover:bg-inset"
              >{@render actionIcon('M7 10V8a5 5 0 0 1 10 0v2M5 10h14v11H5z')} Protect &amp; share</a
            >
            <button
              type="button"
              class="flex min-h-11 w-full items-center gap-3 rounded-md px-3 text-left text-sm text-fg hover:bg-inset"
              onclick={handleOpenPlayground}
              disabled={playgroundBusy}
              data-open-playground="toolbar"
              title="Open an editable playground that demonstrates Cynario's Modes, logic, inputs, and rich content"
              >{@render actionIcon('m7 4 13 8-13 8z')} Open playground</button
            >
          </div>
        </details>
      </div>
      <div class="library-controls mt-3 grid items-center gap-2 border-t border-border pt-3">
        <div class="library-search relative min-w-0">
          <svg
            class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-faint"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            viewBox="0 0 24 24"
          >
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              d="M21 21l-4.35-4.35M11 18a7 7 0 100-14 7 7 0 000 14z"
            />
          </svg>
          <Input
            value={search}
            oninput={(e) => (search = (e.currentTarget as HTMLInputElement).value)}
            placeholder="Search by title or tag…"
            aria-label="Search scenarios"
            class="min-h-11 pl-9"
          />
        </div>
        <Listbox
          value={sortBy}
          options={SORT_OPTIONS}
          onchange={(v) => (sortBy = v as SortKey)}
          leadLabel="Sort:"
          hideLeadOnPhone
          ariaLabel="Sort scenarios"
          align="right"
          class="library-sort min-w-0 [&>button]:min-h-11"
        />
      </div>
    </div>
  {/if}

  {#if playgroundError}
    <p
      role="alert"
      class="mb-5 rounded-lg border border-failure/30 bg-failure/[0.06] px-3 py-2 text-sm text-failure"
    >
      {playgroundError}
    </p>
  {/if}

  {#if playgroundOffer}
    <section
      role="status"
      aria-live="polite"
      aria-atomic="true"
      data-playground-refresh-offer={playgroundOffer.copyState}
      class="mb-5 rounded-xl border border-accent/35 bg-accent/[0.06] p-4"
    >
      <h3 class="text-base font-semibold text-fg">A newer Playground is available</h3>
      <p class="mt-1 text-sm leading-relaxed text-fg-muted">
        {#if playgroundOffer.copyState === 'untouched'}
          Your installed Playground still matches its original fixture. Update the same library
          entry or open the current copy.
        {:else}
          This copy may contain your edits, so it will stay unchanged unless you explicitly replace
          it.
        {/if}
      </p>
      <div class="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {#if playgroundOffer.copyState === 'untouched'}
          <Button
            variant="primary"
            class="min-h-11 w-full sm:w-auto"
            onclick={updatePlayground}
            disabled={playgroundBusy}
            data-playground-refresh-primary
          >
            Update and open
          </Button>
          <Button
            variant="secondary"
            class="min-h-11 w-full sm:w-auto"
            onclick={openCurrentPlayground}
            disabled={playgroundBusy}
          >
            Open current copy
          </Button>
        {:else}
          <Button
            variant="primary"
            class="min-h-11 w-full sm:w-auto"
            onclick={openCurrentPlayground}
            disabled={playgroundBusy}
            data-playground-refresh-primary
          >
            Open my copy
          </Button>
          <Button
            variant="danger"
            class="min-h-11 w-full sm:w-auto"
            onclick={confirmReplacePlayground}
            disabled={playgroundBusy}
          >
            Replace with latest
          </Button>
        {/if}
      </div>
    </section>
  {/if}

  <!-- ── grid / empty states ── -->
  {#if $scenarios.length === 0}
    {@const slotClass =
      'group relative flex w-full overflow-hidden rounded-xl border text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent border-border-strong/55 hover:border-accent focus-visible:border-accent flex-col bg-surface'}
    {@const linkClass =
      'inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-border-strong/60 bg-transparent px-2.5 text-[13px] font-medium text-fg-muted hover:border-border-strong hover:bg-surface-2 hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent'}
    {#snippet icon(path: string, size: string)}<svg
        class={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-linecap="round"
        stroke-linejoin="round"
        stroke-width="1.65"
        aria-hidden="true"><path d={path} /></svg
      >{/snippet}
    <!-- Above the phone breakpoint, reserve the body and controls height of a newly saved scenario. -->
    {#snippet slot(label: string, description: string, kind: 'create' | 'import' | 'ai')}
      <span
        class="grid h-16 w-full place-items-center bg-accent/[0.035] transition-colors group-hover:bg-accent/[0.08] group-focus-visible:bg-accent/[0.08] sm:aspect-[16/7] sm:h-auto"
        ><svg
          class="h-14 w-32 text-accent-strong/70 sm:h-24 sm:w-52"
          viewBox="0 0 160 80"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linejoin="round"
          stroke-linecap="round"
          aria-hidden="true"
        >
          {#if kind === 'create'}
            <path opacity=".7" d="M47 40h20c12 0 9-18 22-18h14m-36 18c12 0 9 18 22 18h14" />
            <circle cx="37" cy="40" r="9" /><path d="M33 40h8m-4-4v8" />
            <rect x="104" y="14" width="26" height="16" rx="4" /><rect
              x="104"
              y="50"
              width="26"
              height="16"
              rx="4"
            /><path opacity=".55" d="M111 22h12m-12 36h8" />
          {:else if kind === 'import'}
            <path d="M65 33V12h34l14 14v41H65V51m34-39v15h14" />
            <path d="M39 42h48m-10-9 10 9-10 9" /><path opacity=".5" d="M76 58h22m-70-16h4" />
          {:else}
            <path d="M102 35v15a7 7 0 0 1-7 7H66L49 68l3-11h-5a7 7 0 0 1-7-7V26a7 7 0 0 1 7-7h41" />
            <path opacity=".55" d="M54 33h29m-29 10h18" /><path
              d="m105 9 3.4 9.6L118 22l-9.6 3.4L105 35l-3.4-9.6L92 22l9.6-3.4L105 9Zm17 25 1.7 4.3L128 40l-4.3 1.7L122 46l-1.7-4.3L116 40l4.3-1.7L122 34Z"
            />
          {/if}</svg
        ></span
      >
      <span
        class="flex w-full flex-1 items-center justify-between gap-3 p-4 sm:min-h-[11.3125rem] sm:p-5"
        ><span
          ><span class="block text-lg font-semibold tracking-tight text-fg">{label}</span><span
            class="mt-1 block text-sm leading-5 text-fg-muted">{description}</span
          ></span
        >{@render icon(
          'M4 12h15m-6-6 6 6-6 6',
          'size-4 shrink-0 text-fg-muted group-hover:text-accent-strong group-focus-visible:text-accent-strong'
        )}</span
      >
    {/snippet}
    <div data-empty-library>
      <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <a href="/builder?new=1" class={slotClass} data-empty-primary-action="create"
          >{@render slot('Start a new scenario', 'Opens a blank canvas.', 'create')}</a
        ><button
          type="button"
          onclick={() => (importOpen = true)}
          class={slotClass}
          data-empty-primary-action="import"
          >{@render slot('Import a file', 'Open a saved .cynario file.', 'import')}</button
        ><a href="/create/with-ai" class={slotClass} data-empty-primary-action="ai"
          >{@render slot('Create with AI', 'Use your own AI assistant.', 'ai')}</a
        >
      </div>
      <div class="mt-4 flex flex-wrap items-center gap-3 sm:gap-4" data-empty-secondary-actions>
        <button
          class={linkClass}
          type="button"
          onclick={handleOpenPlayground}
          disabled={playgroundBusy}
          data-open-playground="empty"
          >{@render icon(
            'M5 5.5a1 1 0 0 1 1.5-.86l12 6.5a1 1 0 0 1 0 1.72l-12 6.5a1 1 0 0 1-1.5-.86Z',
            'size-4 shrink-0'
          )}Open playground</button
        >
        {#if variant === 'full'}<a href="/results" class={linkClass}
            >{@render icon('M4 20h16M6 16V9m6 7V4m6 12v-5', 'size-4 shrink-0')}Review result files</a
          >{/if}
      </div>
    </div>
  {:else if visible.length === 0}
    <div class="rounded-xl border border-dashed border-border bg-surface px-4 py-12 text-center">
      <h3 class="mb-1 text-base font-medium text-fg">No matches</h3>
      <p class="mb-4 text-sm text-fg-muted">
        Nothing matches “{search}”. Try a different title or tag.
      </p>
      <Button variant="secondary" onclick={() => (search = '')}>Clear search</Button>
    </div>
  {:else}
    <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {#each visible as scenario (scenario.id)}
        {@const diff = difficulty(scenario)}
        <!-- Rendering a badge must not discard unreadable provenance before a transfer check. -->
        {@const source = readScenarioProvenance(scenario.id)}
        <div
          class="scenario-card relative flex flex-col overflow-hidden rounded-xl border bg-surface shadow-sm transition-all hover:shadow-lg {selectedIds.has(
            scenario.id
          )
            ? 'border-accent ring-2 ring-accent/60'
            : 'border-border hover:border-border-strong'}"
        >
          <label
            class="card-check absolute left-2 top-2 z-10 grid h-11 w-11 cursor-pointer place-items-center rounded-lg"
            class:show-check={selectedIds.size > 0}
          >
            <input
              type="checkbox"
              class="peer absolute inset-0 h-full w-full cursor-pointer opacity-0"
              data-select-toggle={scenario.id}
              aria-label={`Select ${scenario.meta.title}`}
              checked={selectedIds.has(scenario.id)}
              disabled={bulkBusy}
              onchange={(e) => toggleSelect(scenario.id, e.currentTarget)}
            />
            <span
              aria-hidden="true"
              class="pointer-events-none grid h-6 w-6 place-items-center rounded-md border-2 border-border-strong bg-surface text-transparent shadow-sm peer-checked:border-accent peer-checked:bg-accent-action peer-checked:text-accent-action-fg peer-focus-visible:ring-2 peer-focus-visible:ring-accent peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-surface"
            >
              <svg
                class="h-4 w-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="3"
                stroke-linecap="round"
                stroke-linejoin="round"><path d="m5 12 4 4L19 6" /></svg
              >
            </span>
          </label>
          <a
            href={`/scenarios/detail?id=${encodeURIComponent(scenario.id)}`}
            class="group flex flex-1 flex-col focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
            data-scenario-detail-link={scenario.id}
          >
            <ScenarioCover {scenario} class="aspect-[16/7] w-full border-b border-border" />
            <div class="flex-1 p-5">
              <div class="mb-2 flex items-start justify-between gap-2">
                <h3 class="truncate text-lg font-semibold text-fg">{scenario.meta.title}</h3>
                <div class="flex flex-none flex-wrap justify-end gap-1.5">
                  {#if source.status === 'ready'}
                    <Badge tone="warning" title={`Imported from ${source.provenance.sourceId}`}>
                      Protected source
                    </Badge>
                  {/if}
                  <Badge tone={diff.tone}>{diff.label}</Badge>
                </div>
              </div>
              {#if scenario.meta.description}
                <p class="mb-3 line-clamp-2 text-sm text-fg-muted">{scenario.meta.description}</p>
              {/if}

              <!-- counts -->
              <div class="card-counts flex flex-wrap items-center gap-1.5 text-xs text-fg-muted">
                <span class="inline-flex items-center gap-1 rounded-md bg-surface-2 px-2 py-1">
                  <svg
                    class="h-3.5 w-3.5 text-fg-faint"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    viewBox="0 0 24 24"
                    ><circle cx="6" cy="6" r="2.4" /><circle cx="18" cy="6" r="2.4" /><circle
                      cx="12"
                      cy="18"
                      r="2.4"
                    /><path d="M8 7l3 9M16 7l-3 9" /></svg
                  >
                  {scenario.nodes.length} nodes
                </span>
                <span class="inline-flex items-center gap-1 rounded-md bg-surface-2 px-2 py-1">
                  <svg
                    class="h-3.5 w-3.5 text-fg-faint"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    viewBox="0 0 24 24"><path d="M3 17l5-5-5-5M12 19h9" /></svg
                  >
                  {scenario.edges.length} paths
                </span>
                {#if outcomeCount(scenario) > 0}
                  <span class="inline-flex items-center gap-1 rounded-md bg-surface-2 px-2 py-1">
                    {outcomeCount(scenario)} endings
                  </span>
                {/if}
                <span class="inline-flex items-center gap-1 rounded-md bg-surface-2 px-2 py-1">
                  <svg
                    class="h-3.5 w-3.5 text-fg-faint"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    viewBox="0 0 24 24"
                    ><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg
                  >
                  ~{estMinutes(scenario)} min
                </span>
              </div>

              <!-- tags -->
              {#if scenario.meta.tags?.length}
                <div class="card-tags mt-3 flex flex-wrap gap-1.5">
                  {#if variant === 'landing'}<small class="text-xs text-fg-faint sm:hidden"
                      >Tags:</small
                    >{/if}
                  {#each scenario.meta.tags.slice(0, 4) as tag (tag)}
                    <Badge tone="neutral">{tag}</Badge>
                  {/each}
                  {#if scenario.meta.tags.length > 4}
                    <Badge tone="neutral">+{scenario.meta.tags.length - 4}</Badge>
                  {/if}
                </div>
              {/if}

              <p class="mt-3 text-xs text-fg-faint">
                Modified {formatDate(scenario.meta.modified)}
              </p>
            </div>
          </a>

          <!-- actions: always visible (touch has no hover) -->
          <div
            class="flex flex-col gap-2 border-t border-border bg-inset/50 px-3 py-2.5 md:flex-row md:flex-wrap md:items-center md:justify-between"
          >
            <div class="card-launch flex items-center gap-1.5">
              <a
                href={`/builder?id=${encodeURIComponent(scenario.id)}`}
                class="inline-flex coarse:min-h-11 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium text-accent-strong transition-colors hover:bg-surface-2"
              >
                <svg
                  class="h-4 w-4"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  viewBox="0 0 24 24"
                  ><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7" /><path
                    d="M18.5 2.5a2.1 2.1 0 013 3L12 15l-4 1 1-4z"
                  /></svg
                >
                Edit
              </a>
              <a
                href={createPlayerUrl(scenario.id, { kind: 'scenarios' })}
                class="inline-flex coarse:min-h-11 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium text-success transition-colors hover:bg-surface-2"
              >
                <svg class="h-4 w-4" fill="currentColor" viewBox="0 0 24 24"
                  ><path d="M8 5v14l11-7z" /></svg
                >
                Play
              </a>
              {#if variant === 'full'}
                <IconButton
                  size="sm"
                  class="ml-auto coarse:min-h-11 coarse:min-w-11"
                  aria-label="Submit a scenario"
                  aria-haspopup="dialog"
                  title="Submit a scenario for Marketplace review"
                  disabled={bulkBusy || singleExportBusy}
                  onclick={() => openSubmission(scenario)}
                >
                  {@render actionIcon('m21 3-7 18-3-8-8-3zM11 13 21 3')}
                </IconButton>
              {/if}
            </div>
            <div class="flex items-center gap-0.5">
              <IconButton
                size="sm"
                class="coarse:min-h-11 coarse:min-w-11"
                aria-label="Duplicate scenario"
                title="Duplicate"
                onclick={() => handleDuplicate(scenario)}
              >
                <svg
                  class="h-4 w-4"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  viewBox="0 0 24 24"
                  ><rect x="9" y="9" width="11" height="11" rx="2" /><path
                    d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"
                  /></svg
                >
              </IconButton>
              <a
                href={`/protect?scenario=${encodeURIComponent(scenario.id)}`}
                class="grid h-8 w-8 coarse:min-h-11 coarse:min-w-11 place-items-center rounded-md text-fg-faint transition-colors hover:bg-surface-2 hover:text-fg"
                aria-label="Protect and share scenario"
                title="Protect & share"
              >
                <svg
                  class="h-4 w-4"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  viewBox="0 0 24 24"
                  ><rect x="5" y="11" width="14" height="9" rx="2" /><path
                    d="M8 11V8a4 4 0 018 0v3"
                  /></svg
                >
              </a>
              <IconButton
                size="sm"
                class="coarse:min-h-11 coarse:min-w-11"
                aria-label="Export scenario"
                title="Export"
                onclick={() => handleExport(scenario)}
              >
                <svg
                  class="h-4 w-4"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  viewBox="0 0 24 24"
                  ><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3" /></svg
                >
              </IconButton>
              <IconButton
                size="sm"
                class="coarse:min-h-11 coarse:min-w-11"
                aria-label={variant === 'full' ? 'Sign for self-hosting' : 'Publish scenario'}
                title={variant === 'full' ? 'Sign for self-hosting' : 'Publish…'}
                onclick={() => handlePublish(scenario)}
              >
                <svg
                  class="h-4 w-4"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  viewBox="0 0 24 24"><path d="M12 19V6M5 12l7-7 7 7M5 20h14" /></svg
                >
              </IconButton>
              <IconButton
                size="sm"
                aria-label="Delete scenario"
                title="Delete"
                class="coarse:min-h-11 coarse:min-w-11 hover:bg-failure/10 hover:text-failure"
                onclick={() => handleDelete(scenario)}
              >
                <svg
                  class="h-4 w-4"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  viewBox="0 0 24 24"
                  ><path
                    d="M3 6h18M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2m2 0v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6"
                  /></svg
                >
              </IconButton>
            </div>
          </div>
        </div>
      {/each}
    </div>
  {/if}
  {#if selectedIds.size > 0}
    <div
      class="bulk-tray sticky bottom-0 z-10 mx-auto mt-3 w-full max-w-lg px-2"
      data-bulk-bar
      role="group"
      aria-label="Bulk scenario actions"
    >
      <div class="rounded-xl border border-border-strong bg-surface p-1.5 shadow-xl">
        <div class="flex flex-wrap items-center gap-1 border-b border-border px-1">
          <p
            class="mr-auto whitespace-nowrap px-2 text-sm font-semibold text-accent-strong"
            aria-live="polite"
            data-bulk-count
          >
            {selectedIds.size} selected
          </p>
          <Button
            variant="ghost"
            size="sm"
            class="min-h-11 min-w-11"
            disabled={bulkBusy}
            onclick={selectAllVisible}>Select all</Button
          >
          <Button
            variant="ghost"
            size="sm"
            class="min-h-11 min-w-11"
            disabled={bulkBusy}
            onclick={clearAndFocus}>Clear</Button
          >
        </div>
        <div class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-stretch gap-1.5 pt-1.5">
          <Button
            variant="secondary"
            size="sm"
            class="min-h-11 min-w-11"
            disabled={bulkBusy || singleExportBusy}
            onclick={handleBulkExport}
            title="Download one file per selected scenario"
          >
            {@render actionIcon('M12 4v11m-5-5 5 5 5-5M5 20h14')} Download
          </Button>
          <Button
            variant="primary"
            size="sm"
            class="min-h-11 min-w-11"
            disabled={bulkBusy || singleExportBusy}
            onclick={openExportBundle}
          >
            <MarketplaceBoothIcon />
            {BUNDLE_VOCAB.action}
          </Button>
          <IconButton
            class="min-h-11 min-w-11 self-center"
            aria-label="Delete selected"
            title="Delete selected"
            disabled={bulkBusy || singleExportBusy}
            onclick={handleBulkDelete}
          >
            <span class="text-failure"
              >{@render actionIcon('M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13')}</span
            >
          </IconButton>
        </div>
        <p class="px-2 pb-0.5 pt-1.5 text-xs leading-snug text-fg-muted">
          Download saves each scenario as its own file. A source is one file others add under
          Marketplace → Sources.
        </p>
      </div>
    </div>
  {/if}
</div>

<ImportModal open={importOpen} onclose={() => (importOpen = false)} onimported={onImported} />
{#if variant === 'full' && submissionScenario}
  <SubmissionTrigger scenario={submissionScenario} onclose={() => (submissionScenario = null)} />
{/if}
<PublishWizard
  open={publishOpen}
  scenario={publishScenario}
  onclose={() => {
    publishOpen = false;
    publishScenario = null;
  }}
/>
<ExportBundleSheet
  open={exportOpen}
  scenarios={selectedScenarios}
  onclose={() => (exportOpen = false)}
  ondone={clearAndFocus}
/>
<ConfirmDialog />

<style>
  .library-bar :global(summary::-webkit-details-marker) {
    display: none;
  }
  .library-bar :is(a, button, summary):focus-visible {
    outline: 2px solid rgb(var(--accent-mark));
    outline-offset: 2px;
  }
  .library-search {
    grid-area: search;
  }
  .library-bar :global(.library-sort) {
    grid-area: sort;
  }
  .library-controls {
    grid-template-columns: minmax(0, 1fr) 11.5rem;
    grid-template-areas: 'search sort';
  }
  @media (max-width: 639px) {
    .library-actions {
      display: grid;
      grid-template-columns: auto auto;
      justify-content: space-between;
      justify-items: start;
      gap: 2px 0;
    }
    .library-actions > :nth-child(2) {
      justify-self: end;
    }
    .library-controls {
      grid-template-columns: minmax(0, 1fr) 9.75rem;
    }

    /* On the homepage the action boundaries need to read before the first tap. */
    .home-library .library-actions {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      justify-items: stretch;
      gap: 1px;
      border: 1px solid rgb(var(--border));
      border-radius: 0.625rem;
      background: rgb(var(--border));
    }
    .home-library .library-actions > * {
      justify-self: stretch;
      margin: 0;
      padding-inline: 0.375rem;
      border-radius: 0;
    }
    .home-library .library-actions > :first-child {
      border-top-left-radius: 0.55rem;
    }
    .home-library .library-actions > :not(:first-child) {
      background: rgb(var(--surface));
    }
    .home-library .library-actions > button {
      border-top-right-radius: 0.55rem;
    }
    .home-library .library-actions > a:nth-child(3) {
      border-bottom-left-radius: 0.55rem;
    }
    .home-library .library-actions > details {
      padding: 0;
      border-bottom-right-radius: 0.55rem;
    }
    .home-library .library-actions summary {
      width: 100%;
    }
    .home-library .library-controls {
      margin-top: 1rem;
      border-top: 0;
      padding-top: 0;
    }
    .home-library .library-search :global(input:placeholder-shown) {
      text-overflow: ellipsis;
    }
    .home-library .card-tags + p {
      margin-top: 0.25rem;
    }
    .home-library .card-counts {
      column-gap: 0.875rem;
    }
    .home-library .card-counts > span,
    .home-library .card-tags :global(span) {
      padding: 0;
      background: transparent;
    }
    .home-library .card-tags {
      gap: 0.25rem;
    }
    .home-library .card-tags :global(span) {
      display: inline;
      overflow-wrap: anywhere;
      font-size: 0.75rem;
      font-weight: 400;
      letter-spacing: normal;
      text-transform: none;
    }
    .home-library .card-tags :global(span:not(:last-child))::after {
      content: ',';
    }
    .home-library .card-launch {
      gap: 0;
      border: 1px solid rgb(var(--border));
      border-radius: 0.5rem;
      background: rgb(var(--surface));
    }
    .home-library .card-launch > a {
      flex: 1;
      justify-content: center;
      min-height: 44px;
    }
    .home-library .card-launch > a + a {
      border-inline-start: 1px solid rgb(var(--border));
      border-start-start-radius: 0;
      border-end-start-radius: 0;
    }
    .home-library .card-launch + div {
      justify-content: space-around;
    }
  }

  @media (hover: hover) and (pointer: fine) {
    .scenario-card:not(:hover):not(:focus-within) .card-check:not(.show-check) {
      opacity: 0;
    }
  }
  /* Sticky keeps the full tray height in the list flow as its hint wraps. */
  .bulk-tray {
    padding-bottom: max(0.5rem, env(safe-area-inset-bottom));
  }
  @media (prefers-reduced-motion: no-preference) {
    .bulk-tray {
      animation: reveal-tray 140ms ease-out;
    }
    @keyframes reveal-tray {
      from {
        opacity: 0;
        transform: translateY(6px);
      }
    }
  }
</style>
