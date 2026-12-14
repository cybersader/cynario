<script lang="ts">
  import { sanitizePresentationFormattingHtml } from '@/lib/presentation/semanticPreview';
  import type { PresenterDisplayProjection } from '@/lib/presentation/presenterDisplay';
  import {
    PRESENTER_PROTOCOL_MAX_PREVIEW_HTML_BYTES,
    isPlayerConfirmedProjection,
    type PlayerConfirmedProjection,
    type SlidesModeAdapterUnavailableReason,
  } from '@/lib/presentation/presenterProtocol';

  type ProjectionConnection =
    | 'connecting'
    | 'connected'
    | 'reconnecting'
    | 'heartbeat-lost'
    | 'closed'
    | 'navigated-away'
    | 'protocol-error';

  interface Props {
    projection: PlayerConfirmedProjection | null;
    pending?: boolean;
    connection?: ProjectionConnection;
    failure?: string | null;
    displayPresentation?: PresenterDisplayProjection | null;
  }

  let {
    projection,
    pending = false,
    connection = 'connected',
    failure = null,
    displayPresentation = null,
  }: Props = $props();

  const confirmed = $derived(
    projection !== null && isPlayerConfirmedProjection(projection) ? projection : null
  );
  const slidesAdapter = $derived(
    confirmed?.modeAdapter?.mode === 'slides' ? confirmed.modeAdapter : null
  );
  const safeBody = $derived(
    confirmed?.renderedBodyHtml === null || confirmed?.renderedBodyHtml === undefined
      ? ''
      : sanitizePresentationFormattingHtml(confirmed.renderedBodyHtml)
  );
  const safeCurrentSlide = $derived(
    slidesAdapter?.status === 'available'
      ? sanitizePresentationFormattingHtml(
          slidesAdapter.currentPreviewHtml,
          PRESENTER_PROTOCOL_MAX_PREVIEW_HTML_BYTES
        )
      : ''
  );
  const safeNextSlide = $derived(
    slidesAdapter?.status === 'available' && slidesAdapter.nextPreviewHtml !== null
      ? sanitizePresentationFormattingHtml(
          slidesAdapter.nextPreviewHtml,
          PRESENTER_PROTOCOL_MAX_PREVIEW_HTML_BYTES
        )
      : ''
  );
  const connectionNotice = $derived(connectionText(connection));
  const specializedNotice = $derived(
    confirmed?.specializedMode && confirmed.specializedMode !== 'slides'
      ? specializedModeText(confirmed.specializedMode)
      : null
  );

  function slidesUnavailableText(reason: SlidesModeAdapterUnavailableReason): string {
    switch (reason) {
      case 'empty-deck':
        return 'This Slides Scene has no renderable surfaces.';
      case 'invalid-position':
        return 'The confirmed slide position is unavailable for this exact Scenario revision.';
      case 'visible-non-button-output':
        return 'This Slides Scene uses a visible non-button exit that Presenter does not support.';
      case 'multiple-visible-buttons':
        return 'This Slides Scene has multiple visible exits. Presenter requires zero or one.';
    }
  }

  function specializedModeText(
    mode: NonNullable<PlayerConfirmedProjection['specializedMode']>
  ): string {
    switch (mode) {
      case 'slides':
        return 'Slides mode is active in the participant window.';
      case 'image':
        return 'Image mode is active in the participant window.';
      case 'video':
        return 'Video mode is active in the participant window.';
      case 'quiz':
        return 'Quiz mode is active in the participant window.';
      case 'custom':
        return 'Custom mode is active in the participant window.';
    }
  }

  function connectionText(value: ProjectionConnection): string | null {
    switch (value) {
      case 'connected':
        return null;
      case 'connecting':
        return 'Connecting: showing the last confirmed participant view.';
      case 'reconnecting':
        return 'Reconnecting: showing the last confirmed participant view.';
      case 'heartbeat-lost':
        return 'Participant heartbeat lost: showing the last confirmed view.';
      case 'closed':
        return 'Participant window closed: showing the last confirmed view.';
      case 'navigated-away':
        return 'Participant navigated away: showing the last confirmed view.';
      case 'protocol-error':
        return 'Participant connection error: showing the last confirmed view.';
    }
  }
</script>

<section class="border-border bg-surface min-w-0 max-w-full overflow-hidden rounded-xl border">
  <div
    class="border-border flex min-w-0 flex-wrap items-start justify-between gap-3 border-b px-5 py-4"
  >
    <div class="min-w-0">
      <p class="text-muted text-xs font-semibold tracking-wide uppercase">
        Confirmed participant view
      </p>
      <h2 class="mt-1 break-words text-xl font-semibold">
        {confirmed?.renderedTitle ?? 'Participant view unavailable'}
      </h2>
    </div>

    {#if confirmed}
      <p class="text-muted text-sm font-medium" aria-label="Scenario status">
        {confirmed.completion.complete ? 'Complete' : 'In progress'}
      </p>
    {/if}
  </div>

  {#if pending || connectionNotice || failure}
    <div class="border-border bg-surface-2 space-y-1 border-b px-5 py-3 text-sm" aria-live="polite">
      {#if pending}
        <p>Command pending: showing the last confirmed participant view.</p>
      {/if}
      {#if connectionNotice}
        <p>{connectionNotice}</p>
      {/if}
      {#if failure}
        <p class="text-danger">{failure} The last confirmed participant view remains below.</p>
      {/if}
    </div>
  {/if}

  {#if confirmed}
    <div class="min-w-0 max-w-full px-5 py-5">
      {#if slidesAdapter?.status === 'available'}
        <div class="grid min-w-0 gap-3" data-confirmed-slides-previews>
          <section
            class="border-accent/50 bg-surface-2 min-w-0 rounded-lg border px-4 py-4"
            data-current-slide-preview
          >
            <div class="flex flex-wrap items-baseline justify-between gap-2">
              <h3 class="font-semibold">Current slide</h3>
              <p class="text-muted text-xs font-medium">
                Slide {slidesAdapter.ordinal} of {slidesAdapter.total}, H{slidesAdapter.position
                  .horizontal + 1} / V{slidesAdapter.position.vertical + 1}
              </p>
            </div>
            {#if safeCurrentSlide}
              <div
                class="projection-body presenter-display-surface slide-preview mt-3 min-w-0 max-w-full overflow-x-auto break-words"
                style={displayPresentation?.style}
                data-presenter-display-surface="current-slide"
                data-presentation-width={displayPresentation?.width}
                data-presentation-density={displayPresentation?.density}
              >
                {@html safeCurrentSlide}
              </div>
            {:else}
              <p class="text-muted mt-3 text-sm italic">This slide has no visible body content.</p>
            {/if}
          </section>

          {#if slidesAdapter.next !== null && slidesAdapter.nextPreviewHtml !== null}
            <details
              class="border-border bg-surface min-w-0 rounded-lg border px-4 py-2"
              data-next-slide-preview
            >
              <summary class="cursor-pointer text-sm font-semibold">
                {slidesAdapter.next.step ? 'Next step' : 'Next slide'}
                <span class="text-muted ml-2 text-xs font-medium">
                  H{slidesAdapter.next.horizontal + 1} / V{slidesAdapter.next.vertical + 1}
                </span>
              </summary>
              {#if safeNextSlide}
                <div
                  class="projection-body presenter-display-surface slide-preview mt-3 min-w-0 max-w-full overflow-x-auto break-words"
                  style={displayPresentation?.style}
                  data-presenter-display-surface="next-slide"
                  data-presentation-width={displayPresentation?.width}
                  data-presentation-density={displayPresentation?.density}
                >
                  {@html safeNextSlide}
                </div>
              {:else}
                <p class="text-muted mt-3 text-sm italic">
                  This slide has no visible body content.
                </p>
              {/if}
            </details>
          {/if}
        </div>
        <p class="text-muted mt-3 text-xs">
          Current and Next preserve participant-confirmed safe text and formatting. Media is
          intentionally omitted. The authored collection below is a static overview.
        </p>
      {:else if slidesAdapter?.status === 'unavailable'}
        <div class="border-warning/40 bg-warning/5 rounded-lg border px-4 py-5" role="status">
          <p class="font-medium">Slides Presenter controls are unavailable.</p>
          <p class="text-muted mt-1 text-sm">{slidesUnavailableText(slidesAdapter.reason)}</p>
          <p class="text-muted mt-2 text-sm">
            The confirmed participant slide remains visible in the participant window.
          </p>
        </div>
      {:else if specializedNotice}
        <div class="border-border bg-surface-2 rounded-lg border px-4 py-5" role="status">
          <p class="font-medium">{specializedNotice}</p>
          <p class="text-muted mt-1 text-sm">
            The presenter projection does not duplicate the specialized participant surface.
          </p>
        </div>
      {:else}
        <div
          class="projection-body presenter-display-surface min-w-0 max-w-full overflow-x-auto break-words"
          style={displayPresentation?.style}
          data-presenter-display-surface="decision-body"
          data-presentation-width={displayPresentation?.width}
          data-presentation-density={displayPresentation?.density}
        >
          {@html safeBody}
        </div>
      {/if}
    </div>
  {:else}
    <div class="px-5 py-8">
      <p class="text-muted text-sm">No validated participant projection is available.</p>
    </div>
  {/if}
</section>

<style>
  summary {
    min-height: 2.75rem;
    align-content: center;
  }

  summary:focus-visible {
    outline: 3px solid rgb(var(--accent) / 0.35);
    outline-offset: 2px;
  }

  .projection-body {
    overflow-wrap: anywhere;
  }

  .presenter-display-surface {
    width: 100%;
    max-width: var(--cy-presentation-track-max, 100%);
    margin-inline: auto;
    padding-block: var(--cy-presentation-track-pad-block, 0);
  }

  .projection-body :global(h1),
  .projection-body :global(h2),
  .projection-body :global(h3),
  .projection-body :global(h4),
  .projection-body :global(h5),
  .projection-body :global(h6) {
    margin: 1.25rem 0 0.625rem;
    font-weight: 650;
    line-height: 1.25;
  }

  .projection-body :global(p),
  .projection-body :global(ul),
  .projection-body :global(ol),
  .projection-body :global(blockquote),
  .projection-body :global(pre),
  .projection-body :global(table) {
    margin-bottom: var(--cy-presentation-section-gap, 1rem);
  }

  .projection-body :global(ul),
  .projection-body :global(ol) {
    padding-left: 1.5rem;
  }

  .projection-body :global(ul) {
    list-style: disc;
  }

  .projection-body :global(ol) {
    list-style: decimal;
  }

  .projection-body :global(blockquote) {
    border-left: 3px solid rgb(var(--border));
    padding-left: 0.875rem;
    color: rgb(var(--fg-muted));
  }

  .projection-body :global(pre),
  .projection-body :global(table) {
    display: block;
    max-width: 100%;
    overflow-x: auto;
  }

  .projection-body :global(pre),
  .projection-body :global(code) {
    font-family: 'JetBrains Mono', 'Fira Code', monospace;
  }

  .projection-body :global(pre) {
    border-radius: 0.5rem;
    background: rgb(var(--surface-2));
    padding: 0.875rem;
  }

  .projection-body :global(th) {
    overflow-wrap: normal;
    word-break: normal;
  }

  .projection-body :global(th),
  .projection-body :global(td) {
    border: 1px solid rgb(var(--border));
    padding: 0.5rem 0.75rem;
    text-align: left;
  }
</style>
