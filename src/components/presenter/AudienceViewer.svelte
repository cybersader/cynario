<script module lang="ts">
  import type {
    createAudienceViewerSession as ViewerSessionFactory,
    buildAudienceSlideDocument as SlideDocumentBuilder,
  } from '@/lib/presentation/audience';

  export interface AudienceViewerServices {
    createSession: typeof ViewerSessionFactory;
    buildDocument: typeof SlideDocumentBuilder;
  }
  export interface AudienceViewerProps {
    services?: Partial<AudienceViewerServices>;
  }
</script>

<script lang="ts">
  import { sessionStarted } from '@/lib/telemetry/milestones';
  import { installPassiveDiagnosticListeners } from '@/lib/telemetry/ringBuffer';
  import { onMount } from 'svelte';
  import AudienceDisplayControls from './AudienceDisplayControls.svelte';
  import AudienceSharePanel from './AudienceSharePanel.svelte';
  import {
    createAudienceViewerSession,
    parseAudienceInvite,
    buildAudienceSlideDocument,
    EMPTY_LOOK_BACK,
    markLiveUnavailable,
    recordSeenView,
    type AudienceInvite,
    type LookBackHistory,
    type SeenView,
    type AudienceView,
    type AudienceViewerState,
  } from '@/lib/presentation/audience';

  let { services }: AudienceViewerProps = $props();

  let viewerState = $state.raw<AudienceViewerState>({ status: 'idle' });
  let invite = $state.raw<AudienceInvite | null>(null);
  let missingInvite = $state(false);
  let documentHtml = $state<string | null>(null);
  let documentFailed = $state(false);
  let shareOpen = $state(false);
  let origin = $state('');
  let fit = $state<'slide' | 'width' | 'manual'>('slide');
  let manualPercentage = $state(100);
  let decisionPercentage = $state(100);
  let viewport = $state<HTMLElement | null>(null);
  let viewportWidth = $state(0);
  let viewportHeight = $state(0);
  let documentGeneration = 0;
  // Look-back: views this device already received, held in memory only.
  let lookBack = $state.raw<LookBackHistory>(EMPTY_LOOK_BACK);
  let cursor = $state<number | null>(null); // null means live
  let liveMoved = $state(false);
  let liveAnnouncement = $state('');
  let liveVisit = 0;
  let pastHtml = $state<string | null>(null);
  let pastFailed = $state(false);
  let pastGeneration = 0;
  let pastBuilder: ((view: Extract<SeenView, { kind: 'slides' }>) => Promise<string>) | null = null;
  let earlierButton = $state<HTMLButtonElement | null>(null);

  const view = $derived(viewerState.status === 'live' ? viewerState.view : null);
  const pastEntry = $derived(cursor === null ? null : (lookBack.entries[cursor] ?? null));
  const shown = $derived(pastEntry ?? view);
  const slide = $derived(shown?.kind === 'slides' ? shown : null);
  const liveShowsContent = $derived(!!view && view.kind !== 'unavailable');
  const count = $derived(lookBack.entries.length);
  const position = $derived(cursor ?? lookBack.liveIndex);
  const backTarget = $derived(position === -1 ? count - 1 : position - 1);
  const forwardTarget = $derived(position === -1 ? count : position + 1);
  const showLookBack = $derived(
    !missingInvite && (count >= 2 || (count >= 1 && (position === -1 || cursor !== null)))
  );
  const visiblePosition = $derived(
    position === -1 ? `${count} seen` : `${position + 1} of ${count}`
  );
  const lookBackCaption = $derived.by(() => {
    if (cursor === null) return `Live, ${count} seen`;
    const unit = pastEntry?.kind === 'decision' ? 'view' : 'slide';
    return `Looking back, ${unit} ${cursor + 1} of ${count} seen`;
  });
  const scale = $derived.by(() => {
    if (fit === 'manual') return manualPercentage / 100;
    if (!slide || viewportWidth <= 0 || viewportHeight <= 0) return 1;
    const widthScale = viewportWidth / slide.logicalWidthPx;
    return fit === 'width'
      ? widthScale
      : Math.min(widthScale, viewportHeight / slide.logicalHeightPx, 1);
  });
  const statusCopy = $derived.by(() => {
    if (missingInvite) return 'Participant link needed';
    switch (viewerState.status) {
      case 'idle':
        return 'Opening participant view…';
      case 'connecting':
        return 'Connecting to the facilitator…';
      case 'live':
        return 'Connected to the current view';
      case 'stale':
        return 'Connection interrupted: waiting for a fresh confirmed view';
      case 'ended':
        return 'This participant session has ended';
      case 'error':
        return 'Unable to connect to the participant session';
    }
  });

  function buildPast() {
    const generation = ++pastGeneration;
    pastHtml = null;
    pastFailed = false;
    const entry = cursor === null ? null : lookBack.entries[cursor];
    if (!entry || entry.kind !== 'slides' || !pastBuilder) return;
    void pastBuilder(entry)
      .then((html) => {
        if (generation === pastGeneration) pastHtml = html;
      })
      .catch(() => {
        if (generation === pastGeneration) pastFailed = true;
      });
  }

  function clearLookBack() {
    lookBack = EMPTY_LOOK_BACK;
    cursor = null;
    liveMoved = false;
    pastHtml = null;
    pastFailed = false;
    pastGeneration += 1;
  }

  function backToLive() {
    cursor = null;
    liveMoved = false;
    pastHtml = null;
    pastFailed = false;
    pastGeneration += 1;
    queueMicrotask(() => earlierButton?.focus());
  }

  function go(target: number) {
    if (count === 0) return;
    const index = Math.max(0, Math.min(count - 1, target));
    if (index === lookBack.liveIndex && liveShowsContent) {
      if (cursor !== null) backToLive();
      return;
    }
    if (index === cursor) return;
    cursor = index;
    buildPast();
  }

  function lookBackKey(event: KeyboardEvent) {
    if (
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      shareOpen ||
      !showLookBack
    )
      return;
    const target = event.target;
    if (
      target instanceof Element &&
      target.closest(
        'input, textarea, select, [contenteditable], dialog, [role="dialog"], .display-control, [data-audience-scroll], .decision-viewport, iframe'
      )
    )
      return;
    if (event.key === 'ArrowLeft' && backTarget >= 0) go(backTarget);
    else if (event.key === 'ArrowRight' && forwardTarget < count) go(forwardTarget);
    else if (event.key === 'Escape' && cursor !== null) backToLive();
    else return;
    event.preventDefault();
  }

  function displayChanged(nextFit: 'slide' | 'width' | 'manual', percentage: number) {
    if (shown?.kind === 'decision') {
      decisionPercentage = Math.max(100, Math.min(200, percentage));
      return;
    }
    fit = nextFit;
    manualPercentage = Math.max(25, Math.min(400, percentage));
  }

  $effect(() => {
    const element = viewport;
    if (!element) return;
    const measure = () => {
      viewportWidth = element.clientWidth;
      viewportHeight = element.clientHeight;
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  });

  onMount(() => {
    // The isolated Audience page does not use the shared app layout.
    installPassiveDiagnosticListeners();
    let started = false;
    const handoff = window as Window & { __cynarioAudienceFragment?: unknown };
    const fragment = handoff.__cynarioAudienceFragment;
    delete handoff.__cynarioAudienceFragment;
    origin = window.location.origin;
    const validatedInvite =
      typeof fragment === 'string' && fragment.length <= 512 ? parseAudienceInvite(fragment) : null;
    if (!validatedInvite) {
      missingInvite = true;
      return;
    }

    const createSession = services?.createSession ?? createAudienceViewerSession;
    const buildDocument = services?.buildDocument ?? buildAudienceSlideDocument;
    pastBuilder = buildDocument;
    let disposed = false;
    let unsubscribe: (() => void) | undefined;
    let session: ReturnType<typeof createAudienceViewerSession>;
    try {
      session = createSession({ invite: validatedInvite });
    } catch {
      viewerState = { status: 'error', reason: 'connection-failed' };
      return;
    }

    function sameSlide(left: AudienceView, right: AudienceView): boolean {
      return (
        left.kind === 'slides' &&
        right.kind === 'slides' &&
        left.version === right.version &&
        left.sceneTitle === right.sceneTitle &&
        left.bodyHtml === right.bodyHtml &&
        left.theme === right.theme &&
        left.logicalWidthPx === right.logicalWidthPx &&
        left.logicalHeightPx === right.logicalHeightPx
      );
    }

    function remember(next: AudienceViewerState) {
      if (next.status === 'ended' || next.status === 'error') {
        clearLookBack();
        return;
      }
      if (next.status !== 'live') {
        lookBack = markLiveUnavailable(lookBack);
        return;
      }
      const before = cursor === null ? null : lookBack.entries[cursor];
      const record = recordSeenView(lookBack, next.view);
      // A visit changes even when history reuses an entry or evicts at its cap.
      // Builds of the same slide stay silent, matching the look-back policy.
      if (record.changed && next.view.kind !== 'unavailable') {
        liveVisit += 1;
        liveAnnouncement = `Live view ${liveVisit}: ${next.view.sceneTitle || 'Untitled scene'}`;
      } else if (next.view.kind === 'unavailable') {
        liveAnnouncement = '';
      }
      lookBack = record.history;
      if (cursor === null) return;
      cursor = Math.max(0, cursor - record.evicted);
      if (record.changed && record.history.liveIndex !== cursor) liveMoved = true;
      const after = record.history.entries[cursor];
      if (after !== before && after?.kind === 'slides') buildPast();
    }

    function receive(next: AudienceViewerState) {
      if (disposed) return;
      if (!started && next.status === 'live') {
        started = true;
        sessionStarted('audience');
      }
      remember(next);
      invite = next.status === 'ended' || next.status === 'error' ? null : session.getInvite();
      // A renewed proof changes the core lease, not an identical live slide document.
      // Never coalesce across a blank state, even when the next authored bytes match.
      if (
        viewerState.status === 'live' &&
        next.status === 'live' &&
        sameSlide(viewerState.view, next.view)
      ) {
        viewerState = next;
        return;
      }
      const generation = ++documentGeneration;
      documentHtml = null;
      documentFailed = false;
      viewerState = next;
      if (next.status !== 'live' || next.view.kind !== 'slides') return;
      void buildDocument(next.view)
        .then((html) => {
          if (!disposed && generation === documentGeneration) documentHtml = html;
        })
        .catch(() => {
          if (!disposed && generation === documentGeneration) documentFailed = true;
        });
    }

    function dispose() {
      if (disposed) return;
      disposed = true;
      documentGeneration += 1;
      documentHtml = null;
      clearLookBack();
      viewerState = { status: 'ended' };
      invite = null;
      shareOpen = false;
      unsubscribe?.();
      void session.dispose().catch(() => {});
    }

    unsubscribe = session.subscribe(receive);
    // Opening a validated participant invite is the join intent; exactly one join.
    void session.join().catch(() => {
      if (!disposed) receive({ status: 'error', reason: 'connection-failed' });
    });
    window.addEventListener('pagehide', dispose);
    return () => {
      window.removeEventListener('pagehide', dispose);
      dispose();
    };
  });
</script>

{#snippet stage(v: SeenView, html: string | null, failed: boolean, past: boolean)}
  {#if v.kind === 'slides'}
    <h2 class="scene-title">{v.sceneTitle}</h2>
    {#if failed}
      <p class="empty-state" role="status">
        {past
          ? 'This earlier view could not be displayed safely. Use Back to live to return.'
          : 'This view could not be displayed safely. Wait for the next confirmed view or ask the facilitator to check the participant window.'}
      </p>
    {:else}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex (The read-only slide scroll region needs keyboard focus.) -->
      <div
        bind:this={viewport}
        class="slide-viewport"
        tabindex="0"
        role="region"
        aria-label={past
          ? 'Earlier slide, independently scrollable'
          : 'Current slide, independently scrollable'}
        data-audience-scroll
      >
        {#if html}
          <div
            class="slide-space"
            style:width={`${v.logicalWidthPx * scale}px`}
            style:height={`${v.logicalHeightPx * scale}px`}
          >
            <iframe
              title={past ? `Earlier slide: ${v.sceneTitle}` : `Current slide: ${v.sceneTitle}`}
              srcdoc={html}
              sandbox="allow-scripts"
              referrerpolicy="no-referrer"
              width={v.logicalWidthPx}
              height={v.logicalHeightPx}
              style:width={`${v.logicalWidthPx}px`}
              style:height={`${v.logicalHeightPx}px`}
              style:transform={`scale(${scale})`}
            ></iframe>
          </div>
        {:else}
          <p role="status">
            {past ? 'Preparing the earlier slide…' : 'Preparing the current slide…'}
          </p>
        {/if}
      </div>
    {/if}
  {:else}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex (The read-only Decision scroll region needs keyboard focus.) -->
    <div
      class="decision-viewport"
      tabindex="0"
      role="region"
      aria-label={past
        ? 'Earlier Decision, independently scrollable'
        : 'Current Decision, independently scrollable'}
    >
      <article class="decision-view" style:font-size={`${decisionPercentage}%`}>
        <h2>{v.sceneTitle}</h2>
        <div class="decision-body">{@html v.bodyHtml}</div>
        {#if v.choices.length}
          <h3>Displayed choices</h3>
          <p>
            These are labels, not controls. Availability describes the Scenario's choices, not
            permission for viewers to act.
          </p>
          {#if past}
            <p class="past-note">
              Shown for reference. This view does not receive which choice was taken.
            </p>
          {/if}
          <ul class="decision-choices" class:past>
            {#each v.choices as choice}
              <li>
                <span>{choice.label}</span><span class="choice-availability"
                  >{choice.availability === 'available'
                    ? 'Available in Scenario'
                    : 'Unavailable in Scenario'}</span
                >
              </li>
            {/each}
          </ul>
        {/if}
      </article>
    </div>
  {/if}
{/snippet}

<svelte:window onkeydown={lookBackKey} />

<div class="audience-viewer">
  <p class="participation-note" data-audience-pilot>
    Trusted-group pilot. Share only with people you trust; recipients can reshare the link. Anyone
    holding it could deliberately overwhelm browsers and interrupt the session.
  </p>
  <header class="viewer-header">
    <div>
      <h1>Participant view</h1>
      <p role="status" aria-live="polite">{statusCopy}</p>
      <p class="sr-only" role="status" aria-live="polite" aria-atomic="true" data-live-view>
        {cursor === null && viewerState.status === 'live' ? liveAnnouncement : ''}
      </p>
    </div>
    <div class="viewer-actions">
      <AudienceDisplayControls
        kind={shown?.kind === 'decision' ? 'decision' : 'slides'}
        {fit}
        percentage={shown?.kind === 'decision' ? decisionPercentage : scale * 100}
        disabled={!shown || shown.kind === 'unavailable'}
        onchange={displayChanged}
      />
      <button type="button" disabled={!invite} onclick={() => (shareOpen = true)}
        >Share participant link</button
      >
    </div>
  </header>
  <p class="participation-note">
    Read-only view. The facilitator controls navigation. You can look back at slides already shown
    on this device. Anyone with the participant link can view and reshare it.
  </p>

  <p class="participation-note">
    Recipients can copy and retain what they see; ending a link cannot recall copies. Peers and
    connection-service operators may see connection metadata. This is not anonymous sharing.
  </p>

  <main>
    {#if missingInvite}
      <section class="empty-state">
        <h2>Open your participant link again</h2>
        <p>
          Ask the facilitator for the complete participant link or scan its QR code. The link is
          removed from this page's address for this visit; reloading requires reopening it.
        </p>
      </section>
    {:else if pastEntry}
      {@render stage(pastEntry, pastHtml, pastFailed, true)}
    {:else if viewerState.status === 'live' && view}
      {#if view.kind !== 'unavailable'}
        {@render stage(view, documentHtml, documentFailed, false)}
      {:else}
        <section class="empty-state" role="status">
          <h2>Current view unavailable</h2>
          <p>
            {view.reason === 'pending'
              ? 'Waiting for the participant window to confirm the current view.'
              : view.reason === 'oversized'
                ? 'The current view exceeds the participant sharing limit.'
                : 'This current view is not supported for remote display.'}
          </p>
        </section>
      {/if}
    {:else}
      <section class="empty-state">
        <h2>{statusCopy}</h2>
        <p>
          {viewerState.status === 'ended' || viewerState.status === 'error'
            ? 'Ask the facilitator for the current participant link and reopen it to try again.'
            : 'Keep this page open while a fresh connection is confirmed.'}
        </p>
      </section>
    {/if}
  </main>

  {#if showLookBack}
    <nav class="look-back" aria-label="Slides you have seen" data-audience-look-back>
      <button
        bind:this={earlierButton}
        type="button"
        aria-label="Earlier slide"
        title="Earlier slide"
        disabled={backTarget < 0}
        onclick={() => go(backTarget)}
        ><svg
          width="16"
          height="16"
          viewBox="0 0 16 16"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"><path d="m11 3-6 5 6 5" /></svg
        ></button
      >
      <span class="look-back-position" aria-hidden="true">{visiblePosition}</span>
      <button
        type="button"
        aria-label="Later slide"
        title="Later slide"
        disabled={forwardTarget >= count}
        onclick={() => go(forwardTarget)}
        ><svg
          width="16"
          height="16"
          viewBox="0 0 16 16"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"><path d="m5 3 6 5-6 5" /></svg
        ></button
      >
      <span class="sr-only" role="status" aria-live="polite">{lookBackCaption}</span>
      {#if cursor !== null}
        <button type="button" class="back-to-live" onclick={backToLive}
          >{#if liveMoved}<span class="live-dot" aria-hidden="true"></span>{/if}Back to live</button
        >
        {#if liveMoved}<span class="sr-only">Live moved on</span>{/if}
      {/if}
    </nav>
  {/if}

  <AudienceSharePanel
    open={shareOpen}
    mode="viewer"
    {invite}
    {origin}
    onclose={() => (shareOpen = false)}
  />
</div>

<style>
  .audience-viewer {
    min-width: 0;
    max-width: 100%;
    padding: 1rem;
  }
  .viewer-header,
  .viewer-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 0.75rem;
    justify-content: space-between;
  }
  .viewer-header > div,
  .viewer-actions {
    min-width: 0;
  }
  .viewer-actions {
    justify-content: flex-start;
  }
  h1 {
    font-size: 1.125rem;
    margin: 0;
  }
  h2 {
    font-size: 1.25rem;
    margin: 0 0 0.75rem;
    overflow-wrap: anywhere;
  }
  p {
    line-height: 1.5;
    margin: 0.5rem 0;
  }
  .viewer-header p,
  .participation-note {
    font-size: 0.875rem;
  }
  .participation-note {
    margin: 0.75rem 0 1rem;
  }
  button {
    min-width: 44px;
    min-height: 44px;
    padding: 0.5rem 0.75rem;
    background: rgb(var(--surface));
    color: inherit;
    border: 1px solid rgb(var(--border));
    border-radius: 0.5rem;
    cursor: pointer;
  }
  button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  button:focus-visible,
  [tabindex='0']:focus-visible {
    outline: 2px solid rgb(var(--accent));
    outline-offset: 2px;
  }
  main {
    min-width: 0;
  }
  /* Quiet like the Player's slide controls: borderless steps, muted text, one row. */
  .look-back {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem;
    margin: 0.25rem 0 0;
    color: rgb(var(--fg-muted));
    font-size: 0.875rem;
  }
  .look-back button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.375rem;
    min-width: 44px;
    min-height: 44px;
    padding: 0 0.5rem;
    border: 0;
    background: transparent;
    color: inherit;
  }
  .look-back button:hover:not(:disabled) {
    background: rgb(var(--surface-2));
    color: rgb(var(--fg));
  }
  .look-back button:disabled {
    opacity: 0.35;
  }
  .look-back-position {
    font-variant-numeric: tabular-nums;
    padding: 0 0.125rem;
  }
  .look-back .back-to-live {
    margin-left: 0.25rem;
    text-decoration: underline;
    text-underline-offset: 3px;
    text-decoration-color: rgb(var(--border));
  }
  .live-dot {
    width: 0.5rem;
    height: 0.5rem;
    border-radius: 50%;
    background: rgb(var(--accent));
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }
  .decision-choices.past li {
    opacity: 0.55;
  }
  .past-note {
    color: rgb(var(--fg-muted));
    font-size: 0.875em;
  }
  .empty-state {
    padding: 1rem;
    border: 1px solid rgb(var(--border));
    border-radius: 0.75rem;
  }
  .scene-title {
    font-size: 1rem;
  }
  .slide-viewport {
    width: 100%;
    height: max(16rem, calc(100dvh - 14rem));
    overflow: auto;
    border: 1px solid rgb(var(--border));
    background: rgb(var(--surface-2));
  }
  .slide-space {
    position: relative;
    contain: size layout;
  }
  iframe {
    display: block;
    position: absolute;
    inset: 0 auto auto 0;
    border: 0;
    transform-origin: top left;
  }
  .decision-viewport {
    overflow: auto;
    max-width: 100%;
  }
  .decision-view {
    width: 100%;
    max-width: 70rem;
    margin: 0 auto;
    min-width: 0;
    padding: 1rem;
    box-sizing: border-box;
    overflow-wrap: anywhere;
  }
  .decision-view h2 {
    font-size: 1.25em;
  }
  .decision-view h3 {
    font-size: 1.125em;
  }
  .decision-body {
    overflow-wrap: anywhere;
    line-height: 1.6;
  }
  .decision-body :global(pre),
  .decision-body :global(table) {
    display: block;
    max-width: 100%;
    overflow: auto;
  }
  .decision-body :global(h1) {
    font-size: 1.5em;
  }
  .decision-body :global(h2) {
    font-size: 1.25em;
  }
  .decision-body :global(h3) {
    font-size: 1.125em;
  }
  .decision-body :global(p) {
    margin: 0.75rem 0;
  }
  .decision-body :global(ul),
  .decision-body :global(ol) {
    padding-left: 1.5rem;
  }
  .decision-choices {
    display: grid;
    gap: 0.75rem;
    padding: 0;
    list-style: none;
  }
  .decision-choices li {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
    justify-content: space-between;
    border: 1px solid rgb(var(--border));
    border-radius: 0.5rem;
    padding: 0.75rem;
    overflow-wrap: anywhere;
  }
  .choice-availability {
    font-size: 0.875em;
  }
  @media (max-width: 30rem) {
    .audience-viewer {
      padding: 0.75rem;
    }
    .viewer-actions {
      width: 100%;
    }
  }
  @media (max-height: 30rem) {
    .slide-viewport {
      height: 18rem;
    }
  }
</style>
