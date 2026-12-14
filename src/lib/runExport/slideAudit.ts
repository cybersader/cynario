/**
 * The model behind the slide layouts of a run PDF: Slide audit, One slide per page and Slides and
 * notes. It reads only the audience-redacted run report (the same model as the JSON, CSV and
 * readable report), so nothing here can reach material the audience setting left out.
 *
 * The run log records one "slide shown" event per reveal step. Printing one page per event repeats
 * the same slide half built, so events for the same slide in one scene visit are grouped into one
 * slide. Only steps the run actually recorded are ever drawn. The run data files keep every event.
 */
import type { RunExportAudience, RunExportStep, RunReport } from './runExport';
import type { RoomCanvas } from '@/lib/slides/roomSurface';
import { sceneModeText } from './runReportFormat';

/** How a slide that was revealed in steps is printed. */
export type BuildMode = 'final' | 'row' | 'stack';
export const BUILD_MODES: readonly { value: BuildMode; label: string }[] = [
  { value: 'final', label: 'Finished slide' },
  { value: 'row', label: 'Every step, side by side' },
  { value: 'stack', label: 'Every step, stacked' },
];

/** One recorded build state of a slide. `step` counts from 0 (the opening view). */
export interface SlideFrame {
  readonly step: number;
  readonly html: string | null;
  readonly text: string | null;
  readonly at: string | null;
  /** Drawn from the authored deck (Full facilitator), not the participant window's view. */
  readonly reference?: boolean;
}

export interface SlideGroup {
  /** "2", or "2.1" for a slide in a vertical stack. */
  readonly number: string;
  readonly of: number | null;
  readonly title: string | null;
  readonly firstAt: string | null;
  readonly lastAt: string | null;
  /** Separate times the slide was on screen in this visit (returning to it counts again). */
  readonly timesShown: number;
  /** When each separate showing started, in order. */
  readonly showings: readonly (string | null)[];
  /** Build states of the authored slide, counting the opening view; null when unknown. */
  readonly total: number | null;
  /** Recorded build states, one per distinct recorded step, in step order. */
  readonly frames: readonly SlideFrame[];
  /** Matching speaker note (Full facilitator only). */
  readonly note: string | null;
}

export interface AuditScene {
  readonly number: number;
  readonly title: string;
  readonly mode: string | null;
  readonly ending: boolean;
  readonly visit: number;
  readonly enteredAt: string | null;
  readonly durationSeconds: number | null;
  readonly isSlides: boolean;
  readonly slides: readonly SlideGroup[];
  /** Why no slides are drawn for a Slides scene, when that applies. */
  readonly slidesNote: string | null;
  /** True when slides are authored opening views, not recorded views (solo runs). */
  readonly authoredViews: boolean;
  /** Some recorded slides are drawn from the authored deck (Full facilitator). */
  readonly referenceViews: boolean;
  readonly shownHtml: string | null;
  readonly shownText: string | null;
  readonly chosen: string | null;
  readonly chosenUndone: boolean;
  /** Options the audience saw and the group did not choose. */
  readonly notChosen: readonly string[];
  /** Full facilitator only: scenes reachable from here that the run never visited. */
  readonly passed: readonly string[];
  /** Full facilitator only: the scene's presenter note as plain text. */
  readonly sceneNote: string | null;
  readonly theme: string | null;
  /** "Use app colors" for this scene visit: the app Appearance its slides adopted, or null for
   * the deck's own colors. The run's own record when it has one, else this device's setting. */
  readonly appColors: RoomCanvas | null;
}

export interface AuditSummary {
  readonly presented: boolean;
  readonly scenesVisited: number;
  readonly sceneCount: number | null;
  /** Grouped slides shown, null when the run did not record slides (solo). */
  readonly slidesShown: number | null;
  readonly choicesMade: number;
  readonly runSeconds: number | null;
  readonly startedAt: string | null;
  readonly endedAt: string | null;
  readonly outcome: string | null;
  /** The saved revision no longer matches, so no scene pages are rebuilt. */
  readonly historicalUnavailable: boolean;
  readonly route: readonly {
    readonly number: number;
    readonly title: string;
    readonly detail: string;
    /** Scene symbol, as on the Narrative Map. */
    readonly kind: 'decision' | 'slides' | 'other' | 'ending';
    readonly choice: string | null;
    readonly at: string | null;
  }[];
  /** Count of scenes not visited; null when the scenario size is unknown. */
  readonly notVisitedCount: number | null;
  /** Titles only for Full facilitator. Observer-safe and participant copies never get titles. */
  readonly notVisitedTitles: readonly string[] | null;
}

export interface SlideAuditModel {
  readonly audience: RunExportAudience;
  readonly summary: AuditSummary;
  readonly scenes: readonly AuditScene[];
}

const positionKey = (slide: { number: string }) => slide.number;

/**
 * Group one visit's recorded slide events. Events for the same slide merge into one group, in
 * order of first appearance; a return to a slide after another one counts as shown again.
 */
export function groupSlides(
  step: Pick<RunExportStep, 'slides'>,
  visuals: readonly (string | null)[] = [],
  totals: readonly (number | null)[] = [],
  notes: readonly (string | null)[] = [],
  references: readonly boolean[] = []
): SlideGroup[] {
  const groups = new Map<
    string,
    {
      number: string;
      of: number | null;
      title: string | null;
      firstAt: string | null;
      lastAt: string | null;
      runs: number;
      showings: (string | null)[];
      total: number | null;
      frames: Map<number, SlideFrame>;
      note: string | null;
    }
  >();
  let previous: string | null = null;
  step.slides.forEach((slide, index) => {
    const key = positionKey(slide);
    const stepIndex = slide.buildStep === null ? 0 : slide.buildStep - 1;
    let group = groups.get(key);
    if (!group) {
      group = {
        number: slide.number,
        of: slide.of,
        title: slide.title,
        firstAt: slide.shownAt,
        lastAt: slide.shownAt,
        runs: 0,
        showings: [],
        total: null,
        frames: new Map(),
        note: null,
      };
      groups.set(key, group);
    }
    if (previous !== key) {
      group.runs += 1;
      group.showings.push(slide.shownAt);
    }
    previous = key;
    if (slide.shownAt) group.lastAt = slide.shownAt;
    group.title ??= slide.title;
    const total = totals[index];
    if (typeof total === 'number' && total > 0) group.total = Math.max(group.total ?? 0, total);
    group.note ??= notes[index] ?? null;
    // The latest record of a step wins; a step that was never recorded is never drawn.
    group.frames.set(stepIndex, {
      step: stepIndex,
      html: visuals[index] ?? null,
      text: slide.title,
      at: slide.shownAt,
      ...(references[index] ? { reference: true } : {}),
    });
  });
  return [...groups.values()].map((g) => {
    const frames = [...g.frames.values()].sort((a, b) => a.step - b.step);
    const highest = frames.at(-1)?.step ?? 0;
    return {
      number: g.number,
      of: g.of,
      title: g.title,
      firstAt: g.firstAt,
      lastAt: g.lastAt,
      timesShown: g.runs,
      showings: g.showings,
      // A recorded step proves at least that many states, even if the source cannot be read.
      total: g.total === null ? null : Math.max(g.total, highest + 1),
      frames,
      note: g.note,
    };
  });
}

/** The frames a build mode draws. Every frame returned was recorded by the run. */
export function framesFor(group: SlideGroup, mode: BuildMode): readonly SlideFrame[] {
  if (!group.frames.length) return [];
  return mode === 'final' ? [group.frames.at(-1)!] : group.frames;
}

const times = (n: number) => (n === 2 ? 'shown twice' : `shown ${n} times`);

/**
 * "Slide 1 of 6, built in 4 steps" or "Slide 2 of 6, shown to step 2 of 4". Observer-safe copies
 * do not state how many steps a slide had beyond what was shown.
 */
export function slideCaption(group: SlideGroup, audience: RunExportAudience): string {
  const parts = [`Slide ${group.number}${group.of !== null ? ` of ${group.of}` : ''}`];
  const highest = (group.frames.at(-1)?.step ?? 0) + 1;
  const private_ = audience === 'full-facilitator';
  if (group.total !== null && group.total > 1) {
    if (highest < group.total)
      parts.push(
        private_ ? `shown to step ${highest} of ${group.total}` : `shown to step ${highest}`
      );
    else parts.push(`built in ${group.total} steps`);
  } else if (group.total === null && highest > 1) parts.push(`shown to step ${highest}`);
  if (group.timesShown > 1) parts.push(times(group.timesShown));
  return parts.join(', ');
}

/** Caption for one frame when every step is drawn. Only a Full facilitator copy, or a slide whose
 * every step was shown, states the total: otherwise it would reveal builds the room never saw. */
export function frameCaption(
  group: SlideGroup,
  frame: SlideFrame,
  audience: RunExportAudience
): string {
  const highest = (group.frames.at(-1)?.step ?? 0) + 1;
  const total =
    group.total !== null &&
    group.total > 1 &&
    (audience === 'full-facilitator' || highest >= group.total)
      ? ` of ${group.total}`
      : '';
  return `Step ${frame.step + 1}${total}`;
}

function textOnly(html: string | null): string | null {
  if (!html) return null;
  const text = html
    .replace(/<\/(p|li|h\d|div)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text || null;
}

/** Build the slide-layout model from one redacted run report. */
/** Optional viewer choices the player applies to slides on this device. */
export interface SlideAuditViewer {
  /** The app Appearance a scene visit's slides adopt under "Use app colors", or null. */
  readonly appColors?: (sceneId: string, visit: number) => RoomCanvas | null;
}

export function slideAuditModel(report: RunReport, viewer: SlideAuditViewer = {}): SlideAuditModel {
  const { data, display } = report;
  const full = data.audience === 'full-facilitator';
  const participant = data.audience === 'participant';
  const presented = data.run.kind === 'presented';
  const visitedIds = new Set(data.steps.map((step) => step.scene.id));
  const scenes: AuditScene[] = data.steps.map((step, index) => {
    const isSlides = step.scene.mode === 'slides';
    // A solo visit that recorded its slides reads like a presented one.
    const recorded = presented || display.slideRecorded?.[index] === true;
    let slides: SlideGroup[] = [];
    let slidesNote: string | null = null;
    if (isSlides) {
      if (display.historicalVisualsUnavailable)
        slidesNote = 'Historical slides unavailable: the saved revision could not be matched.';
      else if (participant) {
        // Participant copies draw no slides. A recorded visit says how many were seen.
        const seen = recorded ? groupSlides(step).length : 0;
        slidesNote = seen
          ? `You saw ${seen} ${seen === 1 ? 'slide' : 'slides'} in this visit. This copy does not draw them.`
          : 'This run recorded the scene visit, not which slides you saw.';
      } else {
        slides = groupSlides(
          step,
          display.slideVisuals?.[index] ?? [],
          display.slideSteps?.[index] ?? [],
          full ? (display.handoutNotes?.[index] ?? []) : [],
          full ? (display.slideReferences?.[index] ?? []) : []
        );
        const authored = recorded ? null : display.slideStepVisuals?.[index];
        if (authored)
          slides = slides.map((group) => {
            const built = authored[step.slides.findIndex((s) => s.number === group.number)];
            return built?.length
              ? {
                  ...group,
                  total: built.at(-1)!.step + 1,
                  frames: built.map((f) => ({
                    step: f.step,
                    html: f.html,
                    text: group.title,
                    at: null,
                  })),
                }
              : group;
          });
        if (!slides.length) slidesNote = 'No slides were recorded for this visit.';
      }
    }
    const options = step.options ?? [];
    const chosenOption = options.find((option) => option.chosen && option.label);
    const chosen = step.choice?.label ?? chosenOption?.label ?? null;
    const notChosen = options
      .filter((option) => !option.chosen && option.label && option.label !== chosen)
      .map((option) => option.label!);
    const passed: string[] = [];
    if (full && step.facilitator && chosen)
      for (const option of step.facilitator.options) {
        if (option.chosen) continue;
        for (const target of option.leadsTo)
          if (!visitedIds.has(target.id) && target.title && !passed.includes(target.title))
            passed.push(target.title);
      }
    return {
      number: step.number,
      title: step.scene.title ?? 'Title withheld',
      mode: step.scene.mode,
      ending: step.ending === true,
      visit: step.scene.visit,
      enteredAt: step.enteredAt,
      durationSeconds: step.durationSeconds,
      isSlides,
      slides,
      slidesNote,
      authoredViews: !recorded,
      referenceViews: presented && slides.some((g) => g.frames.some((f) => f.reference)),
      shownHtml: isSlides || display.historicalVisualsUnavailable ? null : display.stepShown[index],
      shownText: isSlides ? null : step.shown.text,
      chosen,
      chosenUndone: !!step.choice && !step.choice.onFinalRoute,
      notChosen,
      passed,
      sceneNote: full
        ? (textOnly(display.stepNotes[index]?.presenterNotes ?? null) ??
          step.facilitator?.presenterNotes ??
          null)
        : null,
      // A deck that declares no theme plays as `black`; a page that is not a deck has none.
      theme: isSlides ? (display.deckThemes?.[index] ?? 'black') : null,
      appColors: isSlides ? (viewer.appColors?.(step.scene.id, step.scene.visit) ?? null) : null,
    };
  });
  const sceneCount = data.scenario.sceneCount;
  const scenesVisited = data.outcome.scenesVisited;
  const notVisitedCount = sceneCount === null ? null : Math.max(0, sceneCount - scenesVisited);
  const summary: AuditSummary = {
    presented,
    scenesVisited,
    sceneCount,
    // Solo runs count slides only when every Slides visit recorded them; participant copies
    // draw no slides, so they claim no count.
    slidesShown:
      presented ||
      (!participant &&
        scenes.some((scene) => scene.isSlides) &&
        scenes.every((scene) => !scene.isSlides || !scene.authoredViews))
        ? scenes.reduce((sum, scene) => sum + scene.slides.length, 0)
        : null,
    choicesMade: data.steps.filter((step) => step.choice !== null).length,
    runSeconds: data.run.durationSeconds,
    startedAt: data.run.startedAt,
    endedAt: data.run.endedAt,
    outcome: data.outcome.reached ? data.outcome.label : null,
    historicalUnavailable: !!display.historicalVisualsUnavailable,
    route: scenes.map((scene) => ({
      number: scene.number,
      title: scene.title,
      kind: scene.ending
        ? 'ending'
        : scene.isSlides
          ? 'slides'
          : scene.mode === 'decision'
            ? 'decision'
            : 'other',
      detail: scene.isSlides
        ? scene.slides.length
          ? `${scene.slides.length} ${scene.slides.length === 1 ? 'slide' : 'slides'}`
          : 'Slides'
        : scene.ending
          ? 'Ending'
          : scene.mode === 'decision'
            ? 'Decision'
            : scene.mode
              ? sceneModeText(scene.mode)
              : 'Scene',
      choice: scene.chosen,
      at: scene.enteredAt,
    })),
    notVisitedCount,
    // Only a Full facilitator copy names scenes the group did not see.
    notVisitedTitles:
      full && data.scenesNotPresented
        ? data.scenesNotPresented.map((scene) => scene.title?.trim() || 'Untitled scene')
        : null,
  };
  return { audience: data.audience, summary, scenes };
}
