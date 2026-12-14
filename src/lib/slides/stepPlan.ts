import {
  BUILD,
  MOTION,
  PACE,
  ENTER,
  SPEED,
  FIT,
  SIZE,
  MARK_SELECTOR,
  STEP,
  isMarkName,
  normalizeMark,
} from './marks';

interface StepEntry {
  element: Element;
  enter: number;
}

function isBuildChild(el: Element): boolean {
  if (el.matches('br, wbr, title, desc, defs')) return false;
  const parent = el.parentElement;
  if (parent?.matches(`table[${BUILD.attribute}]`)) return false;
  return (
    !!parent?.hasAttribute(BUILD.attribute) ||
    (el.localName === 'tr' && !!parent?.matches(`table[${BUILD.attribute}] > tbody`))
  );
}

/** Compile a sanitized tree into a click timeline. This engine has no visual effects. */
export function compileStepPlan(root: DocumentFragment) {
  const legacy = new Map<number, Element[]>();
  const scheduled = new Map<Element, number>();
  const automatic = new Set<Element>();
  const elements = root.querySelectorAll('*');
  const reserved = new Set<number>();
  const assign = (element: Element, click: number) => {
    scheduled.set(element, click);
    reserved.add(click);
  };
  for (const el of elements) {
    const key = el.getAttribute(STEP.attribute);
    if (key !== null && normalizeMark(STEP.attribute, key) !== null) {
      assign(el, Number(key));
    } else if (el.classList.contains('fragment') && el.hasAttribute('data-fragment-index')) {
      const index = Number(el.getAttribute('data-fragment-index'));
      if (Number.isSafeInteger(index) && index >= 0) {
        const group = legacy.get(index) ?? [];
        group.push(el);
        legacy.set(index, group);
      } else automatic.add(el);
    } else if (el.classList.contains('fragment') || isBuildChild(el)) {
      automatic.add(el);
    }
  }
  // Legacy indices are ranks. Preserve their historical sorting and grouping. New order keys
  // can share those slots; unused keys are compressed after ancestor ordering.
  [...legacy.keys()]
    .sort((a, b) => a - b)
    .forEach((index, rank) => {
      for (const el of legacy.get(index)!) assign(el, rank + 1);
    });
  let cursor = 1;
  const ancestors = new Map<Element, number>();
  for (const el of elements) {
    const parentClick = el.parentElement ? (ancestors.get(el.parentElement) ?? 0) : 0;
    if (automatic.has(el)) {
      cursor = Math.max(cursor, parentClick + 1);
      while (reserved.has(cursor)) cursor++;
      assign(el, cursor++);
    }
    ancestors.set(el, Math.max(parentClick, scheduled.get(el) ?? 0));
  }
  // Effective entrances include ancestor visibility. Compact only the occupied keys,
  // so neither sparse numbers nor a child hidden by its parent can create dead clicks.
  const entries: StepEntry[] = Array.from(scheduled.keys(), (element) => ({
    element,
    enter: ancestors.get(element)!,
  }));
  const ranks = new Map(
    [...new Set(entries.map((entry) => entry.enter))]
      .sort((a, b) => a - b)
      .map((key, i) => [key, i + 1])
  );
  for (const entry of entries) entry.enter = ranks.get(entry.enter)!;
  return { entries, count: ranks.size };
}

/** Fixed valueless marker for future step content kept only to reserve its space. */
export const STEP_RESERVED = 'data-step-reserved';

/**
 * Discard control marks, including those on containers that are themselves always visible.
 * With `reserve` (Fit all only), future steps stay in place as invisible, inert and
 * aria-hidden placeholders, so the slide is measured once in its final state.
 */
export function projectStepPlan(
  root: DocumentFragment,
  click: number,
  animate = false,
  reserve = false
): number {
  // The size hint renders as a fixed projection for the frame's Fit all pass.
  // The source policy already dropped every value other than keep and first.
  for (const el of root.querySelectorAll(`[${FIT.attribute}]`)) {
    const hint = normalizeMark(FIT.attribute, el.getAttribute(FIT.attribute) ?? '');
    el.removeAttribute(FIT.attribute);
    if (hint) el.setAttribute(SIZE, hint);
  }
  if (!root.querySelector(`.fragment,${MARK_SELECTOR}`)) return 0;
  const { entries, count } = compileStepPlan(root);
  const graphics = new Set(
    Array.from(root.querySelectorAll(MARK_SELECTOR), (el) => el.closest('svg')).filter(
      (svg) => svg !== null
    )
  );
  for (const { element: el, enter } of entries) {
    if (enter > click && !reserve) el.remove();
    else {
      if (enter > click) {
        el.setAttribute(STEP_RESERVED, '');
        el.setAttribute('aria-hidden', 'true');
        el.setAttribute('inert', '');
      }
      if (!el.classList.contains('fragment')) continue;
      el.classList.remove('fragment', 'fade-in');
      if (!el.classList.length) el.removeAttribute('class');
      el.removeAttribute('data-fragment-index');
    }
  }
  // Only the newly visible subtree gets a preset. Prior steps, reverse navigation,
  // restored positions and malformed-source fallback always paint their final state.
  if (animate) {
    const entering = new Set(entries.filter((e) => e.enter === click).map((e) => e.element));
    const active = new Map<Element, string>();
    for (const el of root.querySelectorAll('*')) {
      const parent = el.parentElement;
      const ownStep = entering.has(el);
      if (!ownStep && !(parent && active.has(parent))) continue;
      const build = ownStep && isBuildChild(el) ? parent?.closest(`[${BUILD.attribute}]`) : null;
      const own = el.getAttribute(MOTION.attribute) ?? build?.getAttribute(BUILD.attribute);
      const effect = own ?? (parent && active.get(parent)) ?? '';
      active.set(el, effect);
      if (!effect) continue;
      if (effect === 'draw') {
        // Unit path lengths make one keyframe fit every stroke. Leave authored
        // dash patterns and custom lengths untouched, including inherited dashes.
        if (
          !el.matches('svg :is(path,line,polyline,polygon,rect,circle,ellipse)') ||
          el.closest('[stroke-dasharray],[stroke-dashoffset]') ||
          (el.hasAttribute('pathLength') && el.getAttribute('pathLength') !== '1')
        )
          continue;
        el.setAttribute('pathLength', '1');
      } else if (!own) continue;
      el.setAttribute(ENTER, effect);
      const pace = el.closest(`[${PACE.attribute}]`)?.getAttribute(PACE.attribute);
      if (pace) el.setAttribute(SPEED, pace);
    }
  }
  for (const el of root.querySelectorAll(MARK_SELECTOR)) {
    for (const name of el.getAttributeNames()) if (isMarkName(name)) el.removeAttribute(name);
  }
  // A single image flattens its descendants in the accessibility tree. A labelled
  // group leaves the exposed SVG text navigable, without copying it into an aria
  // attribute or exceeding the graphic size limit. Keep the author's accessible name.
  for (const svg of graphics) {
    if (!svg.hasAttribute('role') || svg.getAttribute('role') === 'img')
      svg.setAttribute('role', 'group');
  }
  return count;
}
