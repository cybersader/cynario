<script lang="ts">
  import RunNarrativeMap from './RunNarrativeMap.svelte';
  import RunSceneAppendix from './RunSceneAppendix.svelte';
  import type { SceneAppendixMode } from './SceneAppendixOptions.svelte';

  import {
    containsGraphicSource,
    renderStaticReportSource,
  } from '@/lib/runExport/staticReportVisual';
  import Label from './ReviewDisclosureLabel.svelte';
  import Icon from './RunReviewIcon.svelte';
  import { onMount, tick } from 'svelte';
  import {
    AUDIT_REPORT_ARTIFACT_LABELS,
    auditReportAudienceLabel,
    auditReportBasisText,
    auditReportChoiceText,
    auditReportHidesChoice,
    auditReportEndingText,
    auditReportWithheldText,
    presentationAuditReportBasename,
    type AuditReport,
    type AuditReportVisit,
    type AuditReportContent,
    type AuditReportText,
  } from '@/lib/presentation/presentationAuditReport';
  import { printWithTitle } from '@/lib/runExport/printWithTitle';

  /**
   * Printable audit report. Visuals are reconstructed locally using the static display allowlist.
   * Unavailable historical content is not reconstructed from other scenarios.
   */
  let {
    report,
    onclose,
    onprint,
    ondownload,
    review = false,
    focusOnOpen = !review,
    checkpointUnavailable = false,
    incomplete = false,
    mapEnabled = false,
    appendixMode = 'off',
    forPrint = false,
  }: {
    report: AuditReport;
    onclose: () => void;
    onprint?: () => void;
    ondownload?: () => void;
    review?: boolean;
    focusOnOpen?: boolean;
    checkpointUnavailable?: boolean;
    incomplete?: boolean;
    mapEnabled?: boolean;
    appendixMode?: SceneAppendixMode;
    forPrint?: boolean;
  } = $props();
  const local = (value: string | null) =>
    value
      ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
      : 'Not recorded';
  let heading: HTMLHeadingElement | undefined = $state();
  let showDetails = $state(false);
  const full = $derived(report.audience === 'full-facilitator');

  let debriefOpen = $state(true);
  let sourceOpen = $state(false);
  // Ordinals and overrides live only in this mounted report, never in storage or in evidence.
  let overrides = $state<Record<number, boolean>>({});
  let bulk = $state<boolean | null>(null);
  function expanded(index: number) {
    const ending = report.summary.ending;
    return (
      overrides[index] ??
      bulk ??
      (report.visits.length <= 4 ||
        index === 0 ||
        ('visit' in ending && report.visits[index].visit === ending.visit))
    );
  }
  function setAll(value: boolean) {
    overrides = {};
    bulk = value;
  }
  function jump(index: number) {
    overrides[index] = true;
    void tick().then(() => document.getElementById(`visit-toggle-${index}`)?.focus());
  }
  onMount(() => {
    if (focusOnOpen) void tick().then(() => heading?.focus({ preventScroll: false }));
  });

  function outcome(visit: AuditReportVisit) {
    if (!auditReportHidesChoice(visit) && visit.choice.status === 'recorded') {
      const { label, standing } = visit.choice;
      return {
        icon: 'choice',
        text:
          (label.status === 'withheld' || !label.text ? 'Choice recorded' : label.text) +
          (standing ? '' : ', later undone'),
      } as const;
    }
    if (visit.terminal) return { icon: 'ending', text: 'Ending' } as const;
    if (auditReportHidesChoice(visit)) return { icon: 'visits', text: 'Slides shown' } as const;
    return { icon: 'warning', text: 'Choice not established' } as const;
  }
  function print(): void {
    try {
      // Save as PDF suggests the same run-derived name as the Markdown download.
      printWithTitle(presentationAuditReportBasename(report));
    } catch {
      /* Printing unavailable; the report remains readable on screen. */
    }
  }
  function duration(ms: number): string {
    const seconds = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    return `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
  }
</script>

{#snippet inline(value: AuditReportText)}
  {#if value.status === 'withheld'}<em class="withheld"
      >[withheld: {auditReportWithheldText(value.reason)}]</em
    >{:else}{value.text}{#if value.status === 'reconstructed'}
      <em class="basis-inline">(reconstructed from saved state)</em>{/if}{/if}
{/snippet}

{#snippet authored(text: string)}
  {#if containsGraphicSource(text)}<div class="static-report-visual">
      {@html renderStaticReportSource(text)}
    </div>
  {:else}<pre class="authored">{text}</pre>{/if}
{/snippet}

{#snippet block(value: AuditReportContent, html: string | null = null)}
  {#if value.status === 'see-slides'}
    <p class="basis" data-audit-report-see-slides>Slides mode: see slides below.</p>
  {:else if value.status === 'withheld'}
    <p class="withheld">[Withheld: {auditReportWithheldText(value.reason)}.]</p>
  {:else}
    <p class="basis" data-audit-report-basis={value.status}>
      {auditReportBasisText(value.status)}
    </p>
    {#if html && !/&lt;svg\b|data:image\//i.test(html)}<div class="static-report-visual">
        {@html html}
      </div>
    {:else if value.status === 'authored' && value.text.trim()}{@render authored(value.text)}
    {:else if containsGraphicSource(value.text)}<p>Visual preview unavailable.</p>
    {:else if value.text.trim()}<pre class="authored">{value.text}</pre>{:else}<p>
        (No body text)
      </p>{/if}
  {/if}
{/snippet}

<article
  class="report"
  class:review
  class:compact={review && !showDetails}
  aria-labelledby="audit-report-heading"
  data-audit-report-view={report.audience}
>
  {#if review}
    <p class="kicker"><Icon name="review" size={16} /> Run review</p>
    <h1>{@render inline(report.summary.scenarioTitle)}</h1>
    <dl class="facts">
      <div>
        <dt><Icon name="calendar" size={16} /> Local time</dt>
        <dd>{local(report.summary.firstRecordedAt ?? report.evidence.selectedAt)}</dd>
      </div>
      <div>
        <dt><Icon name="ending" size={16} /> Ending</dt>
        <dd>
          {#if 'title' in report.summary.ending}{@render inline(report.summary.ending.title)}<small
              >{auditReportEndingText(report)}</small
            >{:else}{auditReportEndingText(report)}{/if}
        </dd>
      </div>
      <div>
        <dt><Icon name="visits" size={16} /> Scene visits</dt>
        <dd>{report.summary.sceneVisits}</dd>
      </div>
    </dl>
  {/if}
  <h2 id="audit-report-heading" tabindex="-1" bind:this={heading}>
    {#if review}<button
        type="button"
        class="section-toggle"
        aria-expanded={debriefOpen}
        aria-controls="debrief-content"
        onclick={() => {
          if (full) onclose();
          else debriefOpen = !debriefOpen;
        }}
      >
        <Label
          icon={full ? 'facilitator' : 'observer'}
          label={full ? 'Full facilitator report' : 'Observer-safe debrief'}
          hint={full ? 'Private (confirmed)' : 'Participant view'}
          open={debriefOpen}
        />
      </button>{:else}<Icon name={full ? 'facilitator' : 'observer'} />Presentation audit report ({auditReportAudienceLabel(
        report.audience
      )}){/if}
  </h2>
  {#if !review}<p class="scenario-title">
      Scenario name (metadata): {@render inline(report.summary.scenarioTitle)}
    </p>{/if}
  <p class={full ? 'banner protected' : 'banner'} data-audit-report-banner>
    {full
      ? 'Protected content. This full facilitator report can include facilitator notes, support documents and unshown branches that participants may never have seen.'
      : 'Only scenes and options established as shown. Private notes and saved answers are excluded.'}
  </p>
  <div class="report-actions" data-audit-report-controls>
    <button type="button" onclick={onprint ?? print} data-audit-report-print
      ><Icon name="print" size={17} />{review ? 'Print / PDF' : 'Print or save as PDF'}</button
    >
    {#if ondownload}<button type="button" onclick={ondownload} data-review-md
        ><Icon name="download" size={17} />Download Markdown</button
      >{/if}
    {#if !review}<button type="button" onclick={onclose} data-audit-report-close
        >Close report</button
      >{/if}
  </div>
  <div id="debrief-content">
    {#if !review || debriefOpen || forPrint}
      <section aria-labelledby="audit-report-visits">
        <div class="visit-tools">
          <h3 id="audit-report-visits">
            Scene visits {#if review}<span class="count">{report.visits.length}</span>{/if}
          </h3>
          {#if review && report.visits.length}<div class="bulk">
              <button type="button" onclick={() => setAll(true)}>Expand all</button><span
                aria-hidden="true">/</span
              ><button type="button" onclick={() => setAll(false)}>Collapse all</button>
            </div>{/if}
        </div>
        {#if review && report.visits.length > 4 && report.visits.length <= 16}<nav
            class="path"
            aria-label="Path at a glance"
          >
            <span><Icon name="visits" size={15} /> Path at a glance</span
            >{#each report.visits as visit, i (visit.visit)}{@const number = String(
                visit.visit
              ).padStart(2, '0')}<button
                aria-label={`Jump to visit ${number}`}
                onclick={() => jump(i)}
                >{number}{#if visit.terminal}<Icon name="ending" size={13} />{/if}</button
              >{#if i < report.visits.length - 1}<Icon name="next" size={11} />{/if}{/each}
          </nav>{/if}
        {#if incomplete || checkpointUnavailable}<aside class="record-warning">
            <Icon name="warning" size={17} />
            <div>
              {#if incomplete}<p>
                  The recorded history is marked incomplete. Later visits may not have survived.
                </p>{/if}{#if checkpointUnavailable}<p>
                  No validated checkpoint is available. A later scene does not establish which
                  option was selected.
                </p>{/if}
            </div>
          </aside>{/if}
        {#if !report.visits.length}<p>No recorded Scene visits.</p>{/if}
        <ol class="visits">
          {#each report.visits as visit, visitIndex (`${visitIndex}:${visit.visit}`)}
            {@const result = outcome(visit)}
            <li data-audit-report-visit={visit.sceneId}>
              <span class="marker" aria-hidden="true">{String(visit.visit).padStart(2, '0')}</span>
              {#snippet title()}Visit {visit.visit}: {#if visit.title.status === 'withheld'}Title
                  withheld{:else}{visit.title.text}{/if}{/snippet}
              {#if review}
                <div class="visit-header">
                  <h4>
                    <button
                      class="visit-toggle"
                      id={`visit-toggle-${visitIndex}`}
                      aria-controls={`visit-content-${visitIndex}`}
                      aria-expanded={expanded(visitIndex)}
                      onclick={() => (overrides[visitIndex] = !expanded(visitIndex))}
                      >{@render title()}</button
                    >
                  </h4>
                  <time class="visit-time" datetime={visit.firstRecordedAt}
                    >{new Date(visit.firstRecordedAt).toLocaleTimeString(undefined, {
                      hour: 'numeric',
                      minute: '2-digit',
                    })}</time
                  >
                  <span class="chip" class:unknown={result.icon === 'warning'}
                    ><Icon name={result.icon} size={14} /><span>{result.text}</span></span
                  ><span class="row-caret" class:opened={expanded(visitIndex)}
                    ><Icon name="next" size={14} /></span
                  >
                </div>{:else}<h4>
                  Visit {visit.visit}: {#if visit.title.status === 'withheld'}Title withheld{:else}{@render inline(
                      visit.title
                    )}{/if}
                </h4>{/if}
              <div id={`visit-content-${visitIndex}`}>
                {#if !review || expanded(visitIndex) || forPrint}
                  {#if review && visit.title.status === 'reconstructed'}<p class="basis">
                      Title reconstructed from saved state.
                    </p>{/if}
                  {#if visit.title.status === 'withheld'}<p class="withheld">
                      Reason: {auditReportWithheldText(visit.title.reason)}.
                    </p>{/if}
                  {#if review && forPrint}<p class="meta">
                      {new Date(visit.firstRecordedAt).toLocaleTimeString(undefined, {
                        hour: 'numeric',
                        minute: '2-digit',
                      })} local{#if visit.terminal},
                        <strong><Icon name="ending" size={14} /> Ending scene</strong>{/if}
                    </p>{:else if !review}<p class="meta">
                      Scene <code>{visit.sceneId}</code>{visit.sceneVisit > 1
                        ? `, revisit (visit ${visit.sceneVisit} to this Scene)`
                        : ''}, recorded {visit.firstRecordedAt} to {visit.lastRecordedAt} ({visit.eventCount}
                      events), Mode {visit.sceneMode ?? 'not recorded'}, Ending Scene: {visit.terminal ===
                      null
                        ? 'not established'
                        : visit.terminal
                          ? 'yes'
                          : 'no'}
                    </p>
                  {/if}
                  {#if visit.sceneMode === 'slides' && visit.content.status !== 'withheld'}
                    <p class="basis">
                      {visit.slides.length
                        ? 'Recorded slide positions are listed below.'
                        : 'No slide positions were recorded.'}
                    </p>
                  {:else}{@render block(visit.content, visit.contentHtml)}{/if}
                  {#each visit.slides as slide, index (index)}
                    <h5>
                      Slide shown (H{slide.horizontal + 1} / V{slide.vertical + 1}{slide.step
                        ? `, step ${slide.step + 1}`
                        : ''}) at {slide.recordedAt}
                    </h5>
                    {#if slide.visualHtml}{@render block(slide.content, slide.visualHtml)}
                    {:else if slide.content.status === 'authored'}<p>
                        Slide preview unavailable for this recorded position.
                      </p>
                    {:else}{@render block(slide.content)}{/if}
                  {/each}
                  {#if visit.options}
                    <h5>Options displayed</h5>
                    {#if !visit.options.length}<p>No options were displayed.</p>{/if}
                    <ul>
                      {#each visit.options as option, optionIndex (`${optionIndex}:${option.outputId}`)}
                        <li>
                          {@render inline(option.label)}{option.enabled
                            ? ''
                            : ' (disabled)'}{#if option.chosen}{#if visit.choice.status === 'recorded' && !visit.choice.standing}
                              (chosen, later undone){:else}
                              (<strong>chosen</strong>){/if}{/if}
                        </li>
                      {/each}
                    </ul>
                  {/if}
                  {#if !auditReportHidesChoice(visit)}
                    <p
                      data-audit-report-choice={visit.choice.status}
                      data-audit-report-choice-standing={visit.choice.status === 'recorded'
                        ? String(visit.choice.standing)
                        : undefined}
                    >
                      <Icon
                        name={visit.choice.status === 'recorded'
                          ? 'choice'
                          : visit.choice.status === 'none'
                            ? 'ending'
                            : 'warning'}
                        size={16}
                      /><strong>Choice:</strong>
                      {auditReportChoiceText(visit.choice)}{#if visit.choice.status === 'recorded'}
                        ({@render inline(visit.choice.label)}){/if}
                    </p>
                  {/if}
                  {#if visit.facilitator}
                    <div class="facilitator" data-audit-report-facilitator>
                      <h5>Facilitator detail (authored; not shown to participants)</h5>
                      {#if visit.facilitator.perspectiveContext}<p>
                          <strong>Perspective context</strong>
                        </p>
                        {@render authored(visit.facilitator.perspectiveContext)}{/if}
                      {#if visit.facilitator.presenterNotes}<p><strong>Presenter notes</strong></p>
                        {@render authored(visit.facilitator.presenterNotes)}{/if}
                      {#if visit.facilitator.aiGuidance}<p><strong>AI guidance</strong></p>
                        {@render authored(visit.facilitator.aiGuidance)}{/if}
                      {#each visit.facilitator.slideNotes as note, index (index)}
                        <p><strong>Speaker note {index + 1}</strong></p>
                        {@render authored(note)}
                      {/each}
                      {#if visit.facilitator.authoredOptions.length}
                        <p><strong>Authored options</strong></p>
                        <ul>
                          {#each visit.facilitator.authoredOptions as option, optionIndex (`${optionIndex}:${option.outputId}`)}
                            <li>
                              {option.label ?? '(unlabelled)'} → {option.destinations.length
                                ? option.destinations.map((d) => d.title ?? d.sceneId).join(', ')
                                : 'no destination'} ({option.displayed
                                ? 'displayed'
                                : 'not recorded as displayed'}{option.chosen
                                ? visit.choice.status === 'recorded' && !visit.choice.standing
                                  ? ', chosen then undone'
                                  : ', chosen'
                                : ''})
                            </li>
                          {/each}
                        </ul>
                      {/if}
                      {#if visit.facilitator.savedValues}<p>
                          <strong>Saved answers and values for this step</strong>
                        </p>
                        <pre class="authored">{visit.facilitator.savedValues}</pre>{/if}
                    </div>
                  {/if}
                {/if}
              </div>
            </li>
          {/each}
        </ol>
      </section>

      {#if report.facilitator}
        <section aria-labelledby="audit-report-support" data-audit-report-support>
          <h3 id="audit-report-support">Support documents (authored)</h3>
          {#if !report.facilitator.supportDocuments.length}<p>None.</p>{/if}
          {#each report.facilitator.supportDocuments as doc, index (index)}
            <h4>{doc.title}</h4>
            {@render authored(doc.content)}
          {/each}
        </section>
      {/if}
    {/if}
  </div>
  <section aria-labelledby="audit-report-evidence">
    <h3 id="audit-report-evidence">
      {#if review}<button
          class="section-toggle"
          aria-controls="evidence-details"
          aria-expanded={sourceOpen}
          onclick={() => (sourceOpen = !sourceOpen)}
          ><Label
            icon="hash"
            label="Source and fingerprint"
            hint="SHA-256"
            open={sourceOpen}
          /></button
        >{:else}<Icon name="evidence" /> Source and fingerprint{/if}
    </h3>
    <div id="evidence-details" hidden={review && !sourceOpen && !forPrint}>
      <dl data-audit-report-evidence>
        <dt>Audit bundle file</dt>
        <dd><code>{report.evidence.bundleFilename}</code></dd>
        <dt><Icon name="hash" size={15} /> Bundle SHA-256 fingerprint</dt>
        <dd><code data-audit-report-digest>{report.evidence.bundleDigest}</code></dd>
        <dt>Bundle format</dt>
        <dd>
          <code>{report.evidence.bundleFormat}</code> ({report.evidence.bundleUtf8Bytes} bytes)
        </dd>
        <dt>Report format</dt>
        <dd><code>{report.format}</code></dd>
        <dt>Scenario id</dt>
        <dd><code>{report.evidence.scenarioId}</code></dd>
        <dt>Run id</dt>
        <dd><code>{report.evidence.runId}</code></dd>
        <dt>Run selected at</dt>
        <dd>{report.evidence.selectedAt ?? 'Not retained'}</dd>
        <dt>Captured at</dt>
        <dd>{report.evidence.capturedAt}</dd>
        <dt>Saved Scenario content</dt>
        <dd>{report.evidence.scenarioStatus}</dd>
      </dl>
      <p>
        The JSON audit bundle is the evidence. This report is a readable summary generated locally
        from the same capture. The fingerprint identifies the exact downloaded bytes, not the
        authenticity or completeness of the history.
      </p>
    </div>
  </section>

  {#if review}<button
      class="more"
      aria-expanded={showDetails}
      onclick={() => (showDetails = !showDetails)}
      ><Icon name="visits" size={16} />{showDetails ? 'Hide' : 'Show'} record details and limitations</button
    >{/if}
  <section class="details" aria-labelledby="audit-report-summary">
    <h3 id="audit-report-summary">Summary</h3>
    <dl data-audit-report-summary>
      <dt>Scene visits</dt>
      <dd>
        {report.summary.sceneVisits} ({report.summary.distinctScenes} distinct Scenes, {report
          .summary.revisits} revisits)
      </dd>
      <dt>Recorded choices on the final route</dt>
      <dd>
        {report.summary.recordedChoices}{report.summary.undoneChoices
          ? ` (${report.summary.undoneChoices} more taken and later undone)`
          : ''}{report.summary.choicesNotEstablished
          ? ` (${report.summary.choicesNotEstablished} visits without an established choice)`
          : ''}
      </dd>
      <dt>Ending Scene</dt>
      <dd>
        {auditReportEndingText(report)}{#if 'title' in report.summary.ending}
          ({@render inline(report.summary.ending.title)}){/if}
      </dd>
      <dt>Recorded events</dt>
      <dd>{report.summary.eventCount}</dd>
      <dt>First / last recorded activity</dt>
      <dd>
        {report.summary.firstRecordedAt ?? 'none'} to {report.summary.lastRecordedAt ?? 'none'}
      </dd>
      <dt>Presenter timer</dt>
      <dd>
        {#if report.summary.timer}{duration(report.summary.timer.accumulatedMs)} accumulated at save
          {report.summary.timer.savedAt}{report.summary.timer.runningAtSave
            ? ' (running at save; later time not included)'
            : ''}{:else}not available{/if}
      </dd>
    </dl>
    <ul class="legend">
      <li>
        <strong>Recorded as presented</strong>: a recorded event shows it was presented; wording
        comes from the matching saved authored source.
      </li>
      <li>
        <strong>Reconstructed from saved state</strong>: a recorded event shows it was presented;
        the plain text was rebuilt from the saved run state and current Scenario content with the
        logic the presentation uses. It is not a captured screenshot.
      </li>
      <li><strong>Authored</strong>: saved Scenario content; not evidence participants saw it.</li>
      <li><strong>Not established / withheld</strong>: this record cannot establish it.</li>
    </ul>
  </section>

  <section class="details" aria-labelledby="audit-report-coverage">
    <h3 id="audit-report-coverage">Bundle coverage</h3>
    <ul>
      {#each report.coverage as item, itemIndex (`${itemIndex}:${item.artifact}`)}
        <li>{AUDIT_REPORT_ARTIFACT_LABELS[item.artifact]}: {item.text}</li>
      {/each}
    </ul>
  </section>

  <section class="details" aria-labelledby="audit-report-limits" data-audit-report-limits>
    <h3 id="audit-report-limits">What this record cannot establish</h3>
    <ul>
      {#each report.limits as limit, limitIndex (`${limitIndex}:${limit.id}`)}<li>
          {limit.text}
        </li>{/each}
    </ul>
  </section>
  {#if full && mapEnabled && report.facilitator?.narrativeMap}<RunNarrativeMap
      map={report.facilitator?.narrativeMap}
    />{/if}
  {#if full && report.facilitator}<RunSceneAppendix
      scenes={report.facilitator.unvisitedScenes}
      mode={appendixMode}
      pages={report.facilitator.unvisitedPages}
    />{/if}
</article>

<style>
  .report {
    margin-block: 1rem;
    border: 2px solid var(--focus, #1759c4);
    border-radius: 0.75rem;
    padding: clamp(1rem, 3vw, 1.5rem);
    background: var(--surface, #fff);
    color: var(--ink, #172033);
    min-width: 0;
  }
  h2 {
    font-size: 1.35rem;
    line-height: 1.3;
    margin: 0 0 0.75rem;
  }
  h3 {
    font-size: 1.15rem;
    margin: 1.5rem 0 0.5rem;
    border-bottom: 1px solid var(--border, #bcc7d6);
  }
  h4 {
    font-size: 1.05rem;
    margin: 1rem 0 0.25rem;
  }
  h5 {
    font-size: 0.95rem;
    margin: 0.75rem 0 0.25rem;
  }
  p,
  li,
  dd,
  h4,
  code {
    overflow-wrap: anywhere;
  }
  .authored {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    font: inherit;
    margin: 0.25rem 0 0.75rem;
    padding: 0.5rem 0.75rem;
    border-left: 3px solid var(--border, #bcc7d6);
  }
  .basis,
  .meta {
    color: var(--muted, #42536a);
    font-size: 0.875rem;
    margin: 0.25rem 0;
  }
  .basis-inline {
    color: var(--muted, #42536a);
    font-size: 0.875rem;
  }
  .withheld {
    color: var(--warning, #754311);
  }
  .banner {
    padding: 0.5rem 0.75rem;
    border: 1px solid var(--border, #bcc7d6);
    border-radius: 0.375rem;
  }
  .banner.protected {
    border-color: var(--warning, #754311);
    color: var(--warning, #754311);
    font-weight: 600;
  }
  .visits {
    padding-left: 1.25rem;
  }
  .facilitator {
    border: 1px dashed var(--warning, #754311);
    border-radius: 0.375rem;
    padding: 0.5rem 0.75rem;
    margin-block: 0.5rem;
  }
  .report-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
    margin-bottom: 0.75rem;
  }
  dl {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.25rem 1rem;
  }
  dt {
    font-weight: 600;
    color: var(--muted, #42536a);
  }
  dd {
    margin: 0 0 0.25rem;
    min-width: 0;
  }
  @media (min-width: 55rem) {
    dl {
      grid-template-columns: minmax(10rem, 1fr) minmax(0, 3fr);
    }
  }
  .review h1,
  .review h2,
  .review h3,
  .review h4 {
    font-weight: 700;
  }
  .review h5 {
    font-weight: 600;
  }
  .review .visits [data-audit-report-choice] :global(svg) {
    display: inline-block;
    margin-right: 0.3rem;
  }
  .review .visits ul {
    list-style: disc;
  }
  .record-warning {
    display: flex;
    align-items: flex-start;
    gap: 0.65rem;
    border: 1px dashed var(--border);
    padding: 0.65rem 0.8rem;
    border-radius: 0.5rem;
    font-size: 0.89rem;
  }
  .record-warning p {
    margin: 0;
  }
  .report.review {
    border: none;
    background: transparent;
    padding: 0;
    margin: 1.6rem 0;
  }
  .review h1 {
    font-size: clamp(1.75rem, 4vw, 2.45rem);
    line-height: 1.12;
    letter-spacing: -0.04em;
    margin: 0.45rem 0 1.25rem;
    overflow-wrap: anywhere;
  }
  .kicker,
  dt,
  h2,
  h3,
  .report-actions button {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .kicker {
    font-size: 0.75rem;
    letter-spacing: 0.09em;
    text-transform: uppercase;
    color: var(--muted);
    font-weight: 720;
  }
  .facts {
    display: flex;
    gap: 1rem 2rem;
    flex-wrap: wrap;
    padding: 0 0 1.5rem;
    margin: 0 0 1.5rem;
    border-bottom: 1px solid var(--border);
  }
  .facts div {
    min-width: 0;
  }
  .facts dt {
    font-size: 0.8rem;
  }
  .facts dd {
    font-weight: 650;
    margin-top: 0.25rem;
  }
  .facts small {
    display: block;
    color: var(--muted);
    font-weight: 400;
  }
  .review h2 {
    font-size: 1.4rem;
    letter-spacing: -0.025em;
    margin-bottom: 0.3rem;
  }
  .banner {
    border: 0;
    padding: 0;
    color: var(--muted);
    margin: 0 0 0.8rem;
  }
  .report-actions button {
    font: inherit;
    font-size: 0.87rem;
    font-weight: 650;
    background: var(--surface);
    color: inherit;
    border: 1px solid var(--border);
    padding: 0.5rem 0.85rem;
    border-radius: 0.5rem;
    min-height: 44px;
    cursor: pointer;
  }
  .report-actions button:hover {
    background: var(--button);
  }
  .report-actions button:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 3px;
  }
  .visits {
    list-style: none;
    padding-left: 0;
  }
  .visits > li {
    position: relative;
    padding: 0 0 1.2rem 3rem;
  }
  .visits > li:not(:last-child)::before {
    content: '';
    position: absolute;
    left: 0.94rem;
    top: 1.8rem;
    bottom: 0;
    border-left: 1px solid var(--border);
  }
  .marker {
    position: absolute;
    top: 0;
    left: 0;
    font:
      600 0.78rem/1.8rem ui-monospace,
      monospace;
    text-align: center;
    width: 1.85rem;
    background: var(--button);
    border: 1px solid var(--border);
    border-radius: 50%;
  }
  .visits h4 {
    margin: 0;
    font-size: 1.09rem;
  }
  .visits .authored {
    padding: 0;
    border: 0;
  }
  .visits [data-audit-report-choice] {
    padding: 0.55rem 0.7rem;
    border-radius: 0.45rem;
    background: var(--button);
    font-size: 0.9rem;
  }
  .visits [data-audit-report-choice='not-established'] {
    border: 1px dashed var(--border);
    background: transparent;
    color: var(--muted);
  }
  .visits :global(svg) {
    vertical-align: middle;
  }
  .review section {
    margin-top: 1.25rem;
  }
  .review h3 {
    font-size: 1.03rem;
    padding-bottom: 0.4rem;
  }
  .review h5 {
    margin: 0.5rem 0;
  }
  .review ul {
    padding-left: 1.3rem;
  }
  .review .basis {
    font-size: 0.79rem;
  }
  .review .legend {
    font-size: 0.88rem;
  }
  .more {
    display: inline-flex;
    gap: 0.5rem;
    align-items: center;
    min-height: 44px;
    font: inherit;
    font-size: 0.9rem;
    font-weight: 600;
    background: none;
    color: inherit;
    cursor: pointer;
    border: 0;
    padding: 0;
    text-decoration: underline;
    text-underline-offset: 0.2rem;
  }
  @media screen {
    .compact .details {
      display: none;
    }
  }
  .section-toggle,
  .visit-toggle,
  .bulk button,
  .path button {
    min-height: 44px;
    min-width: 44px;
    color: inherit;
    background: none;
    border: 0;
    cursor: pointer;
    font: inherit;
    padding: 0;
    text-align: left;
  }
  .section-toggle {
    width: 100%;
  }
  .visit-tools,
  .visit-header,
  .bulk,
  .path,
  .chip,
  .path button,
  .row-caret {
    display: flex;
    align-items: center;
  }
  .visit-tools {
    justify-content: space-between;
    gap: 0.5rem;
    flex-wrap: wrap;
    border-bottom: 1px solid var(--border);
  }
  .visit-tools h3 {
    margin: 0;
    border: 0;
    padding: 0;
  }
  .count {
    font:
      500 0.8rem ui-monospace,
      monospace;
    color: var(--muted);
  }
  .bulk {
    gap: 0.5rem;
    color: var(--muted);
    font-size: 0.8rem;
  }
  .bulk button:hover,
  .visit-toggle:hover,
  .path button:hover {
    text-decoration: underline;
  }
  .path {
    gap: 0.15rem;
    flex-wrap: wrap;
    margin: 0.4rem 0;
    color: var(--muted);
    font-size: 0.8rem;
  }
  .path > span {
    margin-right: 0.5rem;
  }
  .path button {
    justify-content: center;
    gap: 0.2rem;
    font-family: ui-monospace, monospace;
    border-radius: 0.5rem;
  }
  .path button:hover {
    background: var(--button);
  }
  .visit-header {
    min-height: 44px;
    gap: 0.6rem;
    position: relative;
    flex-wrap: wrap;
  }
  .visit-header h4 {
    flex: 1 1 10rem;
    min-width: 0;
  }
  .visit-toggle {
    font-weight: 650;
    overflow-wrap: anywhere;
  }
  .visit-toggle::after {
    content: '';
    position: absolute;
    inset: 0;
  }
  .visits .visit-time,
  .chip {
    color: var(--muted);
    font-size: 0.8rem;
  }
  .chip {
    gap: 0.3rem;
    background: var(--button);
    padding: 0.15rem 0.55rem;
    border-radius: 0.4rem;
    max-width: 100%;
    overflow-wrap: anywhere;
  }
  .chip.unknown {
    background: none;
    border: 1px dashed var(--border);
  }
  .row-caret {
    color: var(--muted);
    opacity: 0.7;
  }
  .row-caret.opened {
    transform: rotate(90deg);
  }
  .review .visits > li {
    padding-bottom: 0.6rem;
  }
  .review .marker {
    top: 0.5rem;
  }
  .visits .meta {
    margin-bottom: 0.65rem;
  }
  .review .visits {
    margin-top: 0.5rem;
  }
  .section-toggle:focus-visible,
  .visit-toggle:focus-visible,
  .bulk button:focus-visible,
  .path button:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  @media (prefers-reduced-motion: no-preference) {
    .row-caret {
      transition: transform 0.14s ease;
    }
  }
  @media (max-width: 38rem) {
    .path {
      display: none;
    }
    .visit-header {
      gap: 0.1rem 0.45rem;
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto auto;
    }
    .visit-header h4 {
      grid-column: 1/3;
    }
    .row-caret {
      grid-column: 3;
      grid-row: 1;
    }
    .chip {
      grid-column: 1/3;
      grid-row: 2;
      justify-self: start;
    }
    .visit-time {
      grid-column: 3;
      grid-row: 2;
    }
    .review .visits > li {
      padding-left: 2.45rem;
    }
    .visit-tools h3 {
      flex: 1;
    }
  }
  @media print {
    .report .path,
    .bulk,
    .visit-header .chip,
    .visit-header .visit-time,
    .row-caret {
      display: none;
    }
    .visit-header {
      display: block;
    }
    .visit-toggle,
    .section-toggle {
      min-height: 0;
    }
    .visit-header h4 {
      margin: 0;
    }
    .visit-tools {
      border: 0;
    }
  }
  .chip > span {
    min-width: 0;
    max-width: 28ch;
    text-overflow: ellipsis;
    overflow: hidden;
    white-space: nowrap;
  }
  .visit-header:has(.visit-toggle:focus-visible) {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
    border-radius: 0.3rem;
  }
  .visit-header .visit-toggle:focus-visible {
    outline: none;
  }
  @media (max-width: 38rem) {
    .row-caret {
      justify-self: end;
    }
    .chip > span {
      max-width: 100%;
    }
  }
  @page {
    margin: 15mm;
  }
  @media print {
    .more {
      display: none;
    }

    .marker {
      display: none;
    }
    .visits > li {
      padding-left: 0;
    }
    .visits > li::before {
      display: none;
    }
    .review h1 {
      font-size: 1.8rem;
    }

    /* Hide siblings along the path to the report, never its ancestors or its contents. */
    :global(
      :has([data-audit-report-view])
        > :not([data-audit-report-view], :has([data-audit-report-view]))
    ) {
      /* Screen layout classes (including scoped flex rows) must never win in a PDF. */
      display: none !important;
    }
    :global(html:has([data-audit-report-view])) {
      color-scheme: light;
      background: #fff;
    }
    .report {
      --muted: #333;
      --warning: #482800;
      margin: 0;
      border: 0;
      padding: 0;
      color: #000;
      background: #fff;
    }
    .report-actions {
      display: none;
    }
    .authored {
      break-inside: auto;
    }
    h3,
    h4,
    h5 {
      break-after: avoid;
    }
  }
</style>
