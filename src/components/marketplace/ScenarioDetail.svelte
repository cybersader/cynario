<script lang="ts">
  // The scenario DETAIL page (built from the locked 2-screen-scenario-detail-* mockups).
  // One layout serves all three cases, keyed off the source's trust tier:
  //   - shipped examples are identified by the catalog itself.
  //   - community / org (third-party) → a prominent trust + provenance + integrity
  //     strip and a "before you open shared content" safety explainer.
  // Every Play/Fork route and the explicit spoiler reveal use the same shared
  // resolve + import-inspection boundary. Mount reads listing metadata only;
  // structure stays in memory and hidden until the visitor asks to reveal it.
  import { onMount, tick } from 'svelte';
  import { initDeployConfig } from '@/lib/deployConfig';
  import {
    EXAMPLES_SOURCE,
    getEntry,
    isShippedExample,
    deriveFields,
    getAllSources,
    getActiveEquivalentSourceIds,
    getOpenedMarketplaceEntryContext,
    tagLabel,
    TRUST_META,
    type MarketplaceEntry,
    type MarketplaceSource,
    type DerivedFields,
  } from '@/lib/marketplace';
  import { inspectMarketplaceEntryScenario } from '@/lib/marketplaceInspection';
  import { hasMalformedFingerprint, MALFORMED_FINGERPRINT } from '@/lib/marketplace';
  import {
    deriveEntryProvenance,
    uncheckedDownload,
    NO_FINGERPRINT_EXPLANATION,
    deriveSourceProvenance,
    sourceIntegrityLine,
    type EntryProvenance,
    type CheckedMarketplaceSignature,
    signatureProofAfterResolution,
  } from '@/lib/marketplaceProvenance';
  import { selectPlainSavedScenario } from '@/lib/savedScenarioSelection';
  import { getScenarios } from '@/lib/storage';
  import type { Scenario } from '@/types/scenario';
  import {
    wireMarketplaceActions,
    MARKETPLACE_SAVED_COPY_COMPLETE_EVENT,
    type MarketplaceActionResult,
    type MarketplaceSavedCopyCompleteDetail,
  } from './actions.client';
  import { toCardData } from './cardData';
  import { getCoverBadges } from '@/lib/marketplace/coverBadges';
  import MarketplaceCoverBadges from './MarketplaceCoverBadges.svelte';
  import MarketplaceBookmark from './MarketplaceBookmark.svelte';
  import { watchMarketplaceSavedCopies } from './savedCopies.client';
  import MarketplaceAddConfirmation from './MarketplaceAddConfirmation.svelte';
  import MiniCanvas from './MiniCanvas.svelte';
  import PublishWizard from './PublishWizard.svelte';
  import ProvenanceIntegrity from './ProvenanceIntegrity.svelte';
  import { ICON, CAP_ICON } from './icons';
  import MarketplaceScenarioCover from './MarketplaceScenarioCover.svelte';
  import { ConfirmDialog } from '@/lib/ui';
  import { resolveSourceName } from '@/lib/sourceName';

  let publishOpen = $state(false);

  let loading = $state(true);
  let notFound = $state(false);
  let entry = $state<MarketplaceEntry | null>(null);
  let scenario = $state<Scenario | null>(null);
  let source = $state<MarketplaceSource | null>(null);
  let derived = $state<DerivedFields | null>(null);
  let savedCopyId = $state<string | null>(null);
  let revisionDifference = $state(false);
  let openedGeneration = $state<number | null>(null);
  let savedCopyStatus = $state('');
  let addedScenarioId = $state<string | null>(null);
  let checkedSignature = $state<CheckedMarketplaceSignature>();
  let primaryAction = $state<HTMLButtonElement | null>(null);
  const badgeDate = new Date();
  let revealButton: HTMLButtonElement;
  let revealState = $state<'idle' | 'loading' | 'revealed' | 'unavailable' | 'refused'>('idle');
  let unavailableReason = $state<string>();
  let revealRefusal = $state<{ title: string; body: string } | null>(null);

  const trust = $derived(source?.trust ?? 'community');
  const badgeData = $derived(entry ? toCardData(entry, source ? [source] : []) : null);
  const coverBadges = $derived(
    badgeData
      ? getCoverBadges(
          badgeData,
          {
            savedCopy: !!savedCopyId,
            differentRevision: revisionDifference,
            checkedSignature,
          },
          badgeDate
        )
      : []
  );
  const sourceContentAvailable = $derived(!!entry?.content || !!entry?.contentUrl);
  const primaryActionAvailable = $derived(sourceContentAvailable || !!savedCopyId);
  const shipped = $derived(!!entry && isShippedExample(entry));
  const official = $derived(trust === 'official');
  const trustMeta = $derived(TRUST_META[trust]);
  const sourceDisplayName = $derived(
    source ? resolveSourceName(source).displayName : 'a source you added'
  );

  // Real-data-only provenance (dd-2026-07-09 §4.4) — never invents a check
  // that didn't run. Only meaningful once there's real backing data to
  // describe (inline content or a contentUrl); a pure curated preview with
  // neither has nothing to report here.
  const hasBackingData = $derived(!!entry?.content || !!entry?.contentUrl);
  const provenance = $derived.by<EntryProvenance | null>(() =>
    entry ? deriveEntryProvenance(entry, source ?? undefined, !!scenario) : null
  );
  const minutes = $derived(derived?.estimatedMinutes ?? entry?.estimatedMinutes ?? 0);
  const actionTitle = $derived(
    entry ? `${entry.title}${source && !source.builtin ? `, ${sourceDisplayName}` : ''}` : ''
  );

  onMount(async () => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get('id');
    const sourceId = params.get('source');
    if (!id) {
      notFound = true;
      loading = false;
      return;
    }
    // A qualified Example is always local. Every other lookup (including legacy
    // id-only links) needs the complete source list before it can decide “not found”.
    if (sourceId !== EXAMPLES_SOURCE.id) await initDeployConfig();
    const e = await getEntry(id, sourceId, { observeLifecycle: true });
    if (!e) {
      notFound = true;
      loading = false;
      return;
    }
    entry = e;
    wireMarketplaceActions({
      kind: 'marketplace-detail',
      sourceId: e.source,
      entryId: e.id,
    });
    source = getAllSources().find((s) => s.id === e.source) ?? null;
    refreshSavedSelection(e);
    loading = false;
    // The fragment destination is rendered after the asynchronous listing lookup.
    // Focus the opt-in control; following the link never activates inspection.
    if (window.location.hash === '#scenario-structure') {
      await tick();
      revealButton?.focus();
    }
  });

  function refreshSavedSelection(item: MarketplaceEntry): void {
    const openedContext = getOpenedMarketplaceEntryContext(item.id, item.source);
    openedGeneration = openedContext?.generation ?? null;
    const selection = selectPlainSavedScenario({
      scenarios: getScenarios(),
      sourceId: item.source,
      entryId: item.id,
      equivalentSourceIds: getActiveEquivalentSourceIds(item.source),
      currentPublisherIdentity: openedContext?.publisherIdentity,
    });
    savedCopyId = selection?.scenario.id ?? null;
    revisionDifference = selection?.revisionComparison === 'different';
    if (!selection) {
      addedScenarioId = null;
      savedCopyStatus = '';
    }
  }

  function refreshCurrentSelection(): void {
    if (entry) refreshSavedSelection(entry);
  }

  function onBookmarkComplete(result: MarketplaceActionResult): void {
    if (!entry) return;
    refreshSavedSelection(entry);
    if (!result.reusedSavedCopy) addedScenarioId = result.scenario.id;
    if (result.checkedSignature) checkedSignature = result.checkedSignature;
  }

  onMount(() => {
    const onSavedCopyComplete = (event: Event): void => {
      const detail = (event as CustomEvent<MarketplaceSavedCopyCompleteDetail>).detail;
      if (
        !entry ||
        detail.sourceId !== entry.source ||
        detail.entryId !== entry.id ||
        detail.openedGeneration !== openedGeneration
      )
        return;
      refreshSavedSelection(entry);
      if (detail.checkedSignature) checkedSignature = detail.checkedSignature;
      savedCopyStatus = 'Saved another copy. Play is ready.';
      void tick().then(() => primaryAction?.focus());
    };
    document.addEventListener(MARKETPLACE_SAVED_COPY_COMPLETE_EVENT, onSavedCopyComplete);
    const stopWatchingSavedCopies = watchMarketplaceSavedCopies(refreshCurrentSelection);
    return () => {
      stopWatchingSavedCopies();
      document.removeEventListener(MARKETPLACE_SAVED_COPY_COMPLETE_EVENT, onSavedCopyComplete);
    };
  });

  async function revealStructure(): Promise<void> {
    if (!entry || revealState === 'loading' || revealState === 'revealed') return;

    revealState = 'loading';
    revealRefusal = null;
    unavailableReason = undefined;
    try {
      const result = await inspectMarketplaceEntryScenario(entry, source ?? undefined);
      if (result.status === 'ready') {
        scenario = result.scenario;
        checkedSignature = signatureProofAfterResolution(entry, source ?? undefined);
        derived = deriveFields(result.scenario);
        revealState = 'revealed';
        return;
      }
      if (result.status === 'refused') {
        revealRefusal = {
          title: result.inspection.verdictTitle,
          body: result.inspection.verdictBody,
        };
        revealState = 'refused';
        return;
      }
      unavailableReason = result.reason;
      revealState = 'unavailable';
    } catch {
      revealState = 'unavailable';
    }
  }

  // Ranked endings, read off outcomeRules (first match wins). Falls back to the
  // outcome-typed terminal nodes when a scenario has no explicit rules.
  const endings = $derived.by(() => {
    if (!scenario) return [] as { rank: number; name: string; when: string; color: string }[];
    if (scenario.outcomeRules?.length) {
      return scenario.outcomeRules.map((r, i) => ({
        rank: i + 1,
        name: r.ending,
        when: r.when ? describeWhen(r.scoreBand) : 'otherwise',
        color: bandColor(r.ending, r.scoreBand),
      }));
    }
    const terms = scenario.nodes.filter(
      (n) =>
        (n.data.outputs?.length ?? 0) === 0 && !scenario!.edges.some((ed) => ed.source === n.id)
    );
    return terms.map((n, i) => ({
      rank: i + 1,
      name: n.data.title || 'Ending',
      when:
        n.data.outcome?.type === 'success'
          ? 'on success'
          : n.data.outcome?.type === 'failure'
            ? 'on failure'
            : 'otherwise',
      color: outcomeColor(n.data.outcome?.type),
    }));
  });

  function describeWhen(band?: string): string {
    return band ? `band: ${band}` : 'if rule matches';
  }
  function bandColor(ending: string, band?: string): string {
    const s = `${ending} ${band ?? ''}`.toLowerCase();
    if (/(excellent|contain|firewall|good|pass|success)/.test(s)) return '#22c55e';
    if (/(critical|compromis|fail|breach)/.test(s)) return '#ef4444';
    return '#64748b';
  }
  function outcomeColor(t?: string): string {
    return t === 'success' ? '#22c55e' : t === 'failure' ? '#ef4444' : '#64748b';
  }

  // State the scenario tracks (variables + computed), read-only here.
  const stateVars = $derived.by(() => {
    if (!scenario) return [] as { name: string; type: string; color: string }[];
    const vars = (scenario.variables ?? []).map((v) => ({
      name: v.id,
      type: v.type,
      color: typeColor(v.type),
    }));
    const computed = (scenario.computed ?? []).map((c) => ({
      name: c.id,
      type: 'computed',
      color: 'rgb(var(--accent-strong))',
    }));
    return [...vars, ...computed];
  });
  function typeColor(t: string): string {
    if (t === 'number') return 'rgb(var(--accent))';
    if (t === 'boolean') return 'rgb(var(--success))';
    if (t === 'enum') return 'rgb(var(--info))';
    if (t === 'list') return 'rgb(var(--warning))';
    return 'rgb(var(--fg-faint))';
  }

  const facts = $derived.by(() => {
    if (!derived) return [] as { n: string; l: string; icon: string }[];
    return [
      { n: String(derived.nodes), l: 'Nodes', icon: ICON.graph },
      { n: String(derived.edges), l: 'Paths', icon: ICON.fork },
      { n: String(derived.variables + derived.computed), l: 'Variables', icon: CAP_ICON.variables },
      { n: String(derived.outcomes), l: 'Endings', icon: ICON.check },
      { n: `~${minutes} min`, l: 'To play', icon: ICON.clock },
    ];
  });

  const updated = $derived(
    scenario?.meta.modified ? new Date(scenario.meta.modified).toLocaleDateString() : ''
  );
</script>

{#if loading}
  <div class="mx-auto max-w-5xl px-5 py-24 text-center text-sm text-fg-faint">
    Loading scenario…
  </div>
{:else if notFound || !entry}
  <div class="mx-auto max-w-2xl px-5 py-24 text-center">
    <h1 class="text-2xl font-bold text-fg">Scenario not found</h1>
    <p class="mt-3 text-sm text-fg-muted">
      This scenario isn't in any source you're browsing. It may have been removed, or the link is
      out of date.
    </p>
    <div class="mt-6 flex justify-center">
      <a
        href="/marketplace"
        class="rounded-lg border border-border-strong bg-surface px-4 py-2 text-sm font-semibold text-fg hover:bg-surface-2"
        >Back to browse</a
      >
    </div>
  </div>
{:else}
  <div class="mx-auto max-w-6xl px-5 py-4">
    <!-- breadcrumb -->
    <a
      href="/marketplace"
      class="mb-1 inline-flex min-h-11 items-center gap-1.5 text-xs text-fg-faint transition-colors hover:text-fg"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        class="h-3.5 w-3.5"
      >
        <g>{@html ICON.chevronLeft}</g>
      </svg>
      Browse
    </a>

    <div class="relative z-[3] mb-6">
      <MarketplaceScenarioCover
        {entry}
        {source}
        class="aspect-[16/7] min-h-40 rounded-xl border border-border shadow-lg sm:min-h-52"
      />
      <MarketplaceCoverBadges badges={coverBadges} />
    </div>

    <div class="grid gap-6 lg:grid-cols-[1fr_332px]">
      <!-- ── LEFT: the scenario, explained ── -->
      <div class="min-w-0">
        <h1 class="text-[28px] font-bold leading-tight tracking-tight text-fg sm:text-[30px]">
          {entry.title}
        </h1>
        <p class="mt-2 text-[13px] leading-relaxed text-fg-muted">
          By {entry.author ?? 'Unknown'}. {#if shipped}Built into Cynario.{:else}From {sourceDisplayName}.
            {trustMeta.label}
            {official ? 'remote catalog' : 'third-party catalog'}.{/if}
          {#if updated}Updated {updated}.{/if}
        </p>

        {#if entry.description}
          <p class="mt-5 max-w-[62ch] text-[15px] leading-relaxed text-fg-muted">
            {entry.description}
          </p>
        {/if}

        <!-- size facts -->
        {#if facts.length}
          <div class="mt-5 flex flex-wrap gap-2.5">
            {#each facts as f}
              <div
                class="flex items-center gap-2.5 rounded-lg border border-border bg-surface px-3 py-2"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  class="h-4 w-4 text-accent-mark"
                >
                  <g>{@html f.icon}</g>
                </svg>
                <div>
                  <div class="text-[15px] font-bold leading-none text-fg">{f.n}</div>
                  <div class="mt-1 text-[10.5px] uppercase tracking-wide text-fg-faint">{f.l}</div>
                </div>
              </div>
            {/each}
          </div>
        {/if}

        <!-- tags -->
        {#if entry.tags.length}
          <p class="mt-3 text-xs leading-relaxed text-fg-muted">
            <span class="sr-only">Topics: </span>{entry.tags.map(tagLabel).join(', ')}
          </p>
        {/if}

        <!-- provenance & integrity — real-data-only, both official and third-party
             (dd-2026-07-09 §4.4): an unsigned bundled Example says so honestly
             rather than wearing a fake check. Only shown when there's real
             backing data to describe; a pure curated preview has nothing here. -->
        {#if hasMalformedFingerprint(entry)}<p
            role="note"
            aria-label="Malformed fingerprint"
            class="mt-4 text-sm text-fg-muted"
          >
            {MALFORMED_FINGERPRINT}
          </p>{:else if uncheckedDownload(entry, source)}<p
            class="mt-4 text-sm text-fg-muted"
            role="note"
            aria-label="No integrity check"
          >
            {NO_FINGERPRINT_EXPLANATION}
          </p>{/if}
        {#if official && !shipped && source}
          <p class="mt-4 text-sm text-fg-muted">
            <strong>File fingerprint and publisher:</strong>
            {sourceIntegrityLine(deriveSourceProvenance(source))}
          </p>
        {/if}
        {#if hasBackingData && provenance}
          <div class="mt-4 border-t border-border">
            <ProvenanceIntegrity {provenance} entryHash={entry.hash} entrySig={entry.sig} />
          </div>
        {/if}

        <!-- Scenario structure is spoiler-gated. The shared inspection helper
             resolves and sanitizes into memory only; this control never saves,
             creates provenance, or navigates. -->
        <div id="scenario-structure" class="scroll-mt-16 border-t border-border">
          {#if revealState !== 'revealed'}
            <button
              type="button"
              data-mp-reveal
              bind:this={revealButton}
              onclick={revealStructure}
              disabled={revealState === 'loading'}
              class="inline-flex min-h-11 items-center gap-2 rounded-sm text-left text-sm text-fg-muted hover:text-fg focus-visible:outline-accent-mark disabled:cursor-wait disabled:opacity-60"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                aria-hidden="true"
                class="h-3.5 w-3.5"
              >
                <g>{@html ICON.chevronRight}</g>
              </svg>
              {revealState === 'loading'
                ? 'Checking Scenario structure…'
                : 'Reveal Scenario structure (spoilers)'}
            </button>
          {/if}

          {#if revealState === 'loading'}
            <p class="mt-2 max-w-xl text-[12px] leading-relaxed text-fg-faint" aria-live="polite">
              Opening the example and checking it first.
            </p>
          {:else if revealState === 'unavailable'}
            <div
              class="mt-3 max-w-xl rounded-lg border border-border bg-surface px-3.5 py-3 text-[12.5px] leading-relaxed text-fg-muted"
              role="status"
            >
              Scenario structure is unavailable. {unavailableReason ??
                'The listing may be preview-only or the source unreachable.'} Nothing was saved.
            </div>
          {:else if revealState === 'refused' && revealRefusal}
            <div
              class="mt-3 max-w-xl rounded-lg border border-failure/35 bg-failure/[0.06] px-3.5 py-3"
              role="alert"
            >
              <div class="text-[13px] font-semibold text-fg">{revealRefusal.title}</div>
              <p class="mt-1 text-[12.5px] leading-relaxed text-fg-muted">
                {revealRefusal.body} Nothing was saved.
              </p>
            </div>
          {:else if scenario}
            <div class="mb-3 flex items-center gap-2 text-[13px] font-semibold text-fg">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                class="h-4 w-4 text-accent-mark"
              >
                <g>{@html ICON.graph}</g>
              </svg>
              Scenario structure (spoilers revealed)
            </div>
            <MiniCanvas {scenario} />
          {/if}
        </div>

        <!-- third-party: "before you open shared content" safety explainer -->
        {#if !official}
          <div class="mt-5 overflow-hidden rounded-xl border border-border bg-surface">
            <div
              class="flex items-center gap-2.5 border-b border-border px-4 py-3 text-[13px] font-semibold text-fg"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                class="h-4 w-4 text-accent-mark"
              >
                <g>{@html ICON.shieldCheck}</g>
              </svg>
              Before you open shared content
            </div>
            <div class="px-4 py-1">
              {#each [{ ic: ICON.file, t: 'A scenario is a file of text and choices', d: "It holds scenes, choices and simple rules. It can't run programs, read your files or use your network, and Cynario checks every file before it opens." }, { ic: ICON.lock, t: 'Videos and slides play in a sealed frame', d: 'They play inside a separate frame that cannot touch the rest of the page or your account.' }, { ic: ICON.eye, t: 'Look before you play', d: 'Bookmark it for later, press Play to try it, or make an editable copy to see every scene in the builder.' }] as row, i}
                <div class={`flex items-start gap-3 py-3 ${i > 0 ? 'border-t border-border' : ''}`}>
                  <span
                    class="grid h-[30px] w-[30px] flex-none place-items-center rounded-lg bg-accent-tint/10 text-accent-strong"
                  >
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      class="h-4 w-4"
                    >
                      <g>{@html row.ic}</g>
                    </svg>
                  </span>
                  <div>
                    <div class="text-[13px] font-semibold text-fg">{row.t}</div>
                    <div class="mt-0.5 text-[12px] leading-relaxed text-fg-muted">{row.d}</div>
                  </div>
                </div>
              {/each}
            </div>
          </div>
        {/if}
      </div>

      <!-- ── RIGHT: the action rail ── -->
      <div class="lg:sticky lg:top-[72px] lg:self-start">
        <div class="grid gap-4 rounded-xl border border-border bg-surface p-4" data-detail-actions>
          <div>
            <div class="flex items-center gap-2">
              {#if sourceContentAvailable}
                <MarketplaceBookmark
                  sourceId={entry.source}
                  entryId={entry.id}
                  {savedCopyId}
                  {actionTitle}
                  onstale={refreshCurrentSelection}
                  alignTooltipStart
                  oncomplete={onBookmarkComplete}
                />
              {/if}
              <button
                type="button"
                bind:this={primaryAction}
                data-mp-play={entry.id}
                data-mp-source={entry.source}
                disabled={!primaryActionAvailable}
                class="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-accent-action px-4 py-2.5 text-sm font-semibold text-accent-action-fg hover:ring-1 hover:ring-accent-mark focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-mark disabled:cursor-not-allowed disabled:opacity-40"
              >
                <svg viewBox="0 0 24 24" fill="currentColor" class="h-4 w-4"
                  ><g>{@html ICON.play}</g></svg
                >
                Play
              </button>
            </div>
            <p class="action-note mt-2">
              {#if savedCopyId}
                Opens your saved copy in My scenarios. Your changes are kept even if the original is
                updated.
              {:else}
                Saves a copy to My scenarios and opens it.
              {/if}
            </p>

            {#if sourceContentAvailable}
              <MarketplaceAddConfirmation scenarioId={addedScenarioId} reserveSpace={false} />
            {/if}
            {#if revisionDifference}
              <p data-saved-revision-notice class="mt-3 text-xs text-fg-muted">
                Your saved copy came from a different source revision.
              </p>
              <button
                type="button"
                data-mp-save-current-revision={entry.id}
                data-mp-source={entry.source}
                data-mp-opened-generation={openedGeneration ?? undefined}
                disabled={!sourceContentAvailable || openedGeneration === null}
                class="mt-1 min-h-11 text-xs font-medium text-accent-strong underline underline-offset-2 disabled:opacity-50"
                >Save this revision as another copy</button
              >
            {/if}
            {#if savedCopyStatus}
              <p data-mp-save-complete role="status" class="mt-2 text-xs text-fg-muted">
                {savedCopyStatus}
              </p>
            {/if}
          </div>
          <div>
            <button
              type="button"
              data-mp-fork={entry.id}
              data-mp-source={entry.source}
              disabled={!sourceContentAvailable}
              class="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-border-strong px-4 py-2.5 text-sm font-medium text-fg transition-colors hover:bg-surface-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-mark disabled:cursor-not-allowed disabled:opacity-40"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                class="h-4 w-4"><g>{@html ICON.fork}</g></svg
              >
              Make an editable copy
            </button>
            <p class="action-note mt-2">
              Adds a new copy to My scenarios. The original stays as it is.
            </p>
          </div>

          {#if !sourceContentAvailable && !savedCopyId}
            <p class="text-[12px] leading-relaxed text-fg-muted">
              This example isn't available to open yet, so Play and Make an editable copy are off
              for now.
            </p>
          {/if}

          <div class="border-t border-border pt-4">
            <p class="action-note">
              A scenario is text and choices. It can't install programs or read your files. Cynario
              checks it before opening it. Copies stay in this browser.
            </p>
            <a
              href="/security"
              class="flex min-h-11 items-center text-xs font-medium text-accent-strong hover:underline"
              >How this stays safe</a
            >
          </div>

          {#if scenario}
            <div class="border-t border-border pt-4">
              <button
                type="button"
                onclick={() => (publishOpen = true)}
                class="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-border-strong bg-surface/60 px-4 py-2.5 text-sm font-medium text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-mark"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  class="h-4 w-4"><path d="M12 19V6M5 12l7-7 7 7M5 20h14" /></svg
                >
                Publish…
              </button>
              <p class="action-note mt-2">
                Sign this scenario on your device so others can add it.
              </p>
            </div>
          {/if}
        </div>

        <!-- ranked endings -->
        {#if endings.length}
          <div class="mt-5 mb-3 flex items-center gap-2 text-[13px] font-semibold text-fg">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              class="h-4 w-4 text-accent-mark"
            >
              <g>{@html ICON.list}</g>
            </svg>
            How it ends
          </div>
          <div class="rounded-xl border border-border bg-surface">
            {#each endings as e, i}
              <div
                class={`flex items-center gap-2.5 px-3 py-2 text-[12px] ${i > 0 ? 'border-t border-border' : ''}`}
              >
                <span
                  class="grid h-[18px] w-[18px] flex-none place-items-center rounded bg-surface-2 font-mono text-[10px] text-fg-faint"
                  >{e.rank}</span
                >
                <span class="h-2 w-2 flex-none rounded-full" style={`background:${e.color}`}></span>
                <span class="font-medium text-fg">{e.name}</span>
                <span class="ml-auto font-mono text-[10.5px] text-fg-faint">{e.when}</span>
              </div>
            {/each}
          </div>
          <p class="mt-2 px-1 text-[11px] leading-relaxed text-fg-faint">
            Endings are checked top-down; the first rule that matches is the result.
          </p>
        {/if}

        <!-- state the scenario tracks -->
        {#if stateVars.length}
          <div class="mt-5 rounded-xl border border-border bg-surface">
            <div class="px-3.5 pt-3 text-[10px] uppercase tracking-[0.12em] text-fg-faint">
              State this scenario tracks
            </div>
            <div class="px-3.5 pb-3">
              {#each stateVars as v, i}
                <div
                  class={`flex items-center justify-between gap-2.5 py-2 ${i > 0 ? 'border-t border-border' : ''}`}
                >
                  <span class="inline-flex items-center gap-2 font-mono text-[12px] text-fg">
                    <span class="h-1.5 w-1.5 flex-none rounded-full" style={`background:${v.color}`}
                    ></span>
                    {v.name}
                  </span>
                  <span class="text-[10px] font-bold uppercase tracking-wide text-fg-faint"
                    >{v.type}</span
                  >
                </div>
              {/each}
            </div>
          </div>
        {/if}
      </div>
    </div>
  </div>
{/if}

<PublishWizard open={publishOpen} {scenario} onclose={() => (publishOpen = false)} />
<ConfirmDialog />

<style>
  .action-note {
    @apply text-xs leading-relaxed text-fg-muted;
  }
</style>
