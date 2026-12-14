import { runNarrativeMap } from '@/lib/runExport/runNarrativeMap';
import { unvisitedPages, type UnvisitedPages } from '@/lib/runExport/unvisitedAppendix';
import {
  facilitatorDeckReferences,
  facilitatorSlideReference,
} from '@/lib/runExport/facilitatorSlideReference';
import { getNodeOutputs, type Scenario, type ScenarioNode } from '@/types/scenario';
import { runExportStem } from '@/lib/runExport/exportName';
import { readContentVersion } from '@/lib/scenarioContentVersion';
import type { EvalContext } from '@/lib/logic/types';
import {
  renderMarkup,
  resolveTextBindings,
  resolveTextBindingSurfaces,
  type MarkupParserId,
} from '@/lib/markup/parser';
import {
  rebuildStateFromLog,
  validatePlayLogAgainstScenario,
  type LoggedStep,
  type PlayLog,
} from '@/lib/runtime/playLog';
import { buildContext } from '@/lib/runtime/playerRuntime';
import {
  deriveRunFacts,
  runValueText,
  type RunAnswer,
  type RunOutcome,
  type RunStepFacts,
  type RunVariable,
  type RunVariableChange,
} from '@/lib/runtime/runFacts';
import {
  isMultiSlide,
  parseDeck,
  parseDeckTemplate,
  resolveDeckTemplate,
  type Deck,
  type SubSlide,
} from '@/lib/slides/parseDeck';
import { getSubSlideAt } from '@/lib/slides/presenterAdapter';
import { slideStepCount } from '@/lib/slides/steps';
import { applyTemplate } from '@/lib/templating/render';
import { fitReportGraphics, renderedGraphicBody } from '@/lib/runExport/staticReportVisual';
import { renderAudienceSlideBody, validateAudienceHtml } from './audience/surface';
import { printBodyHtml, printSlideVisual } from '@/lib/runExport/printSlideVisual';
import {
  presentationOccurrenceKeyForRoute,
  presentationRouteIdentityFromPlayLog,
  type PresentationEvent,
  type PresentationEventLog,
  type PresentationRouteIdentity,
} from './presentationEventLog';
import type { FacilitatedPlayV1, PresentationTimerV1 } from './presenterSession';
import {
  freezeAuditValue,
  type AuditArtifact,
  type AuditArtifactCoverage,
  type AuditDownloadDisclosure,
  type AuditView,
  type AuditWarning,
} from './presentationAudit';

/**
 * Human-readable summary of one prepared presentation audit capture.
 *
 * The report is derived from the SAME session-held capture that produced the JSON bundle and
 * quotes that bundle's exact filename and SHA-256 digest; the bundle stays the evidence. Authored
 * Scenario text is untrusted: renderers emit it only as escaped Markdown or plain text.
 *
 * Observer-safe reports fail closed: an item is included only when recorded events establish that
 * its Scene/option was presented. Authored wording is quoted as `recorded-authored` only when the
 * presentation's own render of it shows exactly that text (no hidden comments, link targets, image
 * text, reference definitions, escapes or markup). Any other wording is `reconstructed`: rebuilt as
 * plain text from the saved PlayLog state at that visit and the matching Scenario through the same
 * renderers and resolvers the participant display uses. When reconstruction fails or needs state
 * the record does not hold, the item is withheld with a reason and counted in limits.
 */
export const PRESENTATION_AUDIT_REPORT_FORMAT = 'cynario-presentation-audit-report/1' as const;
export type AuditReportAudience = 'observer-safe' | 'full-facilitator';
export const AUDIT_REPORT_AUDIENCES: readonly AuditReportAudience[] = [
  'observer-safe',
  'full-facilitator',
];
export type AuditReportWithheldReason =
  | 'scenario-not-matching'
  | 'scene-not-found'
  | 'display-rules'
  | 'engine-not-reconstructable'
  | 'state-not-recorded'
  | 'reconstruction-failed'
  | 'not-audience-displayable'
  | 'mode-not-reconstructable'
  | 'not-recorded-as-shown';
/**
 * Evidence levels:
 * - `recorded-authored`: presentation was recorded; wording is the matching static authored source.
 * - `reconstructed`: presentation was recorded; plain text rebuilt from saved run state and current
 *   Scenario content with the presentation's own logic (not a captured screen).
 * - `authored`: saved Scenario content; not evidence it was presented.
 * - `withheld`: this record cannot establish it.
 */
export type AuditReportText =
  | { readonly status: 'recorded-authored'; readonly text: string }
  | { readonly status: 'reconstructed'; readonly text: string }
  | { readonly status: 'authored'; readonly text: string }
  | { readonly status: 'withheld'; readonly reason: AuditReportWithheldReason };
/** A Slides visit's body is reported per recorded slide, never as one block. */
export type AuditReportContent = AuditReportText | { readonly status: 'see-slides' };
export type AuditReportChoice =
  | {
      readonly status: 'recorded';
      readonly outputId: string;
      readonly label: AuditReportText;
      /** False when the final saved PlayLog route does not contain this choice (e.g. undone). */
      readonly standing: boolean;
    }
  | { readonly status: 'none' }
  | { readonly status: 'not-established' };
export interface AuditReportOption {
  readonly outputId: string;
  readonly label: AuditReportText;
  readonly enabled: boolean;
  readonly chosen: boolean;
}
export interface AuditReportAuthoredOption {
  readonly outputId: string;
  readonly label: string | null;
  readonly displayed: boolean;
  readonly chosen: boolean;
  readonly destinations: readonly { readonly sceneId: string; readonly title: string | null }[];
}
export interface AuditReportSlide {
  readonly horizontal: number;
  readonly vertical: number;
  readonly step?: number;
  readonly recordedAt: string;
  readonly content: AuditReportText;
  /** Display only: the reconstructed recorded build step, never stored in run JSON. */
  readonly visualHtml?: string | null;
  /** The visual is the authored reference (Full facilitator), not the participant window's view. */
  readonly visualReference?: boolean;
  /** Only the note belonging to this recorded position in a matching full-facilitator deck. */
  readonly handoutNote?: string;
  /** First line of the slide's shown text, or null when the slide text is withheld. */
  readonly label: string | null;
  /** Horizontal slides in the deck, and sub-slides stacked at this position (when known). */
  readonly deckSlides: number | null;
  readonly stackSize: number | null;
  /** Display only: build states of the authored slide (1 when it has no reveal steps). */
  readonly buildSteps?: number | null;
}
/** Formatted text for the readable report: HTML admitted by the audience display allowlist. */
export interface AuditReportHtml {
  readonly perspectiveContext: string | null;
  readonly presenterNotes: string | null;
  readonly aiGuidance: string | null;
}
export interface AuditReportVisit {
  readonly visit: number;
  readonly occurrence: number;
  readonly sceneId: string;
  readonly sceneVisit: number;
  readonly firstRecordedAt: string;
  readonly lastRecordedAt: string;
  readonly eventCount: number;
  readonly sceneMode: string | null;
  /** Time from entering this visit to entering the next one (or to the end of the run). */
  readonly durationMs: number | null;
  readonly title: AuditReportText;
  readonly content: AuditReportContent;
  /**
   * The same content as formatted HTML, produced by the participant display's renderer and then
   * admitted by the audience allowlist (no links, media, scripts or attributes beyond class).
   * Null when the content is withheld, is Slides, or does not pass the allowlist.
   */
  readonly contentHtml: string | null;
  readonly slides: readonly AuditReportSlide[];
  /** Display only: the deck's declared theme, used to tint printed slide stages. */
  readonly deckTheme?: string | null;
  readonly options: readonly AuditReportOption[] | null;
  readonly choice: AuditReportChoice;
  readonly terminal: boolean | null;
  readonly facilitator: {
    readonly perspectiveContext: string | null;
    readonly presenterNotes: string | null;
    readonly aiGuidance: string | null;
    readonly slideNotes: readonly string[];
    readonly authoredOptions: readonly AuditReportAuthoredOption[];
    /** Typed, picked or rolled values recorded at this step, labelled. Null when not on the saved route. */
    readonly answers: readonly RunAnswer[] | null;
    /** Variables whose value differed after this step. Null when not on the saved route. */
    readonly variableChanges: readonly RunVariableChange[] | null;
    readonly html: AuditReportHtml;
  } | null;
}
/** Run-level facts beyond the evidence summary: Scenario details, outcome and variables. */
export interface AuditReportRun {
  readonly scenario: {
    readonly title: string | null;
    /** Scenario file format version (Scenario.version). */
    readonly schemaVersion: string | null;
    /** Author-set Scenario version (meta.contentVersion); null when not set. Safe for observers. */
    readonly contentVersion: string | null;
    /** The Scenario's last edit time that this run was bound to. */
    readonly modified: string | null;
    /** Content fingerprint this run was bound to; changes whenever the content changes. */
    readonly fingerprint: string | null;
    /** Authored metadata, Full facilitator only. */
    readonly description: string | null;
    readonly author: string | null;
    readonly tags: readonly string[] | null;
    readonly sceneCount: number | null;
  };
  readonly startedAt: string | null;
  readonly endedAt: string | null;
  /** Null when the saved route is not available (for example, no validated checkpoint). */
  readonly outcome: RunOutcome | null;
  /** Steps on the final saved route. */
  readonly pathLength: number | null;
  /** Every declared variable with its start and final value. Full facilitator only. */
  readonly variables: readonly RunVariable[] | null;
}
export interface AuditReportLimit {
  readonly id: string;
  readonly text: string;
}
export interface AuditReport {
  readonly format: typeof PRESENTATION_AUDIT_REPORT_FORMAT;
  readonly audience: AuditReportAudience;
  readonly evidence: {
    readonly bundleFormat: string;
    readonly bundleFilename: string;
    readonly bundleDigest: string;
    readonly bundleUtf8Bytes: number;
    readonly scenarioId: string;
    readonly runId: string;
    readonly selectedAt: string | null;
    readonly capturedAt: string;
    readonly scenarioStatus: AuditView['scenario']['status'];
  };
  readonly summary: {
    readonly scenarioTitle: AuditReportText;
    readonly sceneVisits: number;
    readonly distinctScenes: number;
    readonly revisits: number;
    /** Recorded choices that stand on the final saved route. */
    readonly recordedChoices: number;
    /** Recorded choices that are not on the final saved route (taken, then undone). */
    readonly undoneChoices: number;
    readonly choicesNotEstablished: number;
    readonly ending:
      | { readonly status: 'reached'; readonly visit: number; readonly title: AuditReportText }
      /** An ending was presented, then later activity moved away from it (for example undo). */
      | {
          readonly status: 'reached-then-left';
          readonly visit: number;
          readonly title: AuditReportText;
        }
      /** Last recorded visit is an ending, but the final saved route does not confirm it. */
      | {
          readonly status: 'reached-not-confirmed';
          readonly visit: number;
          readonly title: AuditReportText;
        }
      | { readonly status: 'not-reached' }
      | { readonly status: 'not-established' };
    readonly eventCount: number;
    readonly firstRecordedAt: string | null;
    readonly lastRecordedAt: string | null;
    readonly timer: {
      readonly accumulatedMs: number;
      readonly runningAtSave: boolean;
      readonly savedAt: string;
    } | null;
  };
  readonly run: AuditReportRun;
  readonly visits: readonly AuditReportVisit[];
  readonly facilitator: {
    readonly supportDocuments: readonly { readonly title: string; readonly content: string }[];
    /** Formatted HTML for each support document, in the same order; null when not admitted. */
    readonly supportDocumentsHtml: readonly (string | null)[];
    readonly narrativeMap?: import('@/lib/runExport/runNarrativeMap').RunNarrativeMapData | null;
    /** Lazy, display only: printable authored pages for the opt-in appendix. */
    readonly unvisitedPages?: UnvisitedPages;
    readonly unvisitedScenes: readonly {
      readonly sceneId: string;
      readonly title: string;
      readonly content: string;
      readonly presenterNotes: string | null;
    }[];
  } | null;
  readonly coverage: readonly { readonly artifact: AuditArtifact; readonly text: string }[];
  readonly limits: readonly AuditReportLimit[];
  readonly withheldCount: number;
}
export interface AuditReportSource {
  readonly audience: AuditReportAudience;
  readonly view: AuditView;
  readonly disclosure: AuditDownloadDisclosure;
  /** Normalized matching Scenario, only when the capture bound it to this run. */
  readonly scenario: Scenario | null;
  readonly events: PresentationEventLog | null;
  readonly play: FacilitatedPlayV1 | null;
  readonly timer: PresentationTimerV1 | null;
}

export const AUDIT_REPORT_ARTIFACT_LABELS: Readonly<Record<AuditArtifact, string>> = {
  selection: 'Selected presentation reference',
  events: 'Recorded presentation events',
  play: 'Facilitated saved PlayLog',
  mode: 'Saved Mode checkpoint',
  timer: 'Saved timer checkpoint',
  lineage: 'Latest saved preparation/transfer metadata',
  scenario: 'Matching saved Scenario content',
};
const WARNING_LIMITS: Readonly<Record<AuditWarning, string>> = {
  'history-incomplete':
    'The recorded presentation history is marked incomplete; later activity was not recorded.',
  'completeness-unproven':
    'Completeness is not established. Activity may have happened that was never recorded or did not survive.',
  'route-disagreement':
    'The recorded activity and the saved checkpoint disagree. This report follows recorded events and does not resolve the disagreement.',
  'lineage-cursor-disagreement': 'Preparation/transfer metadata and the recorded history disagree.',
  'scenario-unavailable':
    'Matching saved Scenario content is unavailable, so Scene titles, wording and option labels cannot be shown.',
  'scenario-mismatch':
    'Saved Scenario content does not match this run and was not substituted; Scene wording cannot be shown.',
  'historical-rendering-unavailable':
    'The exact historical rendering was not recorded. Wording in this report is the matching saved authored source or text reconstructed from saved state, not a capture of the screen.',
};
const WITHHELD_TEXT: Readonly<Record<AuditReportWithheldReason, string>> = {
  'scenario-not-matching': 'matching authored content unavailable',
  'scene-not-found': 'Scene not found in matching authored content',
  'display-rules': 'this Scene has display rules that are not reconstructed',
  'engine-not-reconstructable':
    'the Scenario does not declare its markup engine, and the possible engines would show different text',
  'state-not-recorded': 'the saved run state for this visit was not recorded (for example, undone)',
  'reconstruction-failed': 'could not be reconstructed from saved state',
  'not-audience-displayable': 'content outside what the audience display can show as plain text',
  'mode-not-reconstructable': 'this Scene Mode’s shown content is not reconstructable',
  'not-recorded-as-shown': 'not recorded as shown',
};
export function auditReportWithheldText(reason: AuditReportWithheldReason): string {
  return WITHHELD_TEXT[reason];
}

/** Text bindings: rendered wording depends on run state. */
const BINDINGS = /\{\{|\{%/;
const MAX_ROUTE_CANDIDATES = 2_000;
const EMPTY_CONTEXT: EvalContext = { vars: {} };
/** Whitespace-insensitive comparison of authored source with rendered plain text. */
function sameVisibleText(source: string, shown: string): boolean {
  return source.replace(/\s+/g, ' ').trim() === shown.replace(/\s+/g, ' ').trim();
}
function nonblank(value: string | undefined): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}
function withheld(reason: AuditReportWithheldReason): AuditReportText {
  return { status: 'withheld', reason };
}

type ModeClass = 'decision' | 'slides' | 'other';
function modeClass(node: ScenarioNode, recorded: string | null): ModeClass {
  const authored = node.data.sceneMode ?? null;
  if (authored !== recorded) return 'other';
  if (authored === 'decision') return 'decision';
  if (authored === 'slides') return 'slides';
  if (authored === null && !node.data.video && !node.data.image && !isMultiSlide(node.data.content))
    return 'decision';
  return 'other';
}

/** Route identity for step `index`, as the recorder hashed it (that step still open). */
function routePrefix(route: PresentationRouteIdentity, index: number): PresentationRouteIdentity {
  return {
    ...route,
    route: route.route
      .slice(0, index + 1)
      .map((step, i) => (i === index ? { nodeId: step.nodeId, choice: null } : step)),
  };
}

/**
 * Bind recorded occurrences to route identities. An occurrence's key is a hash of the full route
 * that reached it, so a following occurrence whose key equals "previous route + choice c" proves
 * that choice c was taken at the previous visit. Unbound visits stay "not established".
 */
async function bindRoutes(
  occurrences: readonly { occurrenceKey: string }[],
  scenario: Scenario,
  play: FacilitatedPlayV1 | null
): Promise<(PresentationRouteIdentity | null)[]> {
  const bound: (PresentationRouteIdentity | null)[] = occurrences.map(() => null);
  const log = play?.playLog;
  const identity = log ? presentationRouteIdentityFromPlayLog(log) : null;
  if (!identity) return bound;
  const known = new Map<string, PresentationRouteIdentity>();
  for (let index = 0; index < identity.route.length; index += 1) {
    const prefix = routePrefix(identity, index);
    known.set(await presentationOccurrenceKeyForRoute(prefix), prefix);
  }
  for (let index = 0; index < occurrences.length; index += 1) {
    const key = occurrences[index].occurrenceKey;
    let route = known.get(key) ?? null;
    const previous = index > 0 ? bound[index - 1] : null;
    if (!route && previous) {
      const last = previous.route.at(-1)!;
      const node = scenario.nodes.find((candidate) => candidate.id === last.nodeId);
      const edges = scenario.edges.filter((edge) => edge.source === last.nodeId);
      const outputs = node ? getNodeOutputs(node) : [];
      let tried = 0;
      search: for (const output of outputs) {
        for (const edge of edges) {
          if (++tried > MAX_ROUTE_CANDIDATES) break search;
          const candidate: PresentationRouteIdentity = {
            ...previous,
            route: [
              ...previous.route.slice(0, -1),
              { nodeId: last.nodeId, choice: output.id },
              { nodeId: edge.target, choice: null },
            ],
          };
          if ((await presentationOccurrenceKeyForRoute(candidate)) === key) {
            route = candidate;
            known.set(key, candidate);
            break search;
          }
        }
      }
    }
    bound[index] = route;
  }
  return bound;
}

function sameRouteThrough(
  a: PresentationRouteIdentity,
  b: PresentationRouteIdentity,
  length: number
): boolean {
  if (a.route.length < length || b.route.length < length) return false;
  for (let i = 0; i < length; i += 1) {
    if (a.route[i].nodeId !== b.route[i].nodeId) return false;
    if (i < length - 1 && a.route[i].choice !== b.route[i].choice) return false;
  }
  return true;
}

function sameFullRoute(a: PresentationRouteIdentity, b: PresentationRouteIdentity): boolean {
  return (
    a.route.length === b.route.length &&
    sameRouteThrough(a, b, a.route.length) &&
    a.route.at(-1)?.choice === b.route.at(-1)?.choice
  );
}

// ---- Reconstruction from saved state ----

type Rebuilt =
  | { readonly ok: true; readonly text: string; readonly html?: string }
  | { readonly ok: false; readonly reason: AuditReportWithheldReason };
const failed = (reason: AuditReportWithheldReason): Rebuilt => ({ ok: false, reason });

/**
 * Whether the saved PlayLog can still hold the state each visit had. The PlayLog keeps only the
 * latest values for each step, so once a later recorded visit reopens this visit's step or an
 * earlier one (undo, then possibly different input), the saved prefix may carry wording the
 * earlier visit never showed. A visit keeps its state only when every later recorded visit is
 * bound, strictly deeper, and passes through the same route; an unbound later visit fails closed.
 */
function prefixesKept(routes: readonly (PresentationRouteIdentity | null)[]): boolean[] {
  return routes.map((route, index) => {
    if (!route) return false;
    const length = route.route.length;
    return routes
      .slice(index + 1)
      .every(
        (later) => !!later && later.route.length > length && sameRouteThrough(route, later, length)
      );
  });
}

/**
 * The evaluation context the Presenter had while showing route step `length - 1`: the saved
 * PlayLog prefix up to that step, with the step reopened (its exit choice and exit-phase records
 * removed), replayed through the PlayLog's own validator and state rebuild. Null when the visit is
 * not on the final saved route (for example, it was later undone), a later visit reopened this
 * step or an earlier one (`kept` false), or the prefix does not replay.
 */
function contextAtVisit(
  scenario: Scenario,
  log: PlayLog | null | undefined,
  playRoute: PresentationRouteIdentity | null,
  route: PresentationRouteIdentity | null,
  kept: boolean
): EvalContext | null {
  if (!kept || !log || !playRoute || !route) return null;
  const length = route.route.length;
  if (!length || !sameRouteThrough(route, playRoute, length)) return null;
  const steps: LoggedStep[] = log.steps.slice(0, length).map((step, index) => {
    if (index < length - 1) return step;
    const open: LoggedStep = { nodeId: step.nodeId };
    const entered = Object.entries(step.payload?.records ?? {}).filter(
      ([, record]) => record.at === 'enter'
    );
    if (step.payload && entered.length)
      open.payload = { v: step.payload.v, records: Object.fromEntries(entered) };
    return open;
  });
  const prefix: PlayLog = { ...log, steps };
  try {
    if (!validatePlayLogAgainstScenario(scenario, prefix)) return null;
    return buildContext(scenario, rebuildStateFromLog(scenario, prefix));
  } catch {
    return null;
  }
}

const TEXT_BLOCKS = new Set(
  'address article aside blockquote dd div dl dt figcaption figure footer h1 h2 h3 h4 h5 h6 header hr li ol p pre section table tbody tfoot thead tr ul'.split(
    ' '
  )
);
/** Plain text of already audience-validated HTML, read from an inert template (never executed). */
function htmlToPlainText(html: string): string | null {
  if (typeof document === 'undefined') return null;
  const template = document.createElement('template');
  template.innerHTML = html;
  const lines: string[] = [];
  let line = '';
  const flush = () => {
    for (const part of line.split('\n')) {
      const value = part.replace(/[ \t\f\v]+/g, ' ').trim();
      if (value) lines.push(value);
    }
    line = '';
  };
  const walk = (node: Node, pre: boolean): void => {
    if (node.nodeType === 3) {
      const text = node.textContent ?? '';
      line += pre ? text : text.replace(/\s+/g, ' ');
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = (node as Element).localName;
    if (tag === 'br') return flush();
    const block = TEXT_BLOCKS.has(tag);
    if (block) flush();
    if (tag === 'li') line += '- ';
    if ((tag === 'td' || tag === 'th') && line.trim()) line += ' | ';
    for (const child of [...node.childNodes]) walk(child, pre || tag === 'pre');
    if (block) flush();
  };
  for (const child of [...template.content.childNodes]) walk(child, false);
  flush();
  return lines.join('\n');
}

/**
 * Plain-text binding (a Scene title) through the participant display's resolver for `engine`.
 * Legacy/remark templates are verified by the template observer; Markdoc leaves an unreadable tag
 * verbatim, so any tag left after resolution fails closed.
 */
function rebuildPlainText(engine: MarkupParserId, text: string, ctx: EvalContext): Rebuilt {
  try {
    if (engine === 'markdoc') {
      const resolved = resolveTextBindings('markdoc', text, ctx);
      return resolved.includes('{%')
        ? failed('reconstruction-failed')
        : { ok: true, text: resolved };
    }
    const observation = { supported: true };
    applyTemplate(text, ctx, observation);
    const resolved = resolveTextBindings(engine, text, ctx);
    return observation.supported ? { ok: true, text: resolved } : failed('reconstruction-failed');
  } catch {
    return failed('reconstruction-failed');
  }
}

/**
 * A decision-mode body through the Presenter's legacy render (`renderMarkup` -> applyTemplate ->
 * marked -> DOMPurify), observed exactly as the Presenter admits audience content: the template
 * pass must be fully supported and the raw HTML must pass the audience display allowlist (which
 * refuses comments, media, scripts, unknown classes and any attribute beyond class/href/title,
 * and turns links such as `[label](choice:x)` into their label text). Only text survives.
 */
function rebuildLegacyBody(
  content: string,
  ctx: EvalContext,
  graphics = false,
  relaxed = false
): Rebuilt {
  let raw: string | null = null;
  let supported = false;
  let sanitized = '';
  try {
    sanitized = renderMarkup('legacy', content, ctx, undefined, (html, preprocessingSupported) => {
      if (raw !== null) return;
      raw = html;
      supported = preprocessingSupported;
    });
  } catch {
    return failed('reconstruction-failed');
  }
  if (raw === null || !supported) return failed('reconstruction-failed');
  const admitted =
    validateAudienceHtml(raw, true) ??
    (graphics ? renderedGraphicBody(raw) : null) ??
    (relaxed ? printBodyHtml(sanitized) : null);
  if (admitted === null) return failed('not-audience-displayable');
  const text = htmlToPlainText(admitted);
  return text === null ? failed('reconstruction-failed') : { ok: true, text, html: admitted };
}

/**
 * A decision-mode body through the participant display's own render for a non-legacy engine
 * (`renderMarkup(engine, …)`, the same call ScenarioPlayer makes), reduced to text only when the
 * sanitized HTML passes the audience display allowlist. A refusal notice or an empty render of
 * non-blank source (Markdoc's parse-failure path) is not reconstructable.
 *
 * ScenarioPlayer passes a gate resolver for `[label](choice:id)` markers. Every gate state of a
 * real output shows exactly the marker's label (a link, an inert span or plain prose), so the
 * report resolves the Scene's own outputs as plain prose ('hidden'): the same visible text without
 * an interactive wrapper. Any other id stays unresolved and fails closed.
 */
function rebuildEngineBody(
  engine: MarkupParserId,
  content: string,
  ctx: EvalContext,
  outputIds: ReadonlySet<string>,
  graphics = false,
  /** Full facilitator only: reduce what the audience vocabulary does not hold instead of
   * withholding the whole body. */
  relaxed = false
): Rebuilt {
  if (engine === 'legacy') return rebuildLegacyBody(content, ctx, graphics, relaxed);
  let html: string;
  try {
    html = renderMarkup(engine, content, ctx, (id) => (outputIds.has(id) ? 'hidden' : null));
  } catch {
    return failed('reconstruction-failed');
  }
  if (/markup-notice/.test(html) || (content.trim() && !html.trim()))
    return failed('reconstruction-failed');
  const admitted =
    validateAudienceHtml(html, true) ??
    (graphics ? renderedGraphicBody(html) : null) ??
    (relaxed ? printBodyHtml(html) : null);
  if (admitted === null) return failed('not-audience-displayable');
  const text = htmlToPlainText(admitted);
  // A Markdoc tag Markdoc printed literally instead of evaluating is not a faithful render.
  if (text === null || (engine === 'markdoc' && text.includes('{%')))
    return failed('reconstruction-failed');
  return { ok: true, text, html: admitted };
}

/**
 * Formatted HTML for authored facilitator text (notes, support documents, unshown Scenes, Full
 * facilitator page bodies): the participant display's renderer, then the audience allowlist,
 * reducing what it does not hold (Full facilitator only). Never the raw source; null when the
 * render is refused, so the caller falls back to plain text.
 */
function authoredHtml(
  engine: MarkupParserId | null,
  source: string,
  ctx: EvalContext,
  outputIds: ReadonlySet<string> = new Set()
): string | null {
  if (!source.trim()) return null;
  const rebuilt = rebuildEngineBody(engine ?? 'markdoc', source, ctx, outputIds, true, true);
  return rebuilt.ok ? (rebuilt.html ?? null) : null;
}

/**
 * Shared with the solo run report: a Scene body through the participant display's renderer and
 * the audience allowlist, as plain text plus admitted HTML, or the reason it cannot be shown.
 * An undeclared engine followed an unrecorded browser setting, so a body with bindings must
 * render the same under every engine. `relaxed` is for Full facilitator copies only.
 */
export function renderReportBody(
  engine: MarkupParserId | null,
  source: string,
  ctx: EvalContext,
  outputIds: ReadonlySet<string>,
  relaxed = false
):
  | { readonly ok: true; readonly text: string; readonly html: string | null }
  | { readonly ok: false; readonly reason: AuditReportWithheldReason } {
  const engines: readonly MarkupParserId[] = engine
    ? [engine]
    : BINDINGS.test(source)
      ? bodyEngines(null)
      : ['markdoc'];
  let agreed: Rebuilt | null = null;
  for (const candidate of engines) {
    const rebuilt = rebuildEngineBody(candidate, source, ctx, outputIds, true, relaxed);
    if (!rebuilt.ok) return rebuilt;
    if (agreed?.ok && agreed.text !== rebuilt.text)
      return { ok: false, reason: 'engine-not-reconstructable' };
    agreed = rebuilt;
  }
  return agreed?.ok
    ? { ok: true, text: agreed.text, html: agreed.html ?? null }
    : { ok: false, reason: 'reconstruction-failed' };
}
/** Shared with the solo run report: formatted HTML for facilitator text, or null. */
export function renderReportAuthoredHtml(
  engine: MarkupParserId | null,
  source: string,
  ctx: EvalContext
): string | null {
  return authoredHtml(engine, source, ctx);
}
/** Shared with the solo run report: a slide's first shown line, or null. */
export function reportSlideLabel(content: string, step = 0): string | null {
  const rebuilt = rebuildSlide(content, step);
  if (rebuilt.ok) return firstLine(rebuilt.text);
  // Never the raw source line: a slide that opens with an SVG would print its markup as a title.
  const html = printSlideVisual(content, step);
  const text = html ? htmlToPlainText(html) : null;
  return text ? firstLine(text) : null;
}

/** First non-blank line of shown text, as a short label. */
function firstLine(text: string): string | null {
  for (const line of text.split('\n')) {
    const value = line.replace(/^[-#>*\s]+/, '').trim();
    if (value) return value.length > 120 ? `${value.slice(0, 117)}...` : value;
  }
  return null;
}

function latest(...values: (string | null | undefined)[]): string | null {
  let best: string | null = null;
  for (const value of values) {
    if (!value || !Number.isFinite(Date.parse(value))) continue;
    if (best === null || Date.parse(value) > Date.parse(best)) best = value;
  }
  return best;
}

/**
 * Engines whose render must agree before a body is established. A declared engine is the one the
 * participant display used; remark has no template observer, so the observed legacy render must
 * corroborate it. An undeclared engine followed an unrecorded browser setting, so every engine
 * must produce the same text.
 */
function bodyEngines(engine: MarkupParserId | null): readonly MarkupParserId[] {
  if (engine === 'legacy' || engine === 'markdoc') return [engine];
  if (engine === 'remark') return ['remark', 'legacy'];
  return ['legacy', 'markdoc', 'remark'];
}
function rebuildBody(
  engine: MarkupParserId | null,
  content: string,
  ctx: EvalContext,
  outputIds: ReadonlySet<string>
): Rebuilt {
  let agreed: Rebuilt | null = null;
  for (const candidate of bodyEngines(engine)) {
    const rebuilt = rebuildEngineBody(candidate, content, ctx, outputIds);
    if (!rebuilt.ok) return rebuilt;
    if (agreed?.ok && agreed.text !== rebuilt.text) return failed('engine-not-reconstructable');
    agreed = rebuilt;
  }
  return agreed ?? failed('reconstruction-failed');
}

/** Reveal states of an authored slide, counting the opening view; null when it cannot be read. */
function stepTotal(sub: Parameters<typeof slideStepCount>[0]): number | null {
  try {
    const count = slideStepCount(sub);
    return Number.isSafeInteger(count) && count >= 0 ? count + 1 : null;
  } catch {
    return null;
  }
}

/** One shown slide through the audience slide renderer; only its text survives. */
function rebuildSlide(content: string, step = 0): Rebuilt {
  const admitted = renderAudienceSlideBody(content, step);
  if (admitted === null) return failed('not-audience-displayable');
  const text = htmlToPlainText(admitted);
  return text === null ? failed('reconstruction-failed') : { ok: true, text, html: admitted };
}

/** Runtime deck exactly as the Presenter materializes it; null on any unsupported structure. */
export function rebuildDeck(
  engine: MarkupParserId,
  content: string,
  ctx: EvalContext
): Deck | null {
  try {
    return resolveDeckTemplate(
      parseDeckTemplate(content),
      (source) => resolveTextBindings(engine, source, ctx),
      (surfaces) => resolveTextBindingSurfaces(engine, surfaces, ctx)
    );
  } catch {
    return null;
  }
}

/**
 * Each authored surface of a visited deck, as the player materialized it with the run's state at
 * that visit: the authored surface itself when the deck has no bindings, else the surface the
 * declared engine resolves (an undeclared engine must agree across every engine). A surface that
 * does not resolve cleanly (a tag left over, or engines disagree) is absent, so callers never
 * print an unresolved or wrong branch.
 */
export function resolvedDeckSurfaces(
  engine: MarkupParserId | null,
  deck: Deck,
  content: string,
  ctx: EvalContext | null
): Map<SubSlide, SubSlide> {
  const out = new Map<SubSlide, SubSlide>();
  if (!BINDINGS.test(content)) {
    for (const slide of deck.slides) for (const sub of slide.stack) out.set(sub, sub);
    return out;
  }
  if (!ctx) return out;
  const decks = bodyEngines(engine).map((candidate) => rebuildDeck(candidate, content, ctx));
  deck.slides.forEach((slide, h) =>
    slide.stack.forEach((sub, v) => {
      const shown = decks.map((d) => d?.slides[h]?.stack[v] ?? null);
      const first = shown[0];
      if (
        first &&
        !BINDINGS.test(first.content) &&
        !BINDINGS.test(first.note ?? '') &&
        shown.every((s) => s?.content === first.content && s?.note === first.note)
      )
        out.set(sub, first);
    })
  );
  return out;
}

/** Facilitator text that depends on run state and cannot be resolved here. */
const STATE_UNAVAILABLE_HTML = '<p>Preview unavailable without the run state.</p>';

/**
 * Formatted facilitator text (notes, support documents) with the run's state where it has
 * bindings: resolved with `ctx` by the declared engine (an undeclared engine must agree across
 * engines), else a short "Preview unavailable" line rather than a wrong or unresolved branch.
 * Text without bindings renders as before. Null for blank text.
 */
export function renderStateAuthoredHtml(
  engine: MarkupParserId | null,
  source: string,
  ctx: EvalContext | null
): string | null {
  if (!source.trim()) return null;
  if (!BINDINGS.test(source)) return authoredHtml(engine, source, ctx ?? EMPTY_CONTEXT);
  if (!ctx) return STATE_UNAVAILABLE_HTML;
  let agreed: Rebuilt | null = null;
  for (const candidate of bodyEngines(engine)) {
    const rebuilt = rebuildEngineBody(candidate, source, ctx, new Set(), true);
    if (!rebuilt.ok || (agreed?.ok && agreed.text !== rebuilt.text)) return STATE_UNAVAILABLE_HTML;
    agreed = rebuilt;
  }
  return (agreed?.ok && agreed.html) || STATE_UNAVAILABLE_HTML;
}

/** A Scene title with the run's state, or null when it cannot be resolved faithfully. */
export function resolvedTitle(
  engine: MarkupParserId | null,
  title: string,
  ctx: EvalContext | null
): string | null {
  if (!BINDINGS.test(title)) return title;
  if (!ctx) return null;
  let agreed: string | null = null;
  for (const candidate of engine ? [engine] : (['legacy', 'markdoc'] as const)) {
    const rebuilt = rebuildPlainText(candidate, title, ctx);
    if (!rebuilt.ok || (agreed !== null && agreed !== rebuilt.text)) return null;
    agreed = rebuilt.text;
  }
  return agreed;
}

function coverageText(item: AuditArtifactCoverage): string {
  if (item.inclusion === 'validated-raw') return 'Included in bundle: validated evidence';
  if (item.inclusion === 'opaque-raw')
    return 'Included in bundle: invalid opaque evidence, not validated content';
  return `Omitted from bundle: ${item.issue.replaceAll('-', ' ')}`;
}

export async function buildPresentationAuditReport(
  source: AuditReportSource
): Promise<AuditReport> {
  const { audience, view, disclosure } = source;
  const full = audience === 'full-facilitator';
  const scenario = view.scenario.status === 'matching' ? source.scenario : null;
  const nodes = new Map((scenario?.nodes ?? []).map((node) => [node.id, node]));
  const titleOf = (sceneId: string) => nodes.get(sceneId)?.data.title ?? null;
  /** Only a declared engine is reconstructable; an undeclared one follows an unrecorded browser setting. */
  const declared = scenario?.settings?.markup;
  const engine = declared?.v === 1 ? declared.engine : null;
  const fromRebuilt = (rebuilt: Rebuilt): AuditReportText =>
    rebuilt.ok ? { status: 'reconstructed', text: rebuilt.text } : withheld(rebuilt.reason);

  const eventsByOccurrence = new Map<string, PresentationEvent[]>();
  for (const event of source.events?.events ?? []) {
    const group = eventsByOccurrence.get(event.occurrenceId) ?? [];
    group.push(event);
    eventsByOccurrence.set(event.occurrenceId, group);
  }
  const occurrences = [...view.occurrences].sort((a, b) => a.firstSequence - b.firstSequence);
  const routes = scenario
    ? await bindRoutes(occurrences, scenario, source.play)
    : occurrences.map(() => null);
  const playRoute = source.play?.playLog
    ? presentationRouteIdentityFromPlayLog(source.play.playLog)
    : null;
  const kept = prefixesKept(routes);
  const playLog = source.play?.playLog ?? null;
  const facts = scenario && playLog ? deriveRunFacts(scenario, playLog) : null;
  const endedAt = latest(
    occurrences.at(-1)?.lastRecordedAt,
    source.play?.updatedAt,
    source.timer?.updatedAt
  );

  const seen = new Map<string, number>();
  const shownTitles = new Map<string, string>();
  const visits: AuditReportVisit[] = occurrences.map((occurrence, index) => {
    const sceneVisit = (seen.get(occurrence.sceneId) ?? 0) + 1;
    seen.set(occurrence.sceneId, sceneVisit);
    const node = nodes.get(occurrence.sceneId) ?? null;
    const events = eventsByOccurrence.get(occurrence.occurrenceId) ?? [];
    const entered = events.find((event) => event.type === 'scene.entered');
    const recordedMode = entered?.type === 'scene.entered' ? entered.data.sceneMode : null;
    const mode = node ? modeClass(node, recordedMode) : 'other';
    const route = routes[index];
    let visitContext: EvalContext | null | undefined;
    /** Saved run state at this visit, only when the visit lies on the final saved route. */
    const contextHere = (): EvalContext | null =>
      visitContext === undefined
        ? (visitContext = scenario
            ? contextAtVisit(scenario, source.play?.playLog, playRoute, route, kept[index])
            : null)
        : visitContext;

    let title: AuditReportText;
    if (!scenario) title = withheld('scenario-not-matching');
    else if (!node) title = withheld('scene-not-found');
    else if (full) {
      // Bound titles read as the run showed them when the state is known; else as authored.
      const shown = BINDINGS.test(node.data.title)
        ? resolvedTitle(engine, node.data.title, contextHere())
        : null;
      title =
        shown !== null
          ? { status: 'reconstructed', text: shown }
          : { status: 'authored', text: node.data.title };
      if (shown !== null && !shownTitles.has(node.id)) shownTitles.set(node.id, shown);
    } else if (!BINDINGS.test(node.data.title))
      title = { status: 'recorded-authored', text: node.data.title };
    else if (engine === null) title = withheld('engine-not-reconstructable');
    else {
      const ctx = contextHere();
      title = ctx
        ? fromRebuilt(rebuildPlainText(engine, node.data.title, ctx))
        : withheld('state-not-recorded');
    }

    let content: AuditReportContent;
    let contentHtml: string | null = null;
    if (!scenario) content = withheld('scenario-not-matching');
    else if (!node) content = withheld('scene-not-found');
    else if (full) {
      content = { status: 'authored', text: node.data.content };
      if (mode !== 'slides') {
        const ctx = BINDINGS.test(node.data.content) ? contextHere() : EMPTY_CONTEXT;
        const outputIds = new Set(getNodeOutputs(node).map((output) => output.id));
        contentHtml = ctx ? authoredHtml(engine, node.data.content, ctx, outputIds) : null;
      }
    } else if (mode === 'slides') content = { status: 'see-slides' };
    else if (mode !== 'decision') content = withheld('mode-not-reconstructable');
    else if (node.data.logic?.display && Object.keys(node.data.logic.display).length)
      content = withheld('display-rules');
    else {
      // Quoted verbatim only when the rendered text IS the source text; otherwise the rendered
      // text (never the source) is reported, so hidden source constructs cannot surface.
      const bound = BINDINGS.test(node.data.content);
      const ctx = bound ? contextHere() : EMPTY_CONTEXT;
      const outputIds = new Set(getNodeOutputs(node).map((output) => output.id));
      const rebuilt = ctx ? rebuildBody(engine, node.data.content, ctx, outputIds) : null;
      if (!rebuilt) content = withheld('state-not-recorded');
      else if (!bound && rebuilt.ok && sameVisibleText(node.data.content, rebuilt.text))
        content = { status: 'recorded-authored', text: node.data.content };
      else content = fromRebuilt(rebuilt);
      if (rebuilt?.ok) contentHtml = rebuilt.html ?? null;
    }

    const deck = node && mode === 'slides' ? parseDeck(node.data.content) : null;
    const deckSource = deck && node ? node.data.content : '';
    const deckTemplate = deck ? parseDeckTemplate(deckSource) : null;
    let runtimeDeck: Deck | null | undefined;
    let references: ReturnType<typeof facilitatorDeckReferences> | undefined;
    const deckBound = BINDINGS.test(deckSource);
    let shownSurfaces: Map<SubSlide, SubSlide> | undefined;
    /** Full facilitator: the surface as the run showed it, or null when it cannot be resolved. */
    const shownOf = (authored: SubSlide): SubSlide | null =>
      deck
        ? ((shownSurfaces ??= resolvedDeckSurfaces(engine, deck, deckSource, contextHere())).get(
            authored
          ) ?? null)
        : null;
    const slides: AuditReportSlide[] = events.flatMap((event) => {
      if (event.type !== 'slide.shown') return [];
      const position = event.data.position;
      let slideContent: AuditReportText;
      let visualHtml: string | null = null;
      let visualReference = false;
      const renderShown = (source: string) => {
        const result = rebuildSlide(source, position.step);
        if (result.ok && result.html) visualHtml = fitReportGraphics(result.html);
        return result;
      };
      const sub = deck ? getSubSlideAt(deck, position) : null;
      if (!scenario) slideContent = withheld('scenario-not-matching');
      else if (!sub) slideContent = withheld(node ? 'mode-not-reconstructable' : 'scene-not-found');
      else if (full) {
        slideContent = { status: 'authored', text: sub.content };
        const resolved = shownOf(sub);
        if (resolved) renderShown(resolved.content);
      } else if (!BINDINGS.test(deckSource)) {
        const rebuilt = renderShown(sub.content);
        slideContent =
          rebuilt.ok && sameVisibleText(sub.content, rebuilt.text)
            ? { status: 'recorded-authored', text: sub.content }
            : fromRebuilt(rebuilt);
      } else if (engine === null) slideContent = withheld('engine-not-reconstructable');
      else {
        const ctx = contextHere();
        if (!ctx) slideContent = withheld('state-not-recorded');
        else {
          let supported = true;
          if (engine !== 'markdoc') {
            // Conditionals may span slide separators, so verify the whole deck; otherwise only
            // the shown surface (including its speaker notes) must resolve cleanly.
            const surface =
              deckTemplate?.slides[position.horizontal]?.stack[position.vertical]?.source ?? '';
            const observation = { supported: true };
            applyTemplate(deckSource.includes('{%') ? deckSource : surface, ctx, observation);
            supported = observation.supported;
          }
          if (runtimeDeck === undefined) runtimeDeck = rebuildDeck(engine, deckSource, ctx);
          const shown = runtimeDeck ? getSubSlideAt(runtimeDeck, position) : null;
          // Markdoc has no text-level conditionals and leaves unreadable tags verbatim: any tag
          // left on the shown slide fails closed rather than being quoted.
          if (shown && engine === 'markdoc' && shown.content.includes('{%')) supported = false;
          slideContent =
            supported && shown
              ? fromRebuilt(renderShown(shown.content))
              : withheld('reconstruction-failed');
        }
      }
      if (full && deck && sub && !visualHtml) {
        references ??= facilitatorDeckReferences(deck);
        const reference = (deckBound ? shownOf(sub)?.content : null) ?? references.get(sub);
        visualHtml = facilitatorSlideReference(reference, position.step);
        visualReference = !!visualHtml;
      }
      let label: string | null = null;
      if (slideContent.status !== 'withheld') {
        label =
          slideContent.status === 'authored' && sub
            ? (() => {
                const shown = shownOf(sub)?.content ?? null;
                return shown === null ? null : reportSlideLabel(shown, position.step);
              })()
            : firstLine(slideContent.text);
      }
      return [
        {
          horizontal: position.horizontal,
          vertical: position.vertical,
          ...(position.step ? { step: position.step } : {}),
          recordedAt: event.occurredAt,
          content: slideContent,
          visualHtml,
          ...(visualReference ? { visualReference } : {}),
          ...(full && sub && shownOf(sub)?.note ? { handoutNote: shownOf(sub)!.note! } : {}),
          label,
          deckSlides: deck ? deck.slides.length : null,
          stackSize: deck ? (deck.slides[position.horizontal]?.stack.length ?? null) : null,
          buildSteps: sub ? stepTotal(sub) : null,
        },
      ];
    });

    const next = routes[index + 1] ?? null;
    let choice: AuditReportChoice;
    let chosenId: string | null = null;
    if (occurrence.terminalByMatchingScenario === true) choice = { status: 'none' };
    else if (route && next && sameRouteThrough(route, next, route.route.length)) {
      const length = route.route.length;
      chosenId = next.route[length - 1].choice;
      // A choice stands only if the final saved PlayLog route passes through this visit and
      // leaves it the same way; otherwise it was taken and later undone.
      const standing =
        chosenId !== null &&
        !!playRoute &&
        sameRouteThrough(route, playRoute, length) &&
        playRoute.route[length - 1].choice === chosenId;
      choice =
        chosenId === null
          ? { status: 'not-established' }
          : {
              status: 'recorded',
              outputId: chosenId,
              label: withheld('not-recorded-as-shown'),
              standing,
            };
    } else choice = { status: 'not-established' };

    const outputs = node ? getNodeOutputs(node) : [];
    const displayed = new Map<string, boolean>();
    let decisionShown = false;
    for (const event of events) {
      if (event.type !== 'decision.shown') continue;
      decisionShown = true;
      for (const output of event.data.outputs) displayed.set(output.outputId, output.enabled);
    }
    const labelFor = (outputId: string): AuditReportText => {
      const output = outputs.find((candidate) => candidate.id === outputId);
      if (!scenario) return withheld('scenario-not-matching');
      if (!output) return withheld('scene-not-found');
      if (!full && !displayed.has(outputId)) return withheld('not-recorded-as-shown');
      // The Presenter displays option labels verbatim (no bindings are resolved in them).
      return {
        status: full ? 'authored' : 'recorded-authored',
        text: output.label ?? '(unlabelled option)',
      };
    };
    if (choice.status === 'recorded') choice = { ...choice, label: labelFor(choice.outputId) };
    const options: AuditReportOption[] | null = decisionShown
      ? [...displayed].map(([outputId, enabled]) => ({
          outputId,
          label: labelFor(outputId),
          enabled,
          chosen: outputId === chosenId,
        }))
      : null;

    // Answers and variable changes are attributed to a visit only when the final saved route
    // still passes through it with the same state (not undone or rewritten later).
    let stepFacts: RunStepFacts | null = null;
    if (full && route && playRoute && facts && kept[index]) {
      if (sameRouteThrough(route, playRoute, route.route.length))
        stepFacts = facts.steps[route.route.length - 1] ?? null;
    }
    const nextAt = occurrences[index + 1]?.firstRecordedAt ?? endedAt;
    const durationMs =
      nextAt && Number.isFinite(Date.parse(nextAt))
        ? Math.max(0, Date.parse(nextAt) - Date.parse(occurrence.firstRecordedAt))
        : null;
    // Facilitator notes read with the state at this visit, as the room's branch was chosen.
    const notesHtml = (text: string | null) =>
      text ? renderStateAuthoredHtml(engine, text, contextHere()) : null;

    return {
      visit: index + 1,
      occurrence: occurrence.occurrence,
      sceneId: occurrence.sceneId,
      sceneVisit,
      firstRecordedAt: occurrence.firstRecordedAt,
      lastRecordedAt: occurrence.lastRecordedAt,
      eventCount: occurrence.events.length,
      sceneMode: recordedMode,
      durationMs,
      title,
      content,
      contentHtml,
      slides,
      deckTheme: deck?.head.theme ?? null,
      options,
      choice,
      terminal: occurrence.terminalByMatchingScenario,
      facilitator:
        full && node
          ? {
              perspectiveContext: nonblank(node.data.perspectiveContext),
              presenterNotes: nonblank(node.data.presenterNotes),
              aiGuidance: nonblank(node.data.aiGuidance),
              slideNotes:
                deck?.slides.flatMap((slide) =>
                  slide.stack.flatMap((sub) => (sub.note ? [sub.note] : []))
                ) ?? [],
              authoredOptions: outputs.map((output) => ({
                outputId: output.id,
                label: output.label ?? null,
                displayed: displayed.has(output.id),
                chosen: output.id === chosenId,
                destinations: scenario!.edges
                  .filter(
                    (edge) =>
                      edge.source === node.id &&
                      (edge.sourceHandle === output.id ||
                        // A handle-less edge belongs to an option only when it is the sole output.
                        (edge.sourceHandle == null && outputs.length === 1))
                  )
                  .map((edge) => ({ sceneId: edge.target, title: titleOf(edge.target) })),
              })),
              answers: stepFacts ? stepFacts.answers : null,
              variableChanges: stepFacts ? stepFacts.changes : null,
              html: {
                perspectiveContext: notesHtml(nonblank(node.data.perspectiveContext)),
                presenterNotes: notesHtml(nonblank(node.data.presenterNotes)),
                aiGuidance: notesHtml(nonblank(node.data.aiGuidance)),
              },
            }
          : null,
    };
  });

  const terminalVisit = [...visits].reverse().find((visit) => visit.terminal === true);
  const lastRoute = routes.at(-1) ?? null;
  let ending: AuditReport['summary']['ending'];
  if (terminalVisit) {
    const reached = { visit: terminalVisit.visit, title: terminalVisit.title };
    // An ending is stated as final only when it is the last recorded visit AND the final saved
    // PlayLog route ends exactly there.
    if (terminalVisit !== visits.at(-1)) ending = { status: 'reached-then-left', ...reached };
    else if (lastRoute && playRoute && sameFullRoute(lastRoute, playRoute))
      ending = { status: 'reached', ...reached };
    else ending = { status: 'reached-not-confirmed', ...reached };
  } else
    ending =
      scenario && visits.every((visit) => visit.terminal === false)
        ? { status: 'not-reached' }
        : { status: 'not-established' };
  const timer = source.timer
    ? {
        accumulatedMs: source.timer.accumulatedMs,
        runningAtSave: source.timer.runningSince !== null,
        savedAt: source.timer.updatedAt,
      }
    : null;
  const recorded = visits.flatMap((visit) =>
    visit.choice.status === 'recorded' ? [visit.choice] : []
  );
  const recordedChoices = recorded.filter((choice) => choice.standing).length;
  const undoneChoices = recorded.length - recordedChoices;
  const choicesNotEstablished = visits.filter(
    (visit) => visit.choice.status === 'not-established'
  ).length;
  const reconstructed = (item: AuditReportContent) => item.status === 'reconstructed';

  const withheldItems: AuditReportContent[] = visits.flatMap((visit) => [
    visit.title,
    visit.content,
    ...visit.slides.map((slide) => slide.content),
    ...(visit.options ?? []).map((option) => option.label),
    ...(visit.choice.status === 'recorded' && !auditReportHidesChoice(visit)
      ? [visit.choice.label]
      : []),
  ]);
  const withheldCount = withheldItems.filter((item) => item.status === 'withheld').length;
  const reconstructedCount = withheldItems.filter(reconstructed).length;

  const limits: AuditReportLimit[] = [
    {
      id: 'not-tamper-proof',
      text: 'Not tamper-proof. The fingerprint identifies the exact JSON bundle bytes prepared at capture time; it does not prove the browser records are authentic or unaltered.',
    },
    {
      id: 'readable-summary',
      text: 'This report is a readable summary. The JSON audit bundle identified above is the evidence; where they differ, the bundle governs.',
    },
    {
      id: 'spoken-discussion',
      text: 'Spoken discussion, reasoning, facilitator actions outside Cynario and participant understanding are not recorded.',
    },
    ...view.warnings.map((warning) => ({ id: warning, text: WARNING_LIMITS[warning] })),
    ...view.coverage
      .filter((item) => item.inclusion !== 'validated-raw')
      .map((item) => ({
        id: `coverage-${item.artifact}`,
        text: `${AUDIT_REPORT_ARTIFACT_LABELS[item.artifact]}: ${coverageText(item).toLowerCase()}.`,
      })),
    {
      id: 'undo',
      text: 'Choices are stated only where the recorded visit sequence cryptographically binds them, and are checked against the final saved route. A choice or ending that was later undone is marked as not on the final saved route; choices before a gap in the record are not established.',
    },
  ];
  if (undoneChoices)
    limits.push({
      id: 'choices-undone',
      text: `${undoneChoices} recorded choice(s) were taken and later undone; they are not on the final saved route.`,
    });
  if (ending.status === 'reached-then-left')
    limits.push({
      id: 'ending-left',
      text: `An ending Scene was presented at visit ${ending.visit}, then later activity left it; it is not the final state.`,
    });
  else if (ending.status === 'reached-not-confirmed')
    limits.push({
      id: 'ending-not-confirmed',
      text: 'The last recorded visit is an ending Scene, but the final saved route does not confirm the run ended there.',
    });
  if (choicesNotEstablished)
    limits.push({
      id: 'choices-not-established',
      text: `${choicesNotEstablished} visit(s) have no established choice.`,
    });
  if (!full) {
    limits.push({
      id: 'observer-exclusions',
      text: 'Observer-safe: facilitator notes, perspective context, AI guidance, support documents, unshown slides, options and branches, option destinations, content inside conditions that were not met, saved answers and values, and any authored content not recorded as presented are excluded.',
    });
    limits.push({
      id: 'reconstructed-from-saved-state',
      text: `"Reconstructed from saved state" (${reconstructedCount} item(s)) means the text was rebuilt from the saved run state and the current Scenario content with the same logic the presentation uses to display it, reduced to plain text. It is not a captured screenshot, and it may differ from what was shown if the Scenario content changed or the run state was captured incompletely.`,
    });
    if (withheldCount)
      limits.push({
        id: 'observer-withheld',
        text: `${withheldCount} item(s) were withheld because this record cannot establish that they were shown as authored. Each is marked where it would appear.`,
      });
  } else {
    limits.push({
      id: 'full-facilitator',
      text: 'Full facilitator report: includes authored facilitator-only content, support documents and unshown branches that participants may never have seen. Authored content is not evidence that it was presented.',
    });
  }

  const binding = source.events?.binding ?? source.play?.binding ?? null;
  const run: AuditReportRun = {
    scenario: {
      title: scenario?.meta.title ?? null,
      schemaVersion: scenario?.version ?? binding?.schemaVersion ?? null,
      contentVersion: readContentVersion(scenario?.meta.contentVersion),
      modified: binding?.scenarioModified ?? scenario?.meta.modified ?? null,
      fingerprint: binding?.contentFingerprint ?? null,
      description: full ? nonblank(scenario?.meta.description) : null,
      author: full ? nonblank(scenario?.meta.author) : null,
      tags: full && scenario?.meta.tags?.length ? [...scenario.meta.tags] : null,
      sceneCount: scenario ? scenario.nodes.length : null,
    },
    startedAt: occurrences[0]?.firstRecordedAt ?? null,
    endedAt: occurrences.length ? endedAt : null,
    // The outcome is stated only when the recorded history and the saved route both end on it.
    outcome: facts
      ? ending.status === 'reached'
        ? facts.outcome
        : {
            reached: false,
            endingSceneId: null,
            label: null,
            status: null,
            statusType: null,
            score: null,
            scoreBand: null,
            feedback: null,
          }
      : null,
    pathLength: playLog ? playLog.steps.length : null,
    variables: full && facts ? facts.variables : null,
  };

  // Support documents read with the run's state where it ended (the last saved step).
  const lastStep = facts?.steps.at(-1);
  const endContext = scenario && lastStep ? buildContext(scenario, lastStep.entered) : null;
  const facilitator: AuditReport['facilitator'] =
    full && scenario
      ? {
          supportDocuments: (scenario.facilitation?.supportDocuments ?? []).map((doc) => ({
            title: doc.title,
            content: doc.content,
          })),
          supportDocumentsHtml: (scenario.facilitation?.supportDocuments ?? []).map((doc) =>
            renderStateAuthoredHtml(engine, doc.content, endContext)
          ),
          narrativeMap: runNarrativeMap(scenario, seen, shownTitles),
          unvisitedPages: unvisitedPages(scenario, seen, engine),
          unvisitedScenes: scenario.nodes
            .filter((node) => !seen.has(node.id))
            .map((node) => ({
              sceneId: node.id,
              title: node.data.title,
              content: node.data.content,
              presenterNotes: nonblank(node.data.presenterNotes),
            })),
        }
      : null;

  return freezeAuditValue({
    format: PRESENTATION_AUDIT_REPORT_FORMAT,
    audience,
    evidence: {
      bundleFormat: disclosure.format,
      bundleFilename: disclosure.filename,
      bundleDigest: disclosure.bundleDigest,
      bundleUtf8Bytes: disclosure.serializedUtf8Bytes,
      scenarioId: view.scenarioId,
      runId: view.runId,
      selectedAt: view.selectedAt,
      capturedAt: view.capturedAt,
      scenarioStatus: view.scenario.status,
    },
    summary: {
      // Metadata name, not a presented surface: quoted as authored and labelled as metadata.
      scenarioTitle: scenario
        ? { status: 'authored', text: scenario.meta.title }
        : withheld('scenario-not-matching'),
      sceneVisits: visits.length,
      distinctScenes: seen.size,
      revisits: visits.length - seen.size,
      recordedChoices,
      undoneChoices,
      choicesNotEstablished,
      ending,
      eventCount: source.events?.events.length ?? 0,
      firstRecordedAt: occurrences[0]?.firstRecordedAt ?? null,
      lastRecordedAt: occurrences.at(-1)?.lastRecordedAt ?? null,
      timer,
    },
    run,
    visits,
    facilitator,
    coverage: view.coverage.map((item) => ({ artifact: item.artifact, text: coverageText(item) })),
    limits,
    withheldCount,
  });
}

/** Descriptive local filename of the Markdown audit report; see `presentationAuditReportBasename`. */
export function presentationAuditReportFilename(report: AuditReport): string {
  return `${presentationAuditReportBasename(report)}.md`;
}

/**
 * Filename stem shared by the Markdown download and the printed report's Save as PDF name, for
 * example `harbor-drill-2026-12-03-presented-audit-report-observer-safe-7c4a92`. Only facts this
 * report prints: the Scenario name it quotes (dropped when withheld), its first recorded activity
 * date and the audience. The author-set version is not part of this report, so not of its name.
 */
export function presentationAuditReportBasename(report: AuditReport): string {
  const suffix = report.audience === 'full-facilitator' ? 'full-facilitator' : 'observer-safe';
  const title = report.summary.scenarioTitle;
  return runExportStem({
    title: title.status === 'withheld' ? null : title.text,
    startedAt: report.summary.firstRecordedAt,
    kind: 'presented',
    label: `audit-report-${suffix}`,
    runId: report.evidence.runId,
  });
}

// ---- Markdown renderer ----

/** Remove C0/C1 controls (except newline/tab when kept) and bidi overrides. */
function clean(text: string, keepLines: boolean): string {
  let out = '';
  for (const char of text.replace(/\r\n?/g, '\n')) {
    const code = char.codePointAt(0)!;
    if (keepLines && (char === '\n' || char === '\t')) out += char;
    else if (code < 32 || (code >= 0x7f && code < 0xa0)) out += ' ';
    else if ((code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069)) continue;
    else out += char;
  }
  return out;
}
/** Inline authored text: every ASCII punctuation mark is backslash-escaped (CommonMark). */
export function escapeMarkdownInline(text: string): string {
  return clean(text, false)
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[!-/:-@[-`{-~]/g, '\\$&');
}
/** Multi-line authored text as a fenced literal block; the fence outruns any backtick run. */
export function markdownLiteralBlock(text: string): string {
  const body = clean(text, true);
  const longest = Math.max(0, ...(body.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `${fence}text\n${body}\n${fence}`;
}
function code(text: string): string {
  const body = clean(text, false);
  const longest = Math.max(0, ...(body.match(/`+/g) ?? []).map((run) => run.length));
  const tick = '`'.repeat(longest + 1);
  return `${tick} ${body} ${tick}`;
}
function inlineText(value: AuditReportText): string {
  if (value.status === 'withheld') return `_\\[withheld: ${WITHHELD_TEXT[value.reason]}\\]_`;
  const text = escapeMarkdownInline(value.text) || '_(blank)_';
  return value.status === 'reconstructed' ? `${text} _(reconstructed from saved state)_` : text;
}
const BASIS_TEXT: Readonly<Record<'recorded-authored' | 'reconstructed' | 'authored', string>> = {
  'recorded-authored': 'Recorded as presented; wording from the matching authored source.',
  reconstructed:
    'Recorded as presented; reconstructed from saved state (plain text rebuilt with the presentation’s own logic, not a captured screen).',
  authored: 'Authored source; presentation of this wording is not established.',
};
/** One-line evidence basis shown above a quoted block. */
export function auditReportBasisText(status: keyof typeof BASIS_TEXT): string {
  return BASIS_TEXT[status];
}
/** Slides visits report each recorded slide; their exit choice line adds nothing observers saw. */
export function auditReportHidesChoice(visit: Pick<AuditReportVisit, 'content'>): boolean {
  return visit.content.status === 'see-slides';
}
function blockText(value: AuditReportContent, basis: boolean): string[] {
  if (value.status === 'see-slides') return ['_Slides mode: see slides below._'];
  if (value.status === 'withheld') return [`_\\[Withheld: ${WITHHELD_TEXT[value.reason]}.\\]_`];
  const lines: string[] = [];
  if (basis) lines.push(`_${BASIS_TEXT[value.status]}_`);
  lines.push(value.text.trim() ? markdownLiteralBlock(value.text) : '_(No body text)_');
  return lines;
}
function duration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
}
export function auditReportAudienceLabel(audience: AuditReportAudience): string {
  return audience === 'full-facilitator' ? 'Full facilitator' : 'Observer-safe';
}
export function auditReportEndingText(report: AuditReport): string {
  const ending = report.summary.ending;
  if (ending.status === 'reached') return `Reached at visit ${ending.visit}`;
  if (ending.status === 'reached-then-left')
    return `Reached at visit ${ending.visit}, then left (not on the final saved route)`;
  if (ending.status === 'reached-not-confirmed')
    return `Reached at visit ${ending.visit}; not confirmed by the final saved route`;
  if (ending.status === 'not-reached') return 'Not reached in the recorded history';
  return 'Not established';
}
export function auditReportChoiceText(choice: AuditReportChoice): string {
  if (choice.status === 'none') return 'None (ending Scene)';
  if (choice.status === 'not-established') return 'Not established by this record';
  return choice.standing ? 'Recorded' : 'Taken, later undone / not on the final saved route';
}

export function renderPresentationAuditReportMarkdown(report: AuditReport): string {
  const e = report.evidence;
  const s = report.summary;
  const full = report.audience === 'full-facilitator';
  const out: string[] = [
    `# Presentation audit report (${auditReportAudienceLabel(report.audience)})`,
    '',
    `**Scenario name (metadata):** ${inlineText(s.scenarioTitle)}`,
    '',
    full
      ? '> **Protected content.** This full facilitator report can include facilitator notes, support documents and unshown branches that participants may never have seen.'
      : '> **Observer-safe.** Only content this record establishes as shown to participants is included.',
    '',
    '## Evidence',
    '',
    `- Audit bundle file: ${code(e.bundleFilename)}`,
    `- Bundle SHA-256 fingerprint: ${code(e.bundleDigest)}`,
    `- Bundle format: ${code(e.bundleFormat)} (${e.bundleUtf8Bytes} bytes)`,
    `- Report format: ${code(report.format)}`,
    `- Scenario id: ${code(e.scenarioId)}`,
    `- Run id: ${code(e.runId)}`,
    `- Run selected at: ${e.selectedAt ? code(e.selectedAt) : 'Not retained'}`,
    `- Captured at: ${code(e.capturedAt)}`,
    `- Saved Scenario content: ${code(e.scenarioStatus)}`,
    '',
    'The JSON audit bundle is the evidence. This report is a readable summary generated locally from the same capture; verify the bundle by comparing its SHA-256 with the fingerprint above.',
    '',
    '## Summary',
    '',
    `- Scene visits: ${s.sceneVisits} (${s.distinctScenes} distinct Scenes, ${s.revisits} revisits)`,
    `- Recorded choices on the final route: ${s.recordedChoices}${s.undoneChoices ? ` (${s.undoneChoices} more taken and later undone)` : ''}${s.choicesNotEstablished ? ` (${s.choicesNotEstablished} visits without an established choice)` : ''}`,
    `- Ending Scene: ${auditReportEndingText(report)}${'title' in s.ending ? ` (${inlineText(s.ending.title)})` : ''}`,
    `- Recorded events: ${s.eventCount}`,
    `- First recorded activity: ${s.firstRecordedAt ? code(s.firstRecordedAt) : 'none'}`,
    `- Last recorded activity: ${s.lastRecordedAt ? code(s.lastRecordedAt) : 'none'}`,
    `- Presenter timer: ${s.timer ? `${duration(s.timer.accumulatedMs)} accumulated at save ${code(s.timer.savedAt)}${s.timer.runningAtSave ? ' (running at save; later time not included)' : ''}` : 'not available'}`,
    '',
    '## How to read this report',
    '',
    '- **Recorded as presented**: a recorded event shows this Scene, slide or option was presented; wording comes from the matching saved authored source.',
    '- **Reconstructed from saved state**: a recorded event shows it was presented; the plain text was rebuilt from the saved run state and current Scenario content with the logic the presentation uses. It is not a captured screenshot.',
    '- **Authored**: saved Scenario content; it is not evidence that participants saw it.',
    '- **Not established / withheld**: this record cannot establish it.',
    '',
    '## Scene visits',
    '',
  ];
  if (!report.visits.length) out.push('_No recorded Scene visits._', '');
  for (const visit of report.visits) {
    out.push(
      `### Visit ${visit.visit}: ${visit.title.status === 'withheld' ? 'Title withheld' : inlineText(visit.title)}`,
      ...(visit.title.status === 'withheld'
        ? ['', `Reason: ${WITHHELD_TEXT[visit.title.reason]}.`]
        : []),
      '',
      `- Scene id: ${code(visit.sceneId)}${visit.sceneVisit > 1 ? `; revisit (visit ${visit.sceneVisit} to this Scene)` : ''}`,
      `- Recorded: ${code(visit.firstRecordedAt)} to ${code(visit.lastRecordedAt)} (${visit.eventCount} events)`,
      `- Mode: ${visit.sceneMode ? code(visit.sceneMode) : 'not recorded'}`,
      `- Ending Scene: ${visit.terminal === null ? 'not established' : visit.terminal ? 'yes' : 'no'}`,
      '',
      '#### Content',
      '',
      ...blockText(visit.content, true),
      ''
    );
    for (const slide of visit.slides) {
      out.push(
        `#### Slide shown (H${slide.horizontal + 1} / V${slide.vertical + 1}${slide.step ? `, step ${slide.step + 1}` : ''}) at ${code(slide.recordedAt)}`,
        '',
        ...blockText(slide.content, true),
        ''
      );
    }
    if (visit.options) {
      out.push('#### Options displayed', '');
      if (!visit.options.length) out.push('_No options were displayed._');
      for (const option of visit.options)
        out.push(
          `- ${inlineText(option.label)}${option.enabled ? '' : ' (disabled)'}${option.chosen ? (visit.choice.status === 'recorded' && !visit.choice.standing ? ' (chosen, later undone)' : ' (**chosen**)') : ''}`
        );
      out.push('');
    }
    if (!auditReportHidesChoice(visit))
      out.push(
        `**Choice:** ${auditReportChoiceText(visit.choice)}${visit.choice.status === 'recorded' ? ` (${inlineText(visit.choice.label)})` : ''}`,
        ''
      );
    const f = visit.facilitator;
    if (f) {
      out.push('#### Facilitator detail (authored; not shown to participants)', '');
      const field = (label: string, text: string | null) => {
        if (text) out.push(`**${label}:**`, '', markdownLiteralBlock(text), '');
      };
      field('Perspective context', f.perspectiveContext);
      field('Presenter notes', f.presenterNotes);
      field('AI guidance', f.aiGuidance);
      f.slideNotes.forEach((note, i) => field(`Speaker note ${i + 1}`, note));
      if (f.authoredOptions.length) {
        out.push('**Authored options:**', '');
        for (const option of f.authoredOptions) {
          const destinations = option.destinations.length
            ? option.destinations
                .map((d) => (d.title === null ? code(d.sceneId) : escapeMarkdownInline(d.title)))
                .join(', ')
            : 'no destination';
          out.push(
            `- ${option.label === null ? '_(unlabelled)_' : escapeMarkdownInline(option.label)} → ${destinations} (${option.displayed ? 'displayed' : 'not recorded as displayed'}${option.chosen ? (visit.choice.status === 'recorded' && !visit.choice.standing ? ', chosen then undone' : ', chosen') : ''})`
          );
        }
        out.push('');
      }
      if (f.answers?.length) {
        out.push('**Answers and recorded values:**', '');
        for (const answer of f.answers)
          out.push(`- ${escapeMarkdownInline(answer.label)}: ${code(runValueText(answer.value))}`);
        out.push('');
      }
      if (f.variableChanges?.length) {
        out.push('**Variables changed:**', '');
        for (const change of f.variableChanges)
          out.push(
            `- ${escapeMarkdownInline(change.label ?? change.id)}: ${code(runValueText(change.before))} to ${code(runValueText(change.after))}`
          );
        out.push('');
      }
    }
  }
  if (report.facilitator) {
    out.push('## Support documents (authored)', '');
    if (!report.facilitator.supportDocuments.length) out.push('_None._', '');
    for (const doc of report.facilitator.supportDocuments)
      out.push(`### ${escapeMarkdownInline(doc.title)}`, '', markdownLiteralBlock(doc.content), '');
    out.push('## Scenes not recorded as presented (authored)', '');
    if (!report.facilitator.unvisitedScenes.length) out.push('_None._', '');
    for (const scene of report.facilitator.unvisitedScenes) {
      out.push(
        `### ${escapeMarkdownInline(scene.title)}`,
        '',
        `- Scene id: ${code(scene.sceneId)}`,
        '',
        markdownLiteralBlock(scene.content),
        ''
      );
      if (scene.presenterNotes)
        out.push('**Presenter notes:**', '', markdownLiteralBlock(scene.presenterNotes), '');
    }
  }
  out.push('## Bundle coverage', '');
  for (const item of report.coverage)
    out.push(`- ${AUDIT_REPORT_ARTIFACT_LABELS[item.artifact]}: ${item.text}`);
  out.push('', '## What this record cannot establish', '');
  for (const limit of report.limits) out.push(`- ${limit.text}`);
  out.push('');
  return out.join('\n');
}
