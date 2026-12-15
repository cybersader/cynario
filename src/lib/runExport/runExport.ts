/**
 * The run data export, `cynario-run-export/1`, and its spreadsheet (CSV) form.
 *
 * One clean file per played run that a person can read and a script can load: real values (never
 * JSON inside a string), every id next to the label the author wrote, ISO 8601 UTC times, whole
 * seconds, one numbering (steps and slides count from 1, a stacked slide is 2.1), and `null` with a
 * reason next to it whenever a value is missing. The shape is documented in docs/run-export.md.
 *
 * The export is built from the SAME redacted model as the readable report, so the audience setting
 * (Observer-safe or Full facilitator) controls the report, this JSON and the CSV alike. The raw
 * evidence bundle is a separate file and is not changed by anything here.
 */
import type { RunAnswerKind, RunJson, RunOutcome, RunValue } from '@/lib/runtime/runFacts';
import { runValueText } from '@/lib/runtime/runFacts';
import type { VarType } from '@/types/scenario';
import { runExportStem } from './exportName';
import {
  AUDIT_REPORT_ARTIFACT_LABELS,
  auditReportHidesChoice,
  type AuditReport,
  type AuditReportAudience,
  type AuditReportContent,
  type AuditReportText,
} from '@/lib/presentation/presentationAuditReport';

export const RUN_EXPORT_FORMAT = 'cynario-run-export/1' as const;

/** The four choices in a run's Export area. */
export type RunExportChoice = 'preview' | 'report' | 'json' | 'csv' | 'bundle';

/**
 * Why a value is null. Codes are stable; docs/run-export.md explains each one.
 * The withheld codes come from the Observer-safe reconstruction rules.
 */
export type RunExportMissingReason =
  | 'not-recorded'
  | 'facilitator-only'
  | 'not-reached'
  | 'not-established'
  | 'not-on-final-route'
  | 'not-a-plain-value'
  | 'not-typed'
  | 'not-set'
  | 'slides-listed-separately'
  | 'scenario-not-matching'
  | 'scene-not-found'
  | 'display-rules'
  | 'engine-not-reconstructable'
  | 'state-not-recorded'
  | 'reconstruction-failed'
  | 'not-audience-displayable'
  | 'mode-not-reconstructable'
  | 'not-recorded-as-shown';
export type RunExportMissing = Readonly<Record<string, RunExportMissingReason>>;

export type RunExportBasis = 'recorded-authored' | 'reconstructed' | 'authored';

export interface RunExportScenario {
  readonly id: string;
  readonly title: string | null;
  /** Scenario file format version. */
  readonly version: string | null;
  /** Version the author set on the Scenario, for example "1.2"; null when none was set. */
  readonly contentVersion: string | null;
  /** Last edit of the Scenario this run was played against. */
  readonly modified: string | null;
  /** Content fingerprint (sha256-…); changes whenever the content changes. */
  readonly fingerprint: string | null;
  readonly description: string | null;
  readonly author: string | null;
  readonly tags: readonly string[] | null;
  readonly sceneCount: number | null;
  readonly missing?: RunExportMissing;
}

export interface RunExportRun {
  readonly id: string;
  readonly kind: 'presented' | 'solo';
  readonly startedAt: string | null;
  readonly endedAt: string | null;
  readonly durationSeconds: number | null;
  /** Presenter timer total at the last save, when a timer was used. */
  readonly timerSeconds: number | null;
  /** Typed by the facilitator on the review page; never verified. */
  readonly facilitator: string | null;
  readonly participants: {
    readonly count: number | null;
    readonly roles: readonly string[];
  };
  /** Fields above that a person typed rather than Cynario recorded. */
  readonly typedByFacilitator: readonly ('facilitator' | 'participants')[];
  readonly missing?: RunExportMissing;
}

export interface RunExportOutcome {
  readonly reached: boolean;
  /** The words shown to the room, for example "Contained with paper fallback". */
  readonly label: string | null;
  /** Status name, for example "Successful outcome". */
  readonly status: string | null;
  readonly statusType: RunOutcome['statusType'];
  readonly score: number | null;
  readonly scoreBand: string | null;
  readonly feedback: string | null;
  readonly endingScene: { readonly id: string; readonly title: string | null } | null;
  /** Steps on the final saved route. */
  readonly pathLength: number | null;
  /** Distinct Scenes visited. */
  readonly scenesVisited: number;
  readonly missing?: RunExportMissing;
}

export interface RunExportSlide {
  /** "2" or, for a stacked slide, "2.1". Counts from 1. */
  readonly number: string;
  readonly slide: number;
  /** Position in a vertical stack, from 1; null when the slide is not stacked. */
  readonly stacked: number | null;
  /** Build step within the slide, from 1; null when the slide has no build steps. */
  readonly buildStep: number | null;
  /** Horizontal slides in the deck. */
  readonly of: number | null;
  readonly title: string | null;
  readonly text: string | null;
  readonly basis: RunExportBasis | null;
  /** When the slide was shown; null for solo runs played before slide times were kept. */
  readonly shownAt: string | null;
  readonly missing?: RunExportMissing;
}

export interface RunExportOption {
  readonly id: string;
  readonly label: string | null;
  readonly enabled: boolean;
  readonly chosen: boolean;
  readonly missing?: RunExportMissing;
}

export interface RunExportAnswer {
  readonly id: string;
  readonly label: string;
  readonly variable: string | null;
  readonly kind: RunAnswerKind;
  readonly value: RunJson;
  readonly missing?: RunExportMissing;
}

export interface RunExportVariableChange {
  readonly id: string;
  readonly label: string | null;
  readonly type: VarType | null;
  readonly before: RunJson;
  readonly after: RunJson;
  readonly missing?: RunExportMissing;
}

export interface RunExportStep {
  /** Counts from 1, in the order the Scenes were shown. */
  readonly number: number;
  readonly scene: {
    readonly id: string;
    readonly title: string | null;
    readonly mode: string | null;
    /** 1 on the first visit to this Scene, 2 on a revisit, and so on. */
    readonly visit: number;
  };
  readonly enteredAt: string | null;
  readonly durationSeconds: number | null;
  readonly ending: boolean | null;
  readonly shown: {
    readonly text: string | null;
    readonly basis: RunExportBasis | null;
  };
  readonly slides: readonly RunExportSlide[];
  readonly options: readonly RunExportOption[] | null;
  readonly choice: {
    readonly id: string;
    readonly label: string | null;
    /** False when the choice was taken and later undone. */
    readonly onFinalRoute: boolean;
  } | null;
  readonly answers: readonly RunExportAnswer[] | null;
  readonly variablesChanged: readonly RunExportVariableChange[] | null;
  readonly facilitator: {
    readonly presenterNotes: string | null;
    readonly perspectiveContext: string | null;
    readonly aiGuidance: string | null;
    readonly slideNotes: readonly string[];
    readonly options: readonly {
      readonly id: string;
      readonly label: string | null;
      readonly shown: boolean;
      readonly chosen: boolean;
      readonly leadsTo: readonly { readonly id: string; readonly title: string | null }[];
    }[];
  } | null;
  readonly missing?: RunExportMissing;
}

export interface RunExportVariable {
  readonly id: string;
  readonly label: string | null;
  readonly type: VarType | null;
  readonly description: string | null;
  readonly initial: RunJson;
  readonly final: RunJson;
  readonly changed: boolean;
  readonly missing?: RunExportMissing;
}

/**
 * Who the file is for. `participant` is a solo run's own record: what the player was shown, chose
 * and typed, without facilitator notes, support documents or final variables.
 */
export type RunExportAudience = AuditReportAudience | 'participant';

export interface RunExportV1 {
  readonly format: typeof RUN_EXPORT_FORMAT;
  readonly exportedAt: string;
  readonly audience: RunExportAudience;
  readonly scenario: RunExportScenario;
  readonly run: RunExportRun;
  readonly outcome: RunExportOutcome;
  readonly steps: readonly RunExportStep[];
  readonly variables: readonly RunExportVariable[] | null;
  readonly supportDocuments: readonly { readonly title: string; readonly content: string }[] | null;
  readonly scenesNotPresented:
    | readonly {
        readonly id: string;
        readonly title: string;
        readonly content: string;
        readonly presenterNotes: string | null;
      }[]
    | null;
  readonly integrity: {
    readonly evidenceFile: string | null;
    readonly evidenceSha256: string | null;
    readonly evidenceFormat: string | null;
    readonly scenarioMatch: string;
    /** Items the Observer-safe rules could not establish as shown. */
    readonly withheldCount: number;
    readonly coverage: readonly { readonly record: string; readonly status: string }[];
    readonly limits: readonly { readonly id: string; readonly text: string }[];
  };
  readonly missing?: RunExportMissing;
}

/** Facilitator-typed details stored with a run on this device. */
export interface RunTypedDetails {
  readonly facilitator: string | null;
  readonly participantCount: number | null;
  readonly participantRoles: readonly string[];
}
export const EMPTY_RUN_DETAILS: RunTypedDetails = Object.freeze({
  facilitator: null,
  participantCount: null,
  participantRoles: Object.freeze([]) as readonly string[],
});

/** Formatted HTML that only the readable report uses; never part of the JSON or CSV. */
export interface RunReportDisplay {
  readonly unvisitedPages?: import('./unvisitedAppendix').UnvisitedPages;
  readonly narrativeMap?: import('./runNarrativeMap').RunNarrativeMapData | null;
  readonly handoutNotes?: readonly (readonly (string | null)[])[];
  readonly slideVisuals?: readonly (readonly (string | null)[])[];
  /** True where a recorded slide's visual is the authored reference (Full facilitator), not the
   * participant window's view. Labelled once per scene, outside the slide. */
  readonly slideReferences?: readonly (readonly boolean[])[];
  /** Solo runs only: true for a step whose visit recorded which slides were shown (runs played
   * after slide times were kept). Those visits list recorded slides like a presented run. */
  readonly slideRecorded?: readonly boolean[];
  /** Solo visits without a slide record only: each authored slide's build drawn step by step,
   * aligned to `slideVisuals`; null for a slide without build steps. */
  readonly slideStepVisuals?: readonly (readonly (
    | { readonly step: number; readonly html: string | null }[]
    | null
  )[])[];
  /** Build states of each recorded slide's authored source, aligned to `slideVisuals`. */
  readonly slideSteps?: readonly (readonly (number | null)[])[];
  /** Each step's deck theme name (Slides scenes only), for printed slide stages. */
  readonly deckThemes?: readonly (string | null)[];
  readonly historicalVisualsUnavailable?: boolean;
  readonly stepShown: readonly (string | null)[];
  readonly stepNotes: readonly {
    readonly presenterNotes: string | null;
    readonly perspectiveContext: string | null;
    readonly aiGuidance: string | null;
  }[];
  readonly supportDocuments: readonly (string | null)[];
}

/** The readable report's model: the export, plus display HTML admitted by the audience allowlist. */
export interface RunReport {
  readonly data: RunExportV1;
  readonly display: RunReportDisplay;
}

// ---- Helpers ----

function seconds(ms: number | null): number | null {
  return ms === null || !Number.isFinite(ms) ? null : Math.max(0, Math.round(ms / 1000));
}
function between(start: string | null, end: string | null): number | null {
  if (!start || !end) return null;
  const a = Date.parse(start);
  const b = Date.parse(end);
  return Number.isFinite(a) && Number.isFinite(b) ? seconds(b - a) : null;
}
function iso(value: string | null): string | null {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}
function withMissing<T extends object>(
  value: T,
  missing: Record<string, RunExportMissingReason>
): T {
  return Object.keys(missing).length ? { ...value, missing } : value;
}
function plain(value: RunValue, key: string, missing: Record<string, RunExportMissingReason>) {
  if (value.ok) return value.value;
  missing[key] = 'not-a-plain-value';
  return null;
}
function textOf(
  value: AuditReportText | AuditReportContent,
  key: string,
  missing: Record<string, RunExportMissingReason>
): { text: string | null; basis: RunExportBasis | null } {
  if (value.status === 'see-slides') {
    missing[key] = 'slides-listed-separately';
    return { text: null, basis: null };
  }
  if (value.status === 'withheld') {
    missing[key] = value.reason;
    return { text: null, basis: null };
  }
  return { text: value.text, basis: value.status };
}

/** One slide number everywhere: "2", or "2.1" for the first slide in a vertical stack. */
export function slideNumber(
  horizontal: number,
  vertical: number,
  stackSize: number | null
): string {
  const stacked = vertical > 0 || (stackSize !== null && stackSize > 1);
  return stacked ? `${horizontal + 1}.${vertical + 1}` : String(horizontal + 1);
}
export function slideNumberText(
  slide: Pick<RunExportSlide, 'number' | 'of' | 'buildStep'>
): string {
  return `Slide ${slide.number}${slide.of !== null ? ` of ${slide.of}` : ''}${slide.buildStep !== null ? `, step ${slide.buildStep}` : ''}`;
}

// ---- Builder for presented runs ----

export interface RunExportFromReportInput {
  readonly report: AuditReport;
  readonly kind?: 'presented' | 'solo';
  readonly details?: RunTypedDetails;
  readonly exportedAt: string;
}

/** Build the run data and the readable report model from one prepared, redacted audit report. */
export function runReportFromAudit(input: RunExportFromReportInput): RunReport {
  const { report } = input;
  const full = report.audience === 'full-facilitator';
  const details = input.details ?? EMPTY_RUN_DETAILS;
  const run = report.run;
  const rootMissing: Record<string, RunExportMissingReason> = {};

  const scenarioMissing: Record<string, RunExportMissingReason> = {};
  if (!run.scenario.title) scenarioMissing.title = 'scenario-not-matching';
  if (run.scenario.contentVersion === null)
    scenarioMissing.contentVersion = run.scenario.title ? 'not-set' : 'scenario-not-matching';
  if (!full) {
    scenarioMissing.description = 'facilitator-only';
    scenarioMissing.author = 'facilitator-only';
    scenarioMissing.tags = 'facilitator-only';
  } else {
    if (run.scenario.description === null) scenarioMissing.description = 'not-recorded';
    if (run.scenario.author === null) scenarioMissing.author = 'not-recorded';
    if (run.scenario.tags === null) scenarioMissing.tags = 'not-recorded';
  }
  const scenario: RunExportScenario = withMissing(
    {
      id: report.evidence.scenarioId,
      title: run.scenario.title,
      version: run.scenario.schemaVersion,
      contentVersion: run.scenario.contentVersion,
      modified: iso(run.scenario.modified),
      fingerprint: run.scenario.fingerprint,
      description: run.scenario.description,
      author: run.scenario.author,
      tags: run.scenario.tags,
      sceneCount: run.scenario.sceneCount,
    },
    scenarioMissing
  );

  const runMissing: Record<string, RunExportMissingReason> = {};
  const startedAt = iso(run.startedAt);
  const endedAt = iso(run.endedAt);
  if (!startedAt) runMissing.startedAt = 'not-recorded';
  if (!endedAt) runMissing.endedAt = 'not-recorded';
  const durationSeconds = between(startedAt, endedAt);
  if (durationSeconds === null) runMissing.durationSeconds = 'not-recorded';
  const timerSeconds = report.summary.timer ? seconds(report.summary.timer.accumulatedMs) : null;
  if (timerSeconds === null) runMissing.timerSeconds = 'not-recorded';
  if (!details.facilitator) runMissing.facilitator = 'not-typed';
  const runData: RunExportRun = withMissing(
    {
      id: report.evidence.runId,
      kind: input.kind ?? 'presented',
      startedAt,
      endedAt,
      durationSeconds,
      timerSeconds,
      facilitator: details.facilitator,
      participants: {
        count: details.participantCount,
        roles: [...details.participantRoles],
      },
      typedByFacilitator: ['facilitator', 'participants'] as const,
    },
    runMissing
  );

  const visitsByScene = new Set(report.visits.map((visit) => visit.sceneId));
  const outcomeMissing: Record<string, RunExportMissingReason> = {};
  const o = run.outcome;
  if (!o) outcomeMissing.reached = 'not-established';
  else if (!o.reached) {
    for (const key of ['label', 'status', 'statusType', 'score', 'scoreBand', 'feedback'])
      outcomeMissing[key] = 'not-reached';
  } else {
    if (o.score === null) outcomeMissing.score = 'not-recorded';
    if (o.scoreBand === null) outcomeMissing.scoreBand = 'not-recorded';
    if (o.feedback === null) outcomeMissing.feedback = 'not-recorded';
  }
  if (run.pathLength === null) outcomeMissing.pathLength = 'not-established';
  const endingVisit =
    o?.reached && o.endingSceneId
      ? [...report.visits].reverse().find((visit) => visit.sceneId === o.endingSceneId)
      : undefined;
  const outcome: RunExportOutcome = withMissing(
    {
      reached: !!o?.reached,
      label: o?.reached ? o.label : null,
      status: o?.reached ? o.status : null,
      statusType: o?.reached ? o.statusType : null,
      score: o?.reached ? o.score : null,
      scoreBand: o?.reached ? o.scoreBand : null,
      feedback: o?.reached ? o.feedback : null,
      endingScene:
        o?.reached && o.endingSceneId
          ? {
              id: o.endingSceneId,
              title:
                endingVisit && endingVisit.title.status !== 'withheld'
                  ? endingVisit.title.text
                  : null,
            }
          : null,
      pathLength: run.pathLength,
      scenesVisited: visitsByScene.size,
    },
    outcomeMissing
  );

  const stepShown: (string | null)[] = [];
  const stepNotes: RunReportDisplay['stepNotes'][number][] = [];
  const steps: RunExportStep[] = report.visits.map((visit, index) => {
    const missing: Record<string, RunExportMissingReason> = {};
    const title = textOf(visit.title, 'scene.title', missing);
    const shown = textOf(visit.content, 'shown', missing);
    const durationSeconds = seconds(visit.durationMs);
    if (durationSeconds === null) missing.durationSeconds = 'not-recorded';
    if (visit.terminal === null) missing.ending = 'not-established';
    const slides: RunExportSlide[] = visit.slides.map((slide) => {
      const slideMissing: Record<string, RunExportMissingReason> = {};
      const body = textOf(slide.content, 'text', slideMissing);
      if (slide.label === null) slideMissing.title = slideMissing.text ?? 'not-recorded';
      if (slide.deckSlides === null) slideMissing.of = 'not-established';
      return withMissing(
        {
          number: slideNumber(slide.horizontal, slide.vertical, slide.stackSize),
          slide: slide.horizontal + 1,
          stacked: slide.vertical > 0 || (slide.stackSize ?? 1) > 1 ? slide.vertical + 1 : null,
          buildStep: slide.step ? slide.step + 1 : null,
          of: slide.deckSlides,
          title: slide.label,
          text: body.text,
          basis: body.basis,
          shownAt: iso(slide.recordedAt) ?? slide.recordedAt,
        },
        slideMissing
      );
    });
    const options = visit.options
      ? visit.options.map((option) => {
          const optionMissing: Record<string, RunExportMissingReason> = {};
          const label = textOf(option.label, 'label', optionMissing);
          return withMissing(
            {
              id: option.outputId,
              label: label.text,
              enabled: option.enabled,
              chosen: option.chosen,
            },
            optionMissing
          );
        })
      : null;
    if (!options) missing.options = 'not-recorded';
    let choice: RunExportStep['choice'] = null;
    if (visit.choice.status === 'recorded') {
      const label = textOf(visit.choice.label, 'choice.label', missing);
      choice = {
        id: visit.choice.outputId,
        label: label.text,
        onFinalRoute: visit.choice.standing,
      };
    } else if (visit.choice.status === 'not-established' && !auditReportHidesChoice(visit))
      missing.choice = 'not-established';
    const f = visit.facilitator;
    let answers: RunExportAnswer[] | null = null;
    let variablesChanged: RunExportVariableChange[] | null = null;
    if (!full) {
      missing.answers = 'facilitator-only';
      missing.variablesChanged = 'facilitator-only';
      missing.facilitator = 'facilitator-only';
    } else if (!f || f.answers === null || f.variableChanges === null) {
      missing.answers = 'not-on-final-route';
      missing.variablesChanged = 'not-on-final-route';
      if (!f) missing.facilitator = 'scene-not-found';
    } else {
      answers = f.answers.map((answer) => {
        const answerMissing: Record<string, RunExportMissingReason> = {};
        const value = plain(answer.value, 'value', answerMissing);
        return withMissing(
          {
            id: answer.id,
            label: answer.label,
            variable: answer.variable,
            kind: answer.kind,
            value,
          },
          answerMissing
        );
      });
      variablesChanged = f.variableChanges.map((change) => {
        const changeMissing: Record<string, RunExportMissingReason> = {};
        return withMissing(
          {
            id: change.id,
            label: change.label,
            type: change.type,
            before: plain(change.before, 'before', changeMissing),
            after: plain(change.after, 'after', changeMissing),
          },
          changeMissing
        );
      });
    }
    stepShown[index] = visit.contentHtml;
    stepNotes[index] = {
      presenterNotes: f?.html.presenterNotes ?? null,
      perspectiveContext: f?.html.perspectiveContext ?? null,
      aiGuidance: f?.html.aiGuidance ?? null,
    };
    return withMissing(
      {
        number: index + 1,
        scene: {
          id: visit.sceneId,
          title: title.text,
          mode: visit.sceneMode,
          visit: visit.sceneVisit,
        },
        enteredAt: iso(visit.firstRecordedAt),
        durationSeconds,
        ending: visit.terminal,
        shown,
        slides,
        options,
        choice,
        answers,
        variablesChanged,
        facilitator: f
          ? {
              presenterNotes: f.presenterNotes,
              perspectiveContext: f.perspectiveContext,
              aiGuidance: f.aiGuidance,
              slideNotes: [...f.slideNotes],
              options: f.authoredOptions.map((option) => ({
                id: option.outputId,
                label: option.label,
                shown: option.displayed,
                chosen: option.chosen,
                leadsTo: option.destinations.map((d) => ({ id: d.sceneId, title: d.title })),
              })),
            }
          : null,
      },
      missing
    );
  });

  let variables: RunExportVariable[] | null = null;
  if (!full) rootMissing.variables = 'facilitator-only';
  else if (!run.variables) rootMissing.variables = 'not-established';
  else
    variables = run.variables.map((variable) => {
      const missing: Record<string, RunExportMissingReason> = {};
      return withMissing(
        {
          id: variable.id,
          label: variable.label,
          type: variable.type,
          description: variable.description,
          initial: plain(variable.initial, 'initial', missing),
          final: plain(variable.final, 'final', missing),
          changed: variable.changed,
        },
        missing
      );
    });
  if (!full) {
    rootMissing.supportDocuments = 'facilitator-only';
    rootMissing.scenesNotPresented = 'facilitator-only';
  } else if (!report.facilitator) {
    rootMissing.supportDocuments = 'scenario-not-matching';
    rootMissing.scenesNotPresented = 'scenario-not-matching';
  }

  const data: RunExportV1 = withMissing(
    {
      format: RUN_EXPORT_FORMAT,
      exportedAt: iso(input.exportedAt) ?? input.exportedAt,
      audience: report.audience,
      scenario,
      run: runData,
      outcome,
      steps,
      variables,
      supportDocuments: report.facilitator
        ? report.facilitator.supportDocuments.map((doc) => ({
            title: doc.title,
            content: doc.content,
          }))
        : null,
      scenesNotPresented: report.facilitator
        ? report.facilitator.unvisitedScenes.map((scene) => ({
            id: scene.sceneId,
            title: scene.title,
            content: scene.content,
            presenterNotes: scene.presenterNotes,
          }))
        : null,
      integrity: {
        evidenceFile: report.evidence.bundleFilename || null,
        evidenceSha256: report.evidence.bundleDigest || null,
        evidenceFormat: report.evidence.bundleFormat || null,
        scenarioMatch: report.evidence.scenarioStatus,
        withheldCount: report.withheldCount,
        coverage: report.coverage.map((item) => ({
          record: AUDIT_REPORT_ARTIFACT_LABELS[item.artifact],
          status: item.text,
        })),
        limits: report.limits.map((limit) => ({ id: limit.id, text: limit.text })),
      },
    },
    rootMissing
  );
  return {
    data,
    display: {
      ...(report.facilitator
        ? {
            narrativeMap: report.facilitator.narrativeMap ?? null,
            unvisitedPages: report.facilitator.unvisitedPages,
          }
        : {}),
      ...(full
        ? { handoutNotes: report.visits.map((v) => v.slides.map((s) => s.handoutNote ?? null)) }
        : {}),
      slideVisuals: report.visits.map((v) => v.slides.map((s) => s.visualHtml ?? null)),
      slideReferences: report.visits.map((v) => v.slides.map((s) => s.visualReference === true)),
      slideSteps: report.visits.map((v) => v.slides.map((s) => s.buildSteps ?? null)),
      deckThemes: report.visits.map((v) => v.deckTheme ?? null),
      stepShown,
      stepNotes,
      supportDocuments: report.facilitator ? [...report.facilitator.supportDocumentsHtml] : [],
    },
  };
}

// ---- Serializers ----

export function runExportJson(data: RunExportV1): string {
  return `${JSON.stringify(data, null, 2)}\n`;
}

export const RUN_EXPORT_CSV_COLUMNS = [
  'step',
  'scene_id',
  'scene',
  'mode',
  'entered_at',
  'duration_seconds',
  'row_type',
  'item_id',
  'label',
  'value',
  'previous_value',
] as const;

/** Spreadsheet cell: quoted, and a leading formula character is neutralised. */
function cell(value: string | number | null): string {
  if (value === null) return '';
  let text = String(value);
  if (typeof value !== 'number' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) || text !== String(value) ? `"${text.replace(/"/g, '""')}"` : text;
}
function jsonText(value: RunJson, missing: RunExportMissingReason | undefined): string {
  if (missing) return `Not shown (${missing.replaceAll('-', ' ')})`;
  return runValueText({ ok: true, value });
}

/**
 * One Scenario row with the author-set version (empty when none was set), then one row per step,
 * then one per slide, choice, answer and variable change in that step.
 */
export function runExportCsv(data: RunExportV1): string {
  const rows: (string | number | null)[][] = [[...RUN_EXPORT_CSV_COLUMNS]];
  rows.push([
    null,
    null,
    null,
    null,
    null,
    null,
    'scenario',
    'contentVersion',
    'Scenario version',
    data.scenario.contentVersion,
    null,
  ]);
  // The facts the file name is built from, so a renamed or attached CSV still says what it is.
  const meta = (type: string, id: string, label: string, value: string | null) =>
    rows.push([null, null, null, null, null, null, type, id, label, value, null]);
  meta('scenario', 'title', 'Scenario title', data.scenario.title);
  meta('run', 'id', 'Run id', data.run.id);
  meta('run', 'kind', 'Run kind', data.run.kind);
  meta('run', 'startedAt', 'Run started', data.run.startedAt);
  meta('run', 'audience', 'Audience', data.audience);
  for (const step of data.steps) {
    const base = [
      step.number,
      step.scene.id,
      step.scene.title ??
        `(${(step.missing?.['scene.title'] ?? 'not-recorded').replaceAll('-', ' ')})`,
      step.scene.mode,
      step.enteredAt,
      step.durationSeconds,
    ];
    rows.push([
      ...base,
      'step',
      step.scene.id,
      step.ending ? 'Ending Scene' : 'Scene shown',
      step.shown.text,
      null,
    ]);
    for (const slide of step.slides)
      rows.push([...base, 'slide', slide.number, slideNumberText(slide), slide.title, null]);
    if (step.choice)
      rows.push([
        ...base,
        'choice',
        step.choice.id,
        step.choice.onFinalRoute ? 'Choice made' : 'Choice made, later undone',
        step.choice.label ??
          `(label not included: ${(step.missing?.['choice.label'] ?? 'not-recorded').replaceAll('-', ' ')})`,
        null,
      ]);
    for (const answer of step.answers ?? [])
      rows.push([
        ...base,
        'answer',
        answer.id,
        answer.label,
        jsonText(answer.value, answer.missing?.value),
        null,
      ]);
    for (const change of step.variablesChanged ?? [])
      rows.push([
        ...base,
        'variable',
        change.id,
        change.label ?? change.id,
        jsonText(change.after, change.missing?.after),
        jsonText(change.before, change.missing?.before),
      ]);
  }
  if (data.outcome.reached)
    rows.push([
      null,
      data.outcome.endingScene?.id ?? null,
      data.outcome.endingScene?.title ?? null,
      null,
      data.run.endedAt,
      data.run.durationSeconds,
      'outcome',
      'outcome',
      data.outcome.label ?? 'Outcome',
      [
        data.outcome.status,
        data.outcome.score !== null ? `score ${data.outcome.score}` : null,
        data.outcome.scoreBand,
      ]
        .filter(Boolean)
        .join(', '),
      null,
    ]);
  for (const variable of data.variables ?? [])
    rows.push([
      null,
      null,
      null,
      null,
      null,
      null,
      'final_variable',
      variable.id,
      variable.label ?? variable.id,
      jsonText(variable.final, variable.missing?.final),
      jsonText(variable.initial, variable.missing?.initial),
    ]);
  return rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

/**
 * Descriptive filename for the run data or spreadsheet: the same stem as the readable report's
 * Save as PDF name. Built only from fields this export itself carries (see `exportName.ts`).
 */
export function runExportFilename(data: RunExportV1, extension: 'json' | 'csv'): string {
  return `${runExportBasename(data)}.${extension}`;
}

/**
 * Shared stem of the readable report, run data and spreadsheet for one run and audience, for
 * example `harbor-drill-v2-2026-12-03-solo-participant-7c4a92`. Save as PDF uses it as the page
 * title while printing, since browsers suggest the document title as the PDF filename. The
 * Scenario title and version appear only as this export shows them (a solo run whose Scenario
 * changed since has no version), never typed details such as facilitator or participant names.
 */
export function runExportBasename(data: RunExportV1): string {
  return runExportStem({
    title: data.scenario.title,
    contentVersion: data.scenario.contentVersion,
    startedAt: data.run.startedAt,
    kind: data.run.kind,
    label: data.audience,
    runId: data.run.id,
  });
}
