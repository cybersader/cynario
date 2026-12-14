import { slideStepCount } from './steps';
import type { GateResult } from '@/lib/runtime/playerRuntime';
import type { Output } from '@/types/scenario';
import { parseDeck, type Deck, type SubSlide } from './parseDeck';

export interface SlidesPosition {
  horizontal: number;
  vertical: number;
  /** Omitted for the initial view, preserving existing run records. */
  step?: number;
}

export function advancesSlideStep(from: SlidesPosition | null, to: SlidesPosition): boolean {
  return (
    !!from &&
    from.horizontal === to.horizontal &&
    from.vertical === to.vertical &&
    (to.step ?? 0) === (from.step ?? 0) + 1
  );
}

export type SlidesDirection = 'up' | 'down' | 'left' | 'right';

export interface SlidesSurface {
  position: SlidesPosition;
  subSlide: SubSlide;
}

export interface ResolvedSlidesOutput {
  output: Output;
  gate: GateResult;
}

export interface SlidesExit {
  outputId: string;
  label: string;
  enabled: boolean;
}

export type SlidesExitClassification =
  | { kind: 'none' }
  | { kind: 'single'; exit: SlidesExit }
  /** Two or more visible buttons: offered as choices after the final slide, like the
   * Player's choice band and a Decision Scene's choices in the Presenter. */
  | { kind: 'choices'; choices: SlidesExit[] }
  | { kind: 'unsupported'; reason: 'visible-non-button-output' };

export interface SlidesPositionState {
  position: SlidesPosition;
  ordinal: number;
  total: number;
  isFirst: boolean;
  isFinal: boolean;
  previous: SlidesPosition | null;
  next: SlidesPosition | null;
  current: SubSlide;
  nextSubSlide: SubSlide | null;
  currentNote: string | null;
}

export type SlidesPresenterAdapter =
  | {
      status: 'available';
      state: SlidesPositionState;
      exit: SlidesExit | null;
      /** Two or more end-of-deck choices, present only on the final surface. */
      choices: SlidesExit[];
    }
  | {
      status: 'unavailable';
      reason:
        | 'empty-deck'
        | 'invalid-position'
        | 'visible-non-button-output'
        | 'multiple-visible-buttons';
    };

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function exactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  return actual.length === wanted.length && actual.every((key, index) => key === wanted[index]);
}

function nonNegativeSafeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

export function sameSlidesPosition(left: SlidesPosition, right: SlidesPosition): boolean {
  return (
    left.horizontal === right.horizontal &&
    left.vertical === right.vertical &&
    (left.step ?? 0) === (right.step ?? 0)
  );
}

export function isSlidesPosition(value: unknown): value is SlidesPosition {
  const position = record(value);
  return !!(
    position &&
    (exactKeys(position, ['horizontal', 'vertical']) ||
      (exactKeys(position, ['horizontal', 'vertical', 'step']) &&
        nonNegativeSafeInteger(position.step) &&
        position.step > 0)) &&
    nonNegativeSafeInteger(position.horizontal) &&
    nonNegativeSafeInteger(position.vertical)
  );
}

export function flattenSlides(deck: Deck): SlidesSurface[] {
  return deck.slides.flatMap((slide, horizontal) =>
    slide.stack.map((subSlide, vertical) => ({
      position: { horizontal, vertical },
      subSlide,
    }))
  );
}

export function isSlidesPositionInDeck(deck: Deck, value: unknown): value is SlidesPosition {
  if (!isSlidesPosition(value)) return false;
  const sub = deck.slides[value.horizontal]?.stack[value.vertical];
  return !!sub && (!value.step || value.step <= slideStepCount(sub));
}

export function getSubSlideAt(deck: Deck, position: unknown): SubSlide | null {
  if (!isSlidesPositionInDeck(deck, position)) return null;
  return deck.slides[position.horizontal].stack[position.vertical];
}

export function getSlidesPositionState(deck: Deck, position: unknown): SlidesPositionState | null {
  if (!isSlidesPositionInDeck(deck, position)) return null;
  const surfaces = flattenSlides(deck);
  const index = surfaces.findIndex(
    (surface) =>
      surface.position.horizontal === position.horizontal &&
      surface.position.vertical === position.vertical
  );
  if (index < 0) return null;

  const current = surfaces[index].subSlide;
  const step = position.step ?? 0;
  const last = slideStepCount(current);
  const previousSlide = surfaces[index - 1];
  const atStep = (p: SlidesPosition, n: number): SlidesPosition =>
    n
      ? { horizontal: p.horizontal, vertical: p.vertical, step: n }
      : { horizontal: p.horizontal, vertical: p.vertical };
  return {
    position: { ...position },
    ordinal: index + 1,
    total: surfaces.length,
    isFirst: index === 0 && step === 0,
    isFinal: index === surfaces.length - 1 && step === last,
    previous: step
      ? atStep(position, step - 1)
      : previousSlide
        ? atStep(previousSlide.position, slideStepCount(previousSlide.subSlide))
        : null,
    next: step < last ? atStep(position, step + 1) : (surfaces[index + 1]?.position ?? null),
    current,
    nextSubSlide: step < last ? current : (surfaces[index + 1]?.subSlide ?? null),
    currentNote: current.note ?? null,
  };
}

/** Like PowerPoint, Keynote and Google Slides, a forward arrow (right or down) first
 * reveals the current slide's next build step and a back arrow (left or up) first
 * hides its latest one. Only with no step left does the arrow change slide: moving
 * back lands on the target fully revealed, like rewinding; moving forward starts the
 * target from its first step. This matches Space and Shift+Space. */
export function getDirectionalSlidesTarget(
  deck: Deck,
  position: unknown,
  direction: SlidesDirection
): SlidesPosition | null {
  if (!isSlidesPositionInDeck(deck, position)) return null;
  const step = position.step ?? 0;
  const forward = direction === 'right' || direction === 'down';
  const here = deck.slides[position.horizontal].stack[position.vertical];
  if (forward ? step < slideStepCount(here) : step > 0) {
    const n = step + (forward ? 1 : -1);
    return n
      ? { horizontal: position.horizontal, vertical: position.vertical, step: n }
      : { horizontal: position.horizontal, vertical: position.vertical };
  }
  const revealed = (target: SlidesPosition): SlidesPosition => {
    const sub = flattenSlides(deck).find(
      (surface) =>
        surface.position.horizontal === target.horizontal &&
        surface.position.vertical === target.vertical
    )?.subSlide;
    const last = sub ? slideStepCount(sub) : 0;
    return last ? { ...target, step: last } : target;
  };
  // A deck without vertical stacks is one row: Up and Down mean back and forward.
  if (deck.slides.every((slide) => slide.stack.length === 1)) {
    if (direction === 'up') direction = 'left';
    else if (direction === 'down') direction = 'right';
  }
  if (direction === 'up') {
    return position.vertical > 0
      ? revealed({ horizontal: position.horizontal, vertical: position.vertical - 1 })
      : null;
  }
  if (direction === 'down') {
    const target = { horizontal: position.horizontal, vertical: position.vertical + 1 };
    return isSlidesPositionInDeck(deck, target) ? target : null;
  }

  const horizontal = position.horizontal + (direction === 'left' ? -1 : 1);
  const target = { horizontal, vertical: 0 };
  if (!isSlidesPositionInDeck(deck, target)) return null;
  return direction === 'left' ? revealed(target) : target;
}

export function isImmediateSlidesNeighborTarget(
  deck: Deck,
  current: unknown,
  target: unknown
): target is SlidesPosition {
  const state = getSlidesPositionState(deck, current);
  if (!state || !isSlidesPositionInDeck(deck, target)) return false;
  return (
    (state.previous !== null && sameSlidesPosition(state.previous, target)) ||
    (state.next !== null && sameSlidesPosition(state.next, target))
  );
}

export function classifySlidesExit(
  outputs: readonly ResolvedSlidesOutput[]
): SlidesExitClassification {
  const visible = outputs.filter(({ gate }) => gate.visible);
  if (visible.some(({ output }) => output.type !== undefined && output.type !== 'button')) {
    return { kind: 'unsupported', reason: 'visible-non-button-output' };
  }
  const exits = visible.map(({ output, gate }) => ({
    outputId: output.id,
    label: output.label ?? '',
    enabled: gate.enabled,
  }));
  if (exits.length > 1) return { kind: 'choices', choices: exits };
  if (exits.length === 0) return { kind: 'none' };
  return { kind: 'single', exit: exits[0] };
}

export function deriveSlidesPresenterAdapter(
  deck: Deck,
  position: unknown,
  outputs: readonly ResolvedSlidesOutput[] = []
): SlidesPresenterAdapter {
  if (flattenSlides(deck).length === 0) {
    return { status: 'unavailable', reason: 'empty-deck' };
  }
  const state = getSlidesPositionState(deck, position);
  if (!state) return { status: 'unavailable', reason: 'invalid-position' };

  const exit = classifySlidesExit(outputs);
  if (exit.kind === 'unsupported') {
    return { status: 'unavailable', reason: exit.reason };
  }
  return {
    status: 'available',
    state,
    exit: state.isFinal && exit.kind === 'single' ? exit.exit : null,
    choices: state.isFinal && exit.kind === 'choices' ? exit.choices : [],
  };
}

export function deriveSlidesPresenterAdapterFromMarkdown(
  markdown: string,
  position: unknown,
  outputs: readonly ResolvedSlidesOutput[] = []
): SlidesPresenterAdapter {
  return deriveSlidesPresenterAdapter(parseDeck(markdown), position, outputs);
}
