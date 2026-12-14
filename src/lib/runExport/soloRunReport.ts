import { runNarrativeMap } from '@/lib/runExport/runNarrativeMap';
import { unvisitedPages } from '@/lib/runExport/unvisitedAppendix';
/**
 * The run report model for a solo Player run, in the same `cynario-run-export/1` shape as a
 * presented run, so one report, one JSON file and one spreadsheet serve both.
 *
 * A solo run has no presentation event log: the saved PlayLog is the record. What each Scene showed
 * is rebuilt from the saved run state through the participant display's renderer and the audience
 * allowlist; times come from the optional per-step `at` stamps (older runs have none).
 */
import { readContentVersion } from '@/lib/scenarioContentVersion';
import { getNodeOutputs, type Scenario } from '@/types/scenario';
import type { MarkupParserId } from '@/lib/markup/parser';
import { buildContext, gateOutput } from '@/lib/runtime/playerRuntime';
import { isPlayTerminal } from '@/lib/runtime/resultSummary';
import { deriveRunFacts } from '@/lib/runtime/runFacts';
import { renderAudienceSlideBody } from '@/lib/presentation/audience/surface';
import { fitReportGraphics } from './staticReportVisual';
import { facilitatorDeckReferences, facilitatorSlideReference } from './facilitatorSlideReference';
import { parseDeck, type SubSlide } from '@/lib/slides/parseDeck';
import { slideStepCount } from '@/lib/slides/steps';
import {
  renderReportBody,
  renderStateAuthoredHtml,
  reportSlideLabel,
  resolvedDeckSurfaces,
  resolvedTitle,
} from '@/lib/presentation/presentationAuditReport';
import type { SoloRunV1 } from '@/lib/runHistory/soloRuns';
import {
  readRunSlideTimes,
  type RunSlideShown,
  type RunSlideTimes,
} from '@/lib/runHistory/runSlideTimes';
import {
  EMPTY_RUN_DETAILS,
  RUN_EXPORT_FORMAT,
  slideNumber,
  type RunExportMissingReason,
  type RunExportSlide,
  type RunExportStep,
  type RunExportVariable,
  type RunReport,
  type RunReportDisplay,
  type RunTypedDetails,
} from './runExport';

export type SoloRunAudience = 'participant' | 'full-facilitator';

type AuthoredStepVisual = { readonly step: number; readonly html: string | null };
/** Reveal steps drawn per authored slide; the finished slide is always drawn on top of these. */
const MAX_AUTHORED_STEPS = 24;
function authoredLastStep(sub: Parameters<typeof slideStepCount>[0]): number {
  try {
    const count = slideStepCount(sub);
    return Number.isSafeInteger(count) && count > 0 ? count : 0;
  } catch {
    return 0;
  }
}

/** Build states of an authored slide (opening view plus each reveal step), as presented runs
 * record them; null when the source cannot be read. */
function authoredStepTotal(sub: Parameters<typeof slideStepCount>[0]): number | null {
  try {
    const count = slideStepCount(sub);
    return Number.isSafeInteger(count) && count >= 0 ? count + 1 : null;
  } catch {
    return null;
  }
}

/** Template bindings or tags: such a deck depends on the run's state. */
const BINDINGS = /\{\{|\{%/;

function withMissing<T extends object>(
  value: T,
  missing: Record<string, RunExportMissingReason>
): T {
  return Object.keys(missing).length ? { ...value, missing } : value;
}
function seconds(from: string | null | undefined, to: string | null | undefined): number | null {
  if (!from || !to) return null;
  const ms = Date.parse(to) - Date.parse(from);
  return Number.isFinite(ms) ? Math.max(0, Math.round(ms / 1000)) : null;
}
const nonblank = (value: string | undefined | null) => (value && value.trim() ? value : null);

export interface SoloRunReportInput {
  readonly scenario: Scenario;
  readonly run: SoloRunV1;
  readonly audience: SoloRunAudience;
  readonly details?: RunTypedDetails;
  readonly exportedAt: string;
  /** The slide positions this run recorded per Slides scene visit. Defaults to this device's
   * record for the run; null or a visit without a record lists the authored slides instead. */
  readonly slideTimes?: RunSlideTimes | null;
}

/** Null when the saved log no longer replays against this Scenario. */
export function runReportFromSolo(input: SoloRunReportInput): RunReport | null {
  const { scenario, run } = input;
  const log = run.playLog;
  const full = input.audience === 'full-facilitator';
  const details = input.details ?? EMPTY_RUN_DETAILS;
  const facts = deriveRunFacts(scenario, log);
  if (!facts) return null;
  const declared = scenario.settings?.markup;
  const engine: MarkupParserId | null = declared?.v === 1 ? declared.engine : null;
  const nodes = new Map(scenario.nodes.map((node) => [node.id, node]));
  const titleOf = (id: string) => nodes.get(id)?.data.title ?? null;
  const timed = log.steps.some((step) => step.at);
  const endedAt = log.modified ?? run.updatedAt;
  const stepShown: (string | null)[] = [];
  const stepNotes: RunReportDisplay['stepNotes'][number][] = [];
  const matchingRevision =
    !!run.scenarioModified && run.scenarioModified === scenario.meta.modified;
  const slideVisuals: (string | null)[][] = [];
  const slideStepVisuals: (AuthoredStepVisual[] | null)[][] = [];
  const deckThemes: (string | null)[] = [];
  const handoutNotes: (string | null)[][] = [];
  const slideSteps: (number | null)[][] = [];
  const slideRecorded: boolean[] = [];
  const slideTimes =
    input.slideTimes !== undefined ? input.slideTimes : readRunSlideTimes(scenario.id, log.created);
  let withheldCount = 0;
  const shownTitles = new Map<string, string>();
  // Support documents read with the run's state where it ended (the last saved step).
  const lastFacts = facts.steps.at(-1);
  const endContext = lastFacts ? buildContext(scenario, lastFacts.entered) : null;

  const steps: RunExportStep[] = log.steps.map((step, index) => {
    const missing: Record<string, RunExportMissingReason> = {};
    const node = nodes.get(step.nodeId) ?? null;
    const stepFacts = facts.steps[index];
    const ctx = buildContext(scenario, stepFacts.entered);
    const outputs = node ? getNodeOutputs(node) : [];
    let title: string | null = null;
    if (!node) missing['scene.title'] = 'scene-not-found';
    else {
      // As the player showed it; never an unresolved tag or both arms of a conditional.
      title = resolvedTitle(engine, node.data.title, ctx);
      if (title === null) missing['scene.title'] = 'engine-not-reconstructable';
      else if (title !== node.data.title && !shownTitles.has(node.id))
        shownTitles.set(node.id, title);
    }
    const mode = node?.data.sceneMode ?? null;
    let shownText: string | null = null;
    let shownHtml: string | null = null;
    if (!node) missing.shown = 'scene-not-found';
    else if (mode === 'slides') missing.shown = 'slides-listed-separately';
    else {
      const body = renderReportBody(
        engine,
        node.data.content,
        ctx,
        new Set(outputs.map((output) => output.id)),
        full
      );
      if (body.ok) {
        shownText = body.text;
        shownHtml = body.html;
      } else {
        missing.shown = body.reason;
        withheldCount += 1;
      }
    }
    const deck = node && mode === 'slides' ? parseDeck(node.data.content) : null;
    deckThemes[index] = deck?.head.theme ?? null;
    const visit = 1 + log.steps.slice(0, index).filter((s) => s.nodeId === step.nodeId).length;
    // What this visit recorded, limited to positions the current deck still has. A visit with
    // no record (runs played before slide times were kept) lists the authored slides instead.
    const shownEvents: { event: RunSlideShown; sub: SubSlide }[] = [];
    if (deck && node)
      for (const event of slideTimes?.(node.id, visit) ?? []) {
        const sub = deck.slides[event.horizontal]?.stack[event.vertical];
        if (sub) shownEvents.push({ event, sub });
      }
    const recorded = shownEvents.length > 0;
    slideRecorded[index] = recorded;
    // Each surface as the player materialized it with the state on entering this visit
    // (conditionals, variables and notes resolved). Absent when it cannot be resolved faithfully.
    const shown =
      deck && node
        ? resolvedDeckSurfaces(engine, deck, node.data.content, ctx)
        : new Map<SubSlide, SubSlide>();
    const label = (sub: SubSlide, at = 0) => {
      const surface = shown.get(sub);
      return surface ? reportSlideLabel(surface.content, at) : null;
    };
    // Only a matching revision is drawn, so a changed deck is never attributed to the run.
    if (full && matchingRevision && deck && node) {
      const bound = BINDINGS.test(node.data.content);
      // A bound deck is drawn from the resolved surfaces, so the conditional parts the player
      // saw are printed. Only a surface that cannot be resolved uses the static reference.
      const refs = bound ? facilitatorDeckReferences(deck) : null;
      const visual = (sub: SubSlide, at: number) => {
        const source = shown.get(sub)?.content ?? null;
        const html = source !== null ? renderAudienceSlideBody(source, at) : null;
        if (html?.trim()) return fitReportGraphics(html);
        return facilitatorSlideReference(source ?? (refs ? refs.get(sub) : sub.content), at);
      };
      const note = (sub: SubSlide) => shown.get(sub)?.note ?? null;
      if (recorded) {
        // Drawn like a presented run: one visual per recorded position at its recorded step.
        handoutNotes[index] = shownEvents.map(({ sub }) => note(sub));
        slideVisuals[index] = shownEvents.map(({ event, sub }) => visual(sub, event.step));
        slideStepVisuals[index] = shownEvents.map(() => null);
      } else {
        const surfaces = deck.slides.flatMap((slide) => slide.stack);
        handoutNotes[index] = surfaces.map((sub) => note(sub));
        slideVisuals[index] = surfaces.map((sub) => visual(sub, 0));
        // The run did not record reveal steps, so the authored build is drawn: every step up
        // to a cap, and always the finished slide.
        slideStepVisuals[index] = surfaces.map((sub) => {
          const last = authoredLastStep(sub);
          if (last < 1) return null;
          const at = Array.from({ length: Math.min(last, MAX_AUTHORED_STEPS - 1) }, (_, i) => i);
          return [...at, last].map((s) => ({ step: s, html: visual(sub, s) }));
        });
      }
    } else {
      slideVisuals[index] = [];
      slideStepVisuals[index] = [];
    }
    slideSteps[index] = recorded ? shownEvents.map(({ sub }) => authoredStepTotal(sub)) : [];
    const slides: RunExportSlide[] = !deck
      ? []
      : recorded
        ? shownEvents.map(({ event, sub }) => {
            const stackSize = deck.slides[event.horizontal].stack.length;
            return {
              number: slideNumber(event.horizontal, event.vertical, stackSize),
              slide: event.horizontal + 1,
              stacked: stackSize > 1 ? event.vertical + 1 : null,
              buildStep: event.step ? event.step + 1 : null,
              of: deck.slides.length,
              title: label(sub, event.step),
              text: null,
              basis: null,
              shownAt: event.at,
              missing: {
                text: 'not-recorded',
                ...(shown.has(sub) ? {} : { title: 'engine-not-reconstructable' }),
              } as Record<string, RunExportMissingReason>,
            };
          })
        : deck.slides.flatMap((slide, horizontal) =>
            slide.stack.map((sub, vertical) => ({
              number: slideNumber(horizontal, vertical, slide.stack.length),
              slide: horizontal + 1,
              stacked: slide.stack.length > 1 ? vertical + 1 : null,
              buildStep: null,
              of: deck.slides.length,
              title: label(sub),
              text: null,
              basis: null,
              shownAt: null,
              missing: {
                shownAt: 'not-recorded',
                text: 'not-recorded',
                ...(shown.has(sub) ? {} : { title: 'engine-not-reconstructable' }),
              } as Record<string, RunExportMissingReason>,
            }))
          );
    const options = node
      ? outputs.flatMap((output) => {
          const gate = gateOutput(scenario, node.id, output, stepFacts.entered, ctx);
          return gate.visible
            ? [
                {
                  id: output.id,
                  label: output.label ?? null,
                  enabled: gate.enabled,
                  chosen: output.id === step.choice,
                },
              ]
            : [];
        })
      : null;
    const chosen = step.choice
      ? (outputs.find((output) => output.id === step.choice)?.label ??
        (step.choice === 'continue' ? 'Continue' : null))
      : null;
    const enteredAt = step.at ?? null;
    if (!enteredAt) missing.enteredAt = 'not-recorded';
    const durationSeconds = seconds(enteredAt, log.steps[index + 1]?.at ?? endedAt);
    if (durationSeconds === null) missing.durationSeconds = 'not-recorded';
    if (!full) {
      missing.facilitator = 'facilitator-only';
      missing.variablesChanged = 'facilitator-only';
    }
    stepShown[index] = shownHtml;
    const notes = full && node ? node.data : null;
    // Facilitator notes read with the state on entering this visit, as the player's branch was.
    stepNotes[index] = {
      presenterNotes: notes
        ? renderStateAuthoredHtml(engine, nonblank(notes.presenterNotes) ?? '', ctx)
        : null,
      perspectiveContext: notes
        ? renderStateAuthoredHtml(engine, nonblank(notes.perspectiveContext) ?? '', ctx)
        : null,
      aiGuidance: notes
        ? renderStateAuthoredHtml(engine, nonblank(notes.aiGuidance) ?? '', ctx)
        : null,
    };
    return withMissing(
      {
        number: index + 1,
        scene: {
          id: step.nodeId,
          title,
          mode,
          visit,
        },
        enteredAt,
        durationSeconds: enteredAt ? durationSeconds : null,
        ending: node ? isPlayTerminal(scenario, node.id) : null,
        shown: { text: shownText, basis: shownText === null ? null : ('reconstructed' as const) },
        slides,
        options,
        choice: step.choice ? { id: step.choice, label: chosen, onFinalRoute: true } : null,
        answers: stepFacts.answers.map((answer) =>
          withMissing(
            {
              id: answer.id,
              label: answer.label,
              variable: answer.variable,
              kind: answer.kind,
              value: answer.value.ok ? answer.value.value : null,
            },
            answer.value.ok ? {} : { value: 'not-a-plain-value' as const }
          )
        ),
        variablesChanged: !full
          ? null
          : stepFacts.changes.map((change) => ({
              id: change.id,
              label: change.label,
              type: change.type,
              before: change.before.ok ? change.before.value : null,
              after: change.after.ok ? change.after.value : null,
            })),
        facilitator:
          full && node
            ? {
                presenterNotes: nonblank(node.data.presenterNotes),
                perspectiveContext: nonblank(node.data.perspectiveContext),
                aiGuidance: nonblank(node.data.aiGuidance),
                slideNotes:
                  deck?.slides.flatMap((slide) =>
                    slide.stack.flatMap((sub) => (sub.note ? [sub.note] : []))
                  ) ?? [],
                options: outputs.map((output) => ({
                  id: output.id,
                  label: output.label ?? null,
                  shown: options?.some((option) => option.id === output.id) ?? false,
                  chosen: output.id === step.choice,
                  leadsTo: scenario.edges
                    .filter(
                      (edge) =>
                        edge.source === node.id &&
                        (edge.sourceHandle === output.id ||
                          (edge.sourceHandle == null && outputs.length === 1))
                    )
                    .map((edge) => ({ id: edge.target, title: titleOf(edge.target) })),
                })),
              }
            : null,
      },
      missing
    );
  });

  const visited = new Set(log.steps.map((step) => step.nodeId));
  const o = facts.outcome;
  const outcomeMissing: Record<string, RunExportMissingReason> = {};
  if (!o.reached)
    for (const key of ['label', 'status', 'statusType', 'score', 'scoreBand', 'feedback'])
      outcomeMissing[key] = 'not-reached';
  const rootMissing: Record<string, RunExportMissingReason> = {};
  let variables: RunExportVariable[] | null = null;
  if (full)
    variables = facts.variables.map((variable) => ({
      id: variable.id,
      label: variable.label,
      type: variable.type,
      description: variable.description,
      initial: variable.initial.ok ? variable.initial.value : null,
      final: variable.final.ok ? variable.final.value : null,
      changed: variable.changed,
    }));
  else {
    rootMissing.variables = 'facilitator-only';
    rootMissing.supportDocuments = 'facilitator-only';
    rootMissing.scenesNotPresented = 'facilitator-only';
  }
  const changed = !!run.scenarioModified && run.scenarioModified !== scenario.meta.modified;
  const slideVisits = steps.flatMap((step, i) => (step.scene.mode === 'slides' ? [i] : []));
  const limits = [
    {
      id: 'solo-local',
      text: 'Recorded in this browser during solo play. Not tamper-proof: anyone with access to this device could change it.',
    },
    {
      id: 'solo-rebuilt',
      text: 'What was shown is rebuilt from the saved run and the current Scenario with the same renderer the Player uses, reduced to formatted text. It is not a screenshot.',
    },
    ...(slideVisits.length && slideVisits.every((i) => slideRecorded[i])
      ? []
      : slideVisits.some((i) => slideRecorded[i])
        ? [
            {
              id: 'solo-slides',
              text: 'Some Slides Scene visits have no record of which slides were shown: for those, every slide is listed, without the time it was shown.',
            },
          ]
        : [
            {
              id: 'solo-slides',
              text: 'This run did not record which slides were shown: every slide in a Slides Scene is listed, without the time it was shown.',
            },
          ]),
    ...(timed
      ? []
      : [
          {
            id: 'solo-no-times',
            text: 'This run was saved before Cynario kept a time for each step, so times and durations are not shown.',
          },
        ]),
    ...(changed
      ? [
          {
            id: 'solo-scenario-changed',
            text: 'The Scenario was edited after this run, so rebuilt wording can differ from what was shown.',
          },
        ]
      : []),
  ];

  const startedAt = log.steps[0]?.at ?? run.startedAt;
  const runMissing: Record<string, RunExportMissingReason> = { timerSeconds: 'not-recorded' };
  if (!details.facilitator) runMissing.facilitator = 'not-typed';
  return {
    data: withMissing(
      {
        format: RUN_EXPORT_FORMAT,
        exportedAt: new Date(input.exportedAt).toISOString(),
        audience: input.audience,
        scenario: withMissing(
          {
            id: scenario.id,
            title: scenario.meta.title,
            version: scenario.version,
            contentVersion: changed ? null : readContentVersion(scenario.meta.contentVersion),
            modified: run.scenarioModified,
            fingerprint: null,
            description: full ? nonblank(scenario.meta.description) : null,
            author: full ? nonblank(scenario.meta.author) : null,
            tags: full && scenario.meta.tags?.length ? [...scenario.meta.tags] : null,
            sceneCount: scenario.nodes.length,
          },
          {
            ...(changed
              ? { contentVersion: 'scenario-not-matching' as const }
              : readContentVersion(scenario.meta.contentVersion) === null
                ? { contentVersion: 'not-set' as const }
                : {}),
            ...(full
              ? { fingerprint: 'not-recorded' as const }
              : {
                  fingerprint: 'not-recorded' as const,
                  description: 'facilitator-only' as const,
                  author: 'facilitator-only' as const,
                  tags: 'facilitator-only' as const,
                }),
          }
        ),
        run: withMissing(
          {
            id: run.runId,
            kind: 'solo' as const,
            startedAt,
            endedAt,
            durationSeconds: seconds(startedAt, endedAt),
            timerSeconds: null,
            facilitator: details.facilitator,
            participants: {
              count: details.participantCount,
              roles: [...details.participantRoles],
            },
            typedByFacilitator: ['facilitator', 'participants'] as const,
          },
          runMissing
        ),
        outcome: withMissing(
          {
            reached: o.reached,
            label: o.label,
            status: o.status,
            statusType: o.statusType,
            score: o.score,
            scoreBand: o.scoreBand,
            feedback: o.feedback,
            endingScene:
              o.reached && o.endingSceneId
                ? { id: o.endingSceneId, title: titleOf(o.endingSceneId) }
                : null,
            pathLength: log.steps.length,
            scenesVisited: visited.size,
          },
          outcomeMissing
        ),
        steps,
        variables,
        supportDocuments: full
          ? (scenario.facilitation?.supportDocuments ?? []).map((doc) => ({
              title: doc.title,
              content: doc.content,
            }))
          : null,
        scenesNotPresented: full
          ? scenario.nodes
              .filter((node) => !visited.has(node.id))
              .map((node) => ({
                id: node.id,
                title: node.data.title,
                content: node.data.content,
                presenterNotes: nonblank(node.data.presenterNotes),
              }))
          : null,
        integrity: {
          evidenceFile: null,
          evidenceSha256: null,
          evidenceFormat: null,
          scenarioMatch: changed ? 'edited-since-run' : 'matching',
          withheldCount,
          coverage: [],
          limits,
        },
      },
      rootMissing
    ),
    display: {
      ...(full && matchingRevision
        ? {
            narrativeMap: runNarrativeMap(scenario, visited, shownTitles),
            unvisitedPages: unvisitedPages(scenario, visited, engine),
          }
        : {}),
      slideVisuals,
      ...(full && matchingRevision ? { slideStepVisuals } : {}),
      slideSteps,
      slideRecorded,
      deckThemes,
      ...(full && matchingRevision ? { handoutNotes } : {}),
      historicalVisualsUnavailable: !matchingRevision,
      stepShown,
      stepNotes,
      supportDocuments: full
        ? (scenario.facilitation?.supportDocuments ?? []).map((doc) =>
            renderStateAuthoredHtml(engine, doc.content, endContext)
          )
        : [],
    },
  };
}
