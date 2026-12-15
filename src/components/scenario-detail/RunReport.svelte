<script lang="ts">
  import RunNarrativeMap from './RunNarrativeMap.svelte';
  import RunSceneAppendix from './RunSceneAppendix.svelte';
  import type { SceneAppendixMode } from './SceneAppendixOptions.svelte';

  import type { Snippet } from 'svelte';
  import {
    containsGraphicSource,
    renderStaticReportSource,
  } from '@/lib/runExport/staticReportVisual';
  import Icon from './RunReviewIcon.svelte';
  import type { RunExportAudience } from '@/lib/runExport/runExport';
  import {
    slideNumberText,
    type RunReport,
    type RunTypedDetails,
    type RunExportStep,
  } from '@/lib/runExport/runExport';
  import { runValueText, runVariableTypeText } from '@/lib/runtime/runFacts';
  import { RUN_DETAILS_LIMITS, normalizeRunDetails } from '@/lib/runExport/runDetails';
  import {
    clockText,
    cssString,
    minutesText,
    runDateText,
    sceneModeText,
    shortChecksum,
    shortDateText,
    timeRangeText,
  } from '@/lib/runExport/runReportFormat';

  /**
   * The readable run report. Every value comes from the run export model, so what is printed here
   * is the same content, under the same audience setting, as the JSON and the spreadsheet.
   * Authored text is shown as formatted text only when the audience allowlist admitted its HTML
   * (no links, media, scripts or attributes); otherwise it is shown as plain text.
   */
  let {
    report,
    audience,
    audienceDisabled = false,
    onaudience,
    details,
    ondetails,
    mapEnabled = false,
    appendixMode = 'off',
    forPrint = false,
    afterAudience,
  }: {
    report: RunReport;
    audience: RunExportAudience;
    audienceDisabled?: boolean;
    onaudience: (audience: RunExportAudience) => void;
    details: RunTypedDetails;
    ondetails?: (details: RunTypedDetails) => boolean;
    mapEnabled?: boolean;
    appendixMode?: SceneAppendixMode;
    forPrint?: boolean;
    afterAudience?: Snippet;
  } = $props();

  const data = $derived(report.data);
  const full = $derived(data.audience === 'full-facilitator');
  const participant = $derived(data.audience === 'participant');
  const presented = $derived(data.run.kind === 'presented');
  // A presented run is shared Observer-safe; a solo run's own record is the participant's.
  const baseAudience = $derived<RunExportAudience>(presented ? 'observer-safe' : 'participant');
  const baseLabel = $derived(presented ? 'Observer-safe' : 'Participant record');

  // ---- Facilitator-typed details ----
  let editing = $state(false);
  let draftName = $state('');
  let draftCount = $state('');
  let draftRoles = $state('');
  let detailsNotice = $state('');
  function startEdit() {
    draftName = details.facilitator ?? '';
    draftCount = details.participantCount === null ? '' : String(details.participantCount);
    draftRoles = details.participantRoles.join(', ');
    detailsNotice = '';
    editing = true;
  }
  function saveDetails(event: SubmitEvent) {
    event.preventDefault();
    const next = normalizeRunDetails({
      facilitator: draftName,
      participantCount: draftCount,
      participantRoles: draftRoles,
    });
    if (ondetails?.(next) === false) {
      detailsNotice = 'Could not save on this device. Storage may be full.';
      return;
    }
    editing = false;
  }

  // ---- Timeline disclosure (presentation state only) ----
  let overrides = $state<Record<number, boolean>>({});
  let bulk = $state<boolean | null>(null);
  function expanded(index: number): boolean {
    if (forPrint) return true;
    return (
      overrides[index] ??
      bulk ??
      (data.steps.length <= 6 || index === 0 || index === data.steps.length - 1)
    );
  }
  const allOpen = $derived(data.steps.every((_, index) => expanded(index)));
  function toggleAll() {
    overrides = {};
    bulk = !allOpen;
  }

  let aboutOpen = $state(false);

  function slidesFor(step: RunExportStep) {
    return step.slides;
  }
  /** Distinct slides a recorded visit showed. */
  function seenCount(step: RunExportStep) {
    return new Set(step.slides.map((slide) => slide.number)).size;
  }
  /** Variable changes not already listed as an answer (a roll or a typed value). */
  function shownChanges(step: RunExportStep) {
    const answered = new Set((step.answers ?? []).map((answer) => answer.variable));
    return (step.variablesChanged ?? []).filter((change) => !answered.has(change.id));
  }
  const notInView = $derived(
    participant
      ? 'variable changes, final variables, facilitator notes, support documents, and Scenes that were not played.'
      : 'answers and recorded values, final variables, facilitator notes, support documents, and Scenes that were not presented.'
  );

  // Running header and footer for printed pages. Authored text is escaped as a CSS string.
  const pageStyle = $derived(
    `@page { margin: 18mm 14mm 18mm; ` +
      `@top-left { content: ${cssString(data.scenario.title ?? 'Run report')}; font: 8pt Inter, sans-serif; color: #555; } ` +
      `@top-right { content: ${cssString(full ? 'Full facilitator, private' : participant ? 'Participant record' : 'Observer-safe')}; font: 8pt Inter, sans-serif; color: #555; } ` +
      `@bottom-left { content: ${cssString(`Run ${data.run.id.slice(0, 8)}, ${runDateText(data.run.startedAt)}`)}; font: 8pt Inter, sans-serif; color: #555; } ` +
      `@bottom-right { content: "Page " counter(page) " of " counter(pages); font: 8pt Inter, sans-serif; color: #555; } }`
  );
  $effect(() => {
    const style = document.createElement('style');
    style.setAttribute('data-run-report-page', '');
    style.media = 'print';
    style.textContent = pageStyle;
    document.head.append(style);
    return () => style.remove();
  });
</script>

{#snippet formatted(html: string | null, text: string | null)}
  {#if report.display.historicalVisualsUnavailable && (containsGraphicSource(html ?? '') || containsGraphicSource(text ?? ''))}
    <p class="muted small">
      Historical visual unavailable: the scenario revision cannot be matched.
    </p>
  {:else if html && !/&lt;svg\b|data:image\//i.test(html)}<div class="prose static-report-visual">
      {@html html}
    </div>
  {:else if text && containsGraphicSource(text)}
    {#if full}<div class="static-report-visual">{@html renderStaticReportSource(text)}</div>
    {:else}<p class="muted small">Visual preview unavailable.</p>{/if}
  {:else if text}<p class="plain">{text}</p>{/if}
{/snippet}

<article
  class="run-report"
  class:full
  aria-labelledby="run-report-title"
  data-run-report={data.audience}
  data-audit-report-view={data.audience}
>
  <header class="head">
    <p class="kicker">
      <Icon name="review" size={15} /> Run review <span aria-hidden="true">|</span>
      <Icon name={presented ? 'people' : 'person'} size={15} />
      {presented ? 'Presented to a group' : 'Played solo'}
    </p>
    <h1 id="run-report-title">{data.scenario.title ?? 'Scenario title unavailable'}</h1>
    <dl class="facts">
      <div>
        <dt><Icon name="calendar" size={15} /> Run date</dt>
        <dd>
          <b>{runDateText(data.run.startedAt)}</b>
          {#if timeRangeText(data.run.startedAt, data.run.endedAt)}<small
              >{timeRangeText(data.run.startedAt, data.run.endedAt)}</small
            >{/if}
        </dd>
      </div>
      <div>
        <dt><Icon name="clock" size={15} /> Duration</dt>
        <dd>
          <b>{minutesText(data.run.durationSeconds)}</b>
          {#if data.run.timerSeconds !== null}<small
              >Timer ran {minutesText(data.run.timerSeconds)}</small
            >{/if}
        </dd>
      </div>
      <div data-run-facilitator>
        <dt><Icon name="person" size={15} /> Facilitator</dt>
        <dd>
          <b>{details.facilitator ?? 'Not added'}</b>
          {#if ondetails && !forPrint}<button
              type="button"
              class="link"
              onclick={startEdit}
              aria-expanded={editing}
              data-run-details-edit
              ><Icon name="edit" size={13} />{details.facilitator ? 'Edit' : 'Add'}</button
            >{/if}
          <small>Typed by the facilitator</small>
        </dd>
      </div>
      <div data-run-participants>
        <dt><Icon name="people" size={15} /> Participants</dt>
        <dd>
          <b
            >{details.participantCount ??
              (details.participantRoles.length ? details.participantRoles.length : 'Not added')}</b
          >
          <small
            >{details.participantRoles.length
              ? details.participantRoles.join(', ')
              : 'Typed by the facilitator'}</small
          >
        </dd>
      </div>
      <div>
        <dt><Icon name="layers" size={15} /> Scenario version</dt>
        <dd>
          {#if data.scenario.contentVersion}<b data-run-scenario-version
              >Version {data.scenario.contentVersion}</b
            >{:else}<b>Edited {shortDateText(data.scenario.modified)}</b>{/if}
          <small>File format {data.scenario.version ?? 'not recorded'}</small>
        </dd>
      </div>
      {#if presented}
        <div>
          <dt><Icon name="hash" size={15} /> Fingerprint</dt>
          <dd>
            <b class="mono">{shortChecksum(data.integrity.evidenceSha256) ?? 'Not available'}</b>
            <small>Evidence bundle checksum</small>
          </dd>
        </div>
      {:else}
        <div>
          <dt><Icon name="hash" size={15} /> Run</dt>
          <dd>
            <b class="mono">{data.run.id.slice(0, 8)}</b>
            <small>Saved only on this device</small>
          </dd>
        </div>
      {/if}
    </dl>
    {#if editing}
      <form class="details-form" onsubmit={saveDetails} data-run-details-form>
        <p class="form-note">
          Saved only on this device with this run. Shown as typed by the facilitator; nothing checks
          it.
        </p>
        <label
          >Facilitator name
          <input
            bind:value={draftName}
            maxlength={RUN_DETAILS_LIMITS.facilitator}
            autocomplete="off"
            data-run-details-name
          /></label
        >
        <label
          >Number of participants
          <input
            bind:value={draftCount}
            inputmode="numeric"
            pattern="[0-9]*"
            maxlength="3"
            data-run-details-count
          /></label
        >
        <label
          >Participant roles, separated by commas
          <input
            bind:value={draftRoles}
            autocomplete="off"
            placeholder="Front desk lead, IT on call"
            data-run-details-roles
          /></label
        >
        {#if detailsNotice}<p role="alert">{detailsNotice}</p>{/if}
        <div class="form-actions">
          <button type="submit" class="primary" data-run-details-save>Save</button>
          <button type="button" onclick={() => (editing = false)}>Cancel</button>
        </div>
      </form>
    {/if}

    <div class="audience" data-run-audience>
      <p class="label"><Icon name="observer" size={15} /> Audience setting</p>
      <div class="audience-row">
        <div class="segmented" role="group" aria-label="Audience setting">
          <button
            type="button"
            aria-pressed={!full}
            disabled={audienceDisabled}
            onclick={() => onaudience(baseAudience)}
            data-run-audience-choice={baseAudience}
            ><Icon name={presented ? 'observer' : 'person'} size={15} />{baseLabel}</button
          >
          <button
            type="button"
            aria-pressed={full}
            disabled={audienceDisabled}
            onclick={() => onaudience('full-facilitator')}
            data-run-audience-choice="full-facilitator"
            ><Icon name="lock" size={15} />Full facilitator</button
          >
        </div>
        <p class="audience-note">
          <b class="print-only">{full ? 'Full facilitator.' : `${baseLabel}.`}</b>
          {#if full}<b>Private.</b> Adds answers, final variables, facilitator notes and support documents.
            Unvisited scenes are added only when chosen.{:else if participant}What was shown, chosen
            and typed in this run, with the outcome and score.{:else}Only what participants were
            shown: Scenes, slides, options, choices, outcome and score.{/if}
        </p>
      </div>
      {#if audience !== data.audience}<p class="pending" role="status">
          Switching to {audience === 'full-facilitator' ? 'Full facilitator' : baseLabel}...
        </p>{/if}
    </div>
    {@render afterAudience?.()}
  </header>

  <section class="outcome-section" aria-labelledby="run-outcome-heading">
    <h2 id="run-outcome-heading"><Icon name="flag" size={18} /> Outcome and score</h2>
    <div class="outcome-card" data-run-outcome>
      <div class="outcome-main">
        {#if data.outcome.reached}
          <span class="badge {data.outcome.statusType ?? 'unspecified'}"
            ><Icon name="checked" size={13} />{data.outcome.status}</span
          >
          <p class="outcome-label">{data.outcome.label}</p>
          {#if data.outcome.feedback}<p class="outcome-feedback">{data.outcome.feedback}</p>{/if}
        {:else}
          <span class="badge unspecified"><Icon name="clock" size={13} />Not finished</span>
          <p class="outcome-label">
            {data.outcome.missing?.reached === 'not-established'
              ? 'Outcome not established'
              : 'No ending reached'}
          </p>
          <p class="outcome-feedback">
            {data.outcome.missing?.reached === 'not-established'
              ? 'The saved route could not be read, so the outcome is not stated.'
              : 'The run stopped before an ending Scene.'}
          </p>
        {/if}
      </div>
      <dl class="stats">
        <div>
          <dt><Icon name="hash" size={14} /> Score</dt>
          <dd>{data.outcome.score ?? 'None'}</dd>
        </div>
        <div>
          <dt><Icon name="checked" size={14} /> Result</dt>
          <dd>{data.outcome.scoreBand ?? 'None'}</dd>
        </div>
        <div>
          <dt><Icon name="list" size={14} /> Path</dt>
          <dd>
            {data.outcome.pathLength ?? data.steps.length}<small
              >{data.scenario.sceneCount !== null
                ? `of ${data.scenario.sceneCount} Scenes`
                : 'Scenes'}</small
            >
          </dd>
        </div>
      </dl>
    </div>
  </section>

  <section class="timeline-section" aria-labelledby="run-timeline-heading">
    <div class="section-head">
      <h2 id="run-timeline-heading">
        <Icon name="clock" size={18} /> Timeline
        <small
          >{data.steps.length}
          {data.steps.length === 1 ? 'Scene' : 'Scenes'}, {minutesText(
            data.run.durationSeconds
          )}</small
        >
      </h2>
      {#if !forPrint && data.steps.length}<button type="button" class="link" onclick={toggleAll}
          >{allOpen ? 'Collapse all' : 'Expand all'}</button
        >{/if}
    </div>
    {#if !data.steps.length}<p class="muted">No Scenes were recorded for this run.</p>{/if}
    <ol class="timeline">
      {#each data.steps as step, index (step.number)}
        {@const open = expanded(index)}
        {@const notes = report.display.stepNotes[index]}
        <li class="step" data-run-step={step.number}>
          <span class="num" aria-hidden="true">{step.number}</span>
          <div class="step-head">
            <h3>
              <button
                type="button"
                class="step-toggle"
                aria-expanded={open}
                aria-controls={`run-step-${index}`}
                id={`run-step-toggle-${index}`}
                onclick={() => (overrides[index] = !open)}
                ><span class="sr-only">Step {step.number}: </span>{step.scene.title ??
                  'Title withheld'}</button
              >
            </h3>
            <span class="chip"
              ><Icon
                name={step.ending ? 'ending' : step.scene.mode === 'slides' ? 'slides' : 'decision'}
                size={13}
              />{step.ending ? 'Ending' : sceneModeText(step.scene.mode)}</span
            >
            {#if step.enteredAt}<span class="when"
                ><b>{clockText(step.enteredAt)}</b>, {minutesText(step.durationSeconds)}</span
              >{/if}
          </div>
          {#if open}
            <div class="step-body" id={`run-step-${index}`}>
              {#if step.scene.visit > 1}<p class="muted small">
                  Visit {step.scene.visit} to this Scene.
                </p>{/if}
              {#if step.choice && step.choice.label}
                <p class="choice" data-run-choice>
                  <Icon name="choice" size={15} /><span class="muted">Choice made</span>
                  <b>{step.choice.label}</b>{#if !step.choice.onFinalRoute}<span class="muted"
                      >, later undone</span
                    >{/if}
                </p>
              {/if}
              {#if report.display.historicalVisualsUnavailable}
                <p class="muted small">
                  Historical page preview unavailable: the saved revision could not be matched.
                </p>
              {:else if step.scene.mode !== 'slides' && (report.display.stepShown[index] || step.shown.text !== null)}
                <div class="block" data-run-shown>
                  <p class="block-label"><Icon name="observer" size={14} /> What was shown</p>
                  {@render formatted(report.display.stepShown[index], step.shown.text)}
                </div>
              {:else if step.missing?.shown && step.missing.shown !== 'slides-listed-separately'}
                <p class="muted small" data-run-shown-withheld>
                  What was shown is not included: {step.missing.shown.replaceAll('-', ' ')}.
                </p>
              {/if}
              {#if participant && step.scene.mode === 'slides'}
                <p class="muted small">
                  {report.display.slideRecorded?.[index]
                    ? `You saw ${seenCount(step)} ${seenCount(step) === 1 ? 'slide' : 'slides'} in this visit. This copy does not draw them.`
                    : 'This run recorded the scene visit, not which slides you saw.'}
                </p>
              {:else if step.slides.length && !report.display.historicalVisualsUnavailable}
                <div class="block" data-run-slides>
                  <p class="block-label">
                    <Icon name="slides" size={14} />
                    {presented || report.display.slideRecorded?.[index]
                      ? 'Slides shown'
                      : 'Slides in this Scene'}
                  </p>
                  <p class="muted small">
                    {presented || report.display.slideRecorded?.[index]
                      ? 'Reconstructed from the saved run, not a screen capture.'
                      : 'Authored opening views. This run did not record which slides were seen.'}
                    {#if presented && report.display.slideReferences?.[index]?.some(Boolean)}
                      Some slides are drawn from the authored deck, so run-dependent content may be
                      missing.
                    {/if}
                  </p>
                  {#each slidesFor(step) as slide, slideIndex (slideIndex)}
                    {@const visual = report.display.slideVisuals?.[index]?.[slideIndex]}
                    <figure class="report-slide">
                      <figcaption>
                        {slideNumberText(slide)}{#if slide.shownAt}
                          <span>{clockText(slide.shownAt)}</span>{/if}
                      </figcaption>
                      {#if visual}<div class="prose static-report-visual" data-run-slide-visual>
                          {@html visual}
                        </div>
                      {:else}<p>
                          {slide.title && !containsGraphicSource(slide.title)
                            ? slide.title
                            : 'Slide preview unavailable'}
                        </p>{/if}
                    </figure>
                  {/each}
                </div>
              {/if}
              {#if step.options && (step.options.length || !step.ending)}
                <div class="block" data-run-options>
                  <p class="block-label"><Icon name="list" size={14} /> Options shown</p>
                  {#if !step.options.length}<p class="muted small">No options were shown.</p>{/if}
                  <ul class="options">
                    {#each step.options as option, optionIndex (optionIndex)}
                      <li class:chosen={option.chosen}>
                        <Icon name={option.chosen ? 'checked' : 'unchecked'} size={16} />
                        <span>{option.label ?? 'Option label withheld'}</span>
                        {#if option.chosen}<small>chosen</small>{/if}
                        {#if !option.enabled}<small>not available</small>{/if}
                      </li>
                    {/each}
                  </ul>
                </div>
              {/if}
              {#if participant && step.answers?.length}
                <div class="block" data-run-answers>
                  <p class="block-label">
                    <Icon name="notes" size={14} /> Answers and recorded values
                  </p>
                  <dl class="fields plain-fields">
                    {#each step.answers as answer, answerIndex (answerIndex)}
                      <div>
                        <dt>{answer.label}</dt>
                        <dd>
                          {runValueText(
                            answer.missing?.value
                              ? { ok: false, reason: 'not-json' }
                              : { ok: true, value: answer.value }
                          )}
                        </dd>
                      </div>
                    {/each}
                  </dl>
                </div>
              {/if}
              {#if full && step.facilitator && (step.answers?.length || step.variablesChanged?.length || step.missing?.answers === 'not-on-final-route' || step.facilitator.presenterNotes || step.facilitator.slideNotes.length || step.facilitator.perspectiveContext || step.facilitator.aiGuidance || step.facilitator.options.length)}
                {@const f = step.facilitator}
                <div class="fac" data-run-facilitator-only>
                  <p class="fac-label"><Icon name="lock" size={13} /> Facilitator only</p>
                  {#if step.answers?.length}
                    <p class="block-label">
                      <Icon name="notes" size={14} /> Answers and recorded values
                    </p>
                    <dl class="fields" data-run-answers>
                      {#each step.answers as answer, answerIndex (answerIndex)}
                        <div>
                          <dt>{answer.label}</dt>
                          <dd>
                            {runValueText(
                              answer.missing?.value
                                ? { ok: false, reason: 'not-json' }
                                : { ok: true, value: answer.value }
                            )}
                            <small
                              >{answer.kind === 'roll'
                                ? 'Dice roll'
                                : answer.kind === 'picked'
                                  ? 'Picked'
                                  : answer.kind === 'timer'
                                    ? 'Timer'
                                    : 'Typed'}</small
                            >
                          </dd>
                        </div>
                      {/each}
                    </dl>
                  {/if}
                  {#if shownChanges(step).length}
                    <p class="block-label"><Icon name="variable" size={14} /> Variables changed</p>
                    <dl class="fields" data-run-variable-changes>
                      {#each shownChanges(step) as change, changeIndex (changeIndex)}
                        <div>
                          <dt>{change.label ?? change.id}</dt>
                          <dd>
                            {runValueText({ ok: true, value: change.before })}
                            <span aria-label="to">→</span>
                            {runValueText({ ok: true, value: change.after })}
                          </dd>
                        </div>
                      {/each}
                    </dl>
                  {/if}
                  {#if step.missing?.answers === 'not-on-final-route'}<p class="muted small">
                      Answers and variables are not attributed to this visit: the saved route no
                      longer passes through it the same way.
                    </p>{/if}
                  {#if f.presenterNotes}
                    <p class="block-label"><Icon name="notes" size={14} /> Facilitator notes</p>
                    {@render formatted(notes?.presenterNotes ?? null, f.presenterNotes)}
                  {/if}
                  {#each f.slideNotes as note, noteIndex (noteIndex)}
                    <p class="block-label">
                      <Icon name="notes" size={14} /> Speaker note {noteIndex + 1}
                    </p>
                    {@render formatted(null, note)}
                  {/each}
                  {#if f.perspectiveContext}
                    <p class="block-label">
                      <Icon name="observer" size={14} /> Perspective context
                    </p>
                    {@render formatted(notes?.perspectiveContext ?? null, f.perspectiveContext)}
                  {/if}
                  {#if f.aiGuidance}
                    <p class="block-label"><Icon name="notes" size={14} /> AI guidance</p>
                    {@render formatted(notes?.aiGuidance ?? null, f.aiGuidance)}
                  {/if}
                  {#if f.options.some((option) => !option.shown || option.leadsTo.length)}
                    <p class="block-label">
                      <Icon name="decision" size={14} /> Where each option leads
                    </p>
                    <ul class="leads">
                      {#each f.options as option, optionIndex (optionIndex)}
                        <li>
                          {option.label ?? 'Unlabelled option'}:
                          {option.leadsTo.length
                            ? option.leadsTo.map((target) => target.title ?? target.id).join(', ')
                            : 'no destination'}{option.shown ? '' : ' (not shown)'}
                        </li>
                      {/each}
                    </ul>
                  {/if}
                </div>
              {/if}
            </div>
          {/if}
        </li>
      {/each}
    </ol>
  </section>

  {#if full}
    <section aria-labelledby="run-variables-heading" data-run-final-variables>
      <div class="section-head">
        <h2 id="run-variables-heading">
          <Icon name="variable" size={18} /> Final variables
          <small>{data.variables?.length ?? 0}</small>
        </h2>
        <span class="tag"><Icon name="lock" size={12} /> Facilitator only</span>
      </div>
      {#if data.variables?.length}
        <div class="table-wrap">
          <table class="vars">
            <thead><tr><th>Variable</th><th>Type</th><th>Start</th><th>Final</th></tr></thead>
            <tbody>
              {#each data.variables as variable (variable.id)}
                <tr>
                  <th scope="row"
                    >{variable.label ?? variable.id}{#if variable.description}<small
                        >{variable.description}</small
                      >{/if}</th
                  >
                  <td>{runVariableTypeText(variable.type)}</td>
                  <td>{runValueText({ ok: true, value: variable.initial })}</td>
                  <td
                    ><b>{runValueText({ ok: true, value: variable.final })}</b
                    >{#if variable.changed}
                      <small class="changed">changed</small>{/if}</td
                  >
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {:else}<p class="muted">
          {data.missing?.variables === 'not-established'
            ? 'Final values are not available: the saved route could not be read.'
            : 'This Scenario declares no variables.'}
        </p>{/if}
    </section>
    {#if data.supportDocuments}
      <section aria-labelledby="run-support-heading" data-run-support>
        <div class="section-head">
          <h2 id="run-support-heading">
            <Icon name="evidence" size={18} /> Support documents
            <small>{data.supportDocuments.length}</small>
          </h2>
          <span class="tag"><Icon name="lock" size={12} /> Facilitator only</span>
        </div>
        {#if !data.supportDocuments.length}<p class="muted">None.</p>{/if}
        {#each data.supportDocuments as doc, docIndex (docIndex)}
          <div class="fac doc">
            <h3>{doc.title}</h3>
            {@render formatted(report.display.supportDocuments[docIndex] ?? null, doc.content)}
          </div>
        {/each}
      </section>
    {/if}
  {:else}
    <aside class="not-in-view" data-run-observer-note>
      <Icon name="lock" size={16} />
      <p>
        <b>Not in this view:</b>
        {notInView} Switch the audience setting to Full facilitator to include them.
      </p>
    </aside>
  {/if}

  <section class="about" aria-labelledby="run-about-heading">
    <h2 id="run-about-heading">
      <button
        type="button"
        class="about-toggle"
        aria-expanded={aboutOpen || forPrint}
        aria-controls="run-about"
        onclick={() => (aboutOpen = !aboutOpen)}
      >
        <Icon name="hash" size={18} />
        <span
          ><b>About this record</b><small
            >Fingerprint, evidence file name and what this record cannot show</small
          ></span
        >
        <span class="caret" class:open={aboutOpen}><Icon name="next" size={15} /></span>
      </button>
    </h2>
    <div id="run-about" hidden={!aboutOpen && !forPrint}>
      <dl class="about-list">
        <dt>Evidence bundle file</dt>
        <dd class="mono">{data.integrity.evidenceFile ?? 'Not prepared'}</dd>
        <dt>Evidence bundle SHA-256</dt>
        <dd class="mono" data-audit-report-digest>
          {data.integrity.evidenceSha256 ?? 'Not prepared'}
        </dd>
        <dt>Scenario fingerprint</dt>
        <dd class="mono">{data.scenario.fingerprint ?? 'Not recorded'}</dd>
        <dt>Run id</dt>
        <dd class="mono">{data.run.id}</dd>
        <dt>Saved Scenario content</dt>
        <dd>{data.integrity.scenarioMatch}</dd>
        {#if !full}<dt>Items withheld</dt>
          <dd>{data.integrity.withheldCount}</dd>{/if}
      </dl>
      {#if data.integrity.coverage.length}
        <h3>What the evidence bundle holds</h3>
        <ul>
          {#each data.integrity.coverage as item, itemIndex (itemIndex)}<li>
              {item.record}: {item.status}
            </li>{/each}
        </ul>
      {/if}
      <h3>What this record cannot show</h3>
      <ul data-audit-report-limits>
        {#each data.integrity.limits as limit (limit.id)}<li>{limit.text}</li>{/each}
      </ul>
    </div>
  </section>
  {#if full && mapEnabled && report.display.narrativeMap}<RunNarrativeMap
      map={report.display.narrativeMap}
    />{/if}
  {#if full && !report.display.historicalVisualsUnavailable && data.scenesNotPresented}<RunSceneAppendix
      scenes={data.scenesNotPresented}
      mode={appendixMode}
      pages={report.display.unvisitedPages}
    />{/if}
</article>

<style>
  .run-report {
    --fac: color-mix(in srgb, #b7791f 11%, var(--surface));
    --fac-line: color-mix(in srgb, #b7791f 55%, var(--surface));
    --fac-ink: color-mix(in srgb, #7a4a06 85%, var(--ink));
    color: var(--ink);
    min-width: 0;
    font-size: 1rem;
    line-height: 1.5;
  }
  .print-only {
    display: none;
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }
  .kicker,
  .label,
  .block-label,
  .fac-label,
  dt,
  h2,
  .chip,
  .tag,
  .badge,
  .choice,
  .link {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }
  .kicker {
    margin: 0;
    flex-wrap: wrap;
    font-size: 0.75rem;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    font-weight: 700;
    color: var(--muted);
  }
  h1 {
    font-weight: 750;
    font-size: clamp(1.7rem, 4.4vw, 2.3rem);
    line-height: 1.15;
    letter-spacing: -0.03em;
    margin: 0.3rem 0 1.1rem;
    overflow-wrap: anywhere;
  }
  h2 {
    font-size: 1.15rem;
    font-weight: 700;
    margin: 0;
    flex-wrap: wrap;
  }
  h2 small,
  .section-head small {
    font-size: 0.8rem;
    font-weight: 450;
    color: var(--muted);
  }
  .facts {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 1rem 1.25rem;
    margin: 0;
    padding-bottom: 1.1rem;
    border-bottom: 1px solid var(--border);
  }
  .facts dt {
    font-size: 0.8rem;
    font-weight: 600;
    color: var(--muted);
  }
  .facts dd {
    margin: 0.2rem 0 0;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .facts b {
    font-size: 1.02rem;
  }
  .facts small,
  .stats small {
    display: block;
    color: var(--muted);
    font-size: 0.8rem;
  }
  .mono {
    font-family: ui-monospace, monospace;
    overflow-wrap: anywhere;
  }
  .link {
    display: inline-flex;
    background: none;
    border: 0;
    padding: 0 0.2rem;
    min-height: 44px;
    color: var(--focus);
    font: inherit;
    font-size: 0.85rem;
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 0.15rem;
    cursor: pointer;
  }
  .details-form {
    display: grid;
    gap: 0.6rem;
    margin: 0.9rem 0 0;
    padding: 0.9rem;
    border: 1px solid var(--border);
    border-radius: 0.6rem;
    background: var(--surface);
  }
  .details-form label {
    display: grid;
    gap: 0.25rem;
    font-size: 0.88rem;
    font-weight: 600;
  }
  .details-form input {
    font: inherit;
    min-height: 44px;
    padding: 0.4rem 0.6rem;
    border: 1px solid var(--border);
    border-radius: 0.45rem;
    background: var(--canvas-input, var(--surface));
    color: var(--ink);
  }
  .form-note {
    margin: 0;
    color: var(--muted);
    font-size: 0.85rem;
  }
  .form-actions {
    display: flex;
    gap: 0.6rem;
  }
  button {
    font: inherit;
  }
  .form-actions button {
    min-height: 44px;
    padding: 0 1rem;
    border-radius: 0.45rem;
    border: 1px solid var(--border);
    background: var(--button);
    color: var(--ink);
    font-weight: 600;
    cursor: pointer;
  }
  .form-actions .primary {
    background: var(--ink);
    color: var(--surface);
    border-color: var(--ink);
  }
  .audience {
    padding: 0.9rem 0;
    border-bottom: 1px solid var(--border);
  }
  .label {
    margin: 0 0 0.45rem;
    font-size: 0.8rem;
    font-weight: 600;
    color: var(--muted);
  }
  .audience-row {
    display: flex;
    gap: 0.75rem 1.1rem;
    align-items: center;
    flex-wrap: wrap;
  }
  .segmented {
    display: inline-flex;
    padding: 0.2rem;
    border: 1px solid var(--border);
    border-radius: 0.6rem;
    background: var(--surface);
  }
  .segmented button {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    min-height: 44px;
    padding: 0 0.95rem;
    border: 0;
    border-radius: 0.45rem;
    background: none;
    color: var(--ink);
    font-weight: 650;
    font-size: 0.92rem;
    cursor: pointer;
  }
  .segmented button[aria-pressed='true'] {
    background: var(--ink);
    color: var(--surface);
  }
  .segmented button:disabled {
    cursor: progress;
  }
  .audience-note {
    flex: 1 1 16rem;
    margin: 0;
    font-size: 0.9rem;
    color: var(--muted);
  }
  .audience-note b {
    color: var(--ink);
  }
  .pending {
    margin: 0.4rem 0 0;
    font-size: 0.85rem;
    color: var(--muted);
  }
  section {
    margin-top: 1.6rem;
  }
  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    flex-wrap: wrap;
    padding-bottom: 0.5rem;
    border-bottom: 1px solid var(--border);
  }
  .outcome-section h2 {
    margin-bottom: 0.65rem;
  }
  .outcome-card {
    display: flex;
    flex-wrap: wrap;
    gap: 1rem 1.5rem;
    align-items: center;
    padding: 1.1rem 1.25rem;
    border: 1px solid var(--border);
    border-radius: 0.75rem;
    background: var(--surface);
  }
  .outcome-main {
    flex: 1 1 15rem;
    min-width: 0;
  }
  .badge {
    display: inline-flex;
    font-size: 0.78rem;
    font-weight: 650;
    padding: 0.15rem 0.55rem;
    border-radius: 999px;
    background: var(--button);
  }
  .badge.success {
    background: color-mix(in srgb, #2f855a 18%, var(--surface));
    color: color-mix(in srgb, #1f5e3d 80%, var(--ink));
  }
  .badge.failure {
    background: color-mix(in srgb, #c53030 16%, var(--surface));
    color: color-mix(in srgb, #8a1f1f 80%, var(--ink));
  }
  .outcome-label {
    font-size: 1.3rem;
    font-weight: 700;
    line-height: 1.25;
    margin: 0.45rem 0 0.2rem;
    overflow-wrap: anywhere;
  }
  .outcome-feedback {
    margin: 0;
    color: var(--muted);
    font-size: 0.92rem;
  }
  .stats {
    display: flex;
    margin: 0;
    flex-wrap: wrap;
  }
  .stats div {
    padding: 0 1rem;
    border-left: 1px solid var(--border);
    min-width: 5rem;
  }
  .stats dt {
    font-size: 0.8rem;
    font-weight: 600;
    color: var(--muted);
  }
  .stats dd {
    margin: 0.15rem 0 0;
    font-size: 1.55rem;
    font-weight: 700;
    line-height: 1.2;
  }
  .stats dd small {
    display: inline;
    font-size: 0.82rem;
    font-weight: 500;
    margin-left: 0.25rem;
  }
  .timeline {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .step {
    position: relative;
    padding: 0.9rem 0 0.4rem 2.6rem;
  }
  .step:not(:last-child)::before {
    content: '';
    position: absolute;
    left: 0.9rem;
    top: 2.6rem;
    bottom: -0.9rem;
    border-left: 1.5px solid var(--border);
  }
  .num {
    position: absolute;
    left: 0;
    top: 0.95rem;
    width: 1.85rem;
    height: 1.85rem;
    display: grid;
    place-items: center;
    border: 1.5px solid var(--border);
    border-radius: 50%;
    background: var(--surface);
    font-size: 0.85rem;
    font-weight: 700;
  }
  .step-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.3rem 0.6rem;
  }
  .step-head h3 {
    font-weight: 700;
    margin: 0;
    font-size: 1.08rem;
    min-width: 0;
  }
  .step-toggle {
    background: none;
    border: 0;
    padding: 0;
    min-height: 44px;
    color: inherit;
    font-weight: 700;
    text-align: left;
    cursor: pointer;
    overflow-wrap: anywhere;
  }
  .step-toggle:hover {
    text-decoration: underline;
  }
  .chip,
  .tag {
    font-size: 0.75rem;
    font-weight: 600;
    padding: 0.1rem 0.5rem;
    border: 1px solid var(--border);
    border-radius: 999px;
    color: var(--muted);
  }
  .tag {
    background: var(--fac);
    color: var(--fac-ink);
    border-color: var(--fac-line);
  }
  .when {
    margin-left: auto;
    font-size: 0.88rem;
    color: var(--muted);
  }
  .when b {
    color: var(--ink);
  }
  .step-body {
    display: grid;
    gap: 0.75rem;
    padding-top: 0.35rem;
  }
  .choice {
    margin: 0;
    padding: 0.6rem 0.8rem;
    border: 1px solid var(--border);
    border-radius: 0.55rem;
    background: var(--surface);
    flex-wrap: wrap;
  }
  .muted {
    color: var(--muted);
  }
  .small {
    font-size: 0.85rem;
    margin: 0;
  }
  .block-label {
    margin: 0 0 0.3rem;
    font-size: 0.8rem;
    font-weight: 650;
    color: var(--muted);
  }
  .plain {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    margin: 0;
  }
  .prose {
    overflow-wrap: anywhere;
  }
  .prose :global(:first-child) {
    margin-top: 0;
  }
  .prose :global(:last-child) {
    margin-bottom: 0;
  }
  .prose :global(h1),
  .prose :global(h2),
  .prose :global(h3),
  .prose :global(h4) {
    font-weight: 700;
    font-size: 1.02rem;
    margin: 0.6rem 0 0.3rem;
  }
  .prose :global(p) {
    margin: 0.35rem 0;
  }
  .prose :global(ul),
  .prose :global(ol) {
    margin: 0.35rem 0;
    padding-left: 1.3rem;
  }
  .prose :global(ul) {
    list-style: disc;
  }
  .prose :global(ol) {
    list-style: decimal;
  }
  .prose :global(strong),
  .prose :global(b) {
    font-weight: 700;
  }
  .prose :global(em) {
    font-style: italic;
  }
  .prose :global(th) {
    font-weight: 650;
  }
  .prose :global(blockquote) {
    margin: 0.4rem 0;
    padding-left: 0.75rem;
    border-left: 3px solid var(--border);
    color: var(--muted);
  }
  .prose :global(table) {
    border-collapse: collapse;
    margin: 0.5rem 0;
    font-size: 0.9rem;
  }
  .prose :global(th),
  .prose :global(td) {
    text-align: left;
    padding: 0.3rem 0.7rem 0.3rem 0;
    border-bottom: 1px solid var(--border);
  }
  .vars {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.92rem;
  }
  .vars th,
  .vars td {
    text-align: left;
    padding: 0.45rem 0.6rem 0.45rem 0;
    border-bottom: 1px solid var(--border);
    vertical-align: top;
  }
  .report-slide {
    margin: 0.6rem 0 1rem;
    min-width: 0;
  }
  .report-slide figcaption {
    font-weight: 650;
    break-after: avoid;
  }
  .report-slide figcaption span {
    font-weight: 400;
    color: var(--muted);
  }

  .options {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.2rem;
  }
  .options li {
    display: flex;
    align-items: center;
    gap: 0.45rem;
  }
  .options li.chosen span {
    font-weight: 700;
  }
  .changed {
    margin-left: 0.35rem;
  }
  .options small,
  .changed {
    font-size: 0.75rem;
    color: var(--muted);
    font-weight: 600;
  }
  .fac {
    display: grid;
    gap: 0.35rem;
    padding: 0.75rem 0.9rem;
    background: var(--fac);
    border-left: 3px solid var(--fac-line);
    border-radius: 0.3rem;
  }
  .fac-label {
    margin: 0;
    font-size: 0.72rem;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    font-weight: 750;
    color: var(--fac-ink);
  }
  .fac .block-label {
    margin-top: 0.35rem;
  }
  .fields {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr));
    gap: 0.5rem 1rem;
    margin: 0;
  }
  .plain-fields div {
    border-color: var(--border) !important;
  }
  .fields div {
    border-top: 1px solid var(--fac-line);
    padding-top: 0.3rem;
  }
  .fields dt {
    font-size: 0.8rem;
    font-weight: 600;
    color: var(--ink);
  }
  .fields dd {
    margin: 0.1rem 0 0;
    font-weight: 700;
    font-size: 1.02rem;
    overflow-wrap: anywhere;
  }
  .fields small {
    display: block;
    font-weight: 450;
    font-size: 0.78rem;
    color: var(--muted);
  }
  .leads {
    margin: 0;
    list-style: disc;
    padding-left: 1.2rem;
    font-size: 0.9rem;
  }
  .doc {
    margin-top: 0.75rem;
  }
  .doc h3 {
    margin: 0;
    font-size: 1rem;
    font-weight: 700;
  }
  .table-wrap {
    overflow-x: auto;
  }
  .vars thead th {
    font-size: 0.75rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--muted);
  }
  .vars th small {
    display: block;
    font-weight: 450;
    color: var(--muted);
    font-size: 0.8rem;
  }
  .vars th[scope='row'] {
    font-weight: 500;
  }
  .not-in-view {
    display: flex;
    gap: 0.6rem;
    align-items: flex-start;
    margin-top: 1.5rem;
    padding: 0.85rem 1rem;
    border: 1.5px dashed var(--border);
    border-radius: 0.6rem;
    font-size: 0.92rem;
  }
  .not-in-view p {
    margin: 0;
  }
  .about {
    border-top: 1px solid var(--border);
    border-bottom: 1px solid var(--border);
  }
  .about-toggle {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    width: 100%;
    min-height: 56px;
    background: none;
    border: 0;
    padding: 0.4rem 0;
    color: inherit;
    text-align: left;
    cursor: pointer;
  }
  .about-toggle span:not(.caret) {
    flex: 1;
    display: grid;
  }
  .about-toggle small {
    font-weight: 450;
    font-size: 0.8rem;
    color: var(--muted);
  }
  .caret.open {
    transform: rotate(90deg);
  }
  .about-list {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.1rem 1rem;
    font-size: 0.9rem;
  }
  .about-list dd {
    margin: 0 0 0.45rem;
  }
  #run-about h3 {
    font-size: 0.95rem;
    margin: 0.9rem 0 0.3rem;
  }
  #run-about ul {
    list-style: disc;
    padding-left: 1.2rem;
    font-size: 0.88rem;
  }
  button:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  @media (min-width: 40rem) {
    .about-list {
      grid-template-columns: minmax(11rem, 1fr) minmax(0, 3fr);
    }
  }
  @media (max-width: 40rem) {
    .facts {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .when {
      flex-basis: 100%;
      margin-left: 0;
    }
    .stats {
      width: 100%;
    }
    .stats div:first-child {
      border-left: 0;
      padding-left: 0;
    }
  }
  @media print {
    .run-report {
      --surface: #fff;
      --ink: #000;
      --muted: #444;
      --border: #bbb;
      --button: #f1f1f1;
      --fac: #fbf6ea;
      --fac-line: #d9b56a;
      --fac-ink: #5c3b00;
      font-family: 'Inter', sans-serif;
      font-size: 10.5pt;
      color: #000;
    }
    .print-only {
      display: inline;
    }
    .link,
    .segmented,
    .pending,
    .caret,
    .details-form {
      display: none !important;
    }
    .audience {
      padding: 0.4rem 0;
    }
    .audience-row {
      display: block;
    }
    .step {
      break-inside: auto;
    }
    .step-head,
    .choice,
    .fields div,
    .vars tr,
    .outcome-card {
      break-inside: avoid;
    }
    h2,
    h3,
    .block-label {
      break-after: avoid;
    }
    .about-toggle {
      min-height: 0;
    }
    .facts {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }
</style>
