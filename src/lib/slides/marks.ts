/** Declarative source vocabulary. No authored value becomes CSS, script or a URL. */
// Only implemented effects belong here. An unknown effect hint still
// requests a build on an older reader, but it never reaches the rendered DOM.
export const SUPPORTED_EFFECTS: readonly string[] = [
  'fade',
  'rise',
  'draw',
  'pop',
  'pulse',
  'slide-left',
  'slide-right',
  'highlight',
];
const PACES: readonly string[] = ['fast', 'normal', 'slow'];
export const MOTION = { attribute: 'data-motion', values: { words: SUPPORTED_EFFECTS } } as const;
export const PACE = { attribute: 'data-pace', values: { words: PACES } } as const;
// Fit all size hints: keep never shrinks; first shrinks before anything else.
export const FIT_HINTS: readonly string[] = ['keep', 'first'];
export const FIT = { attribute: 'data-fit', values: { words: FIT_HINTS } } as const;
// Render-only vocabulary. Never admitted by the source policy.
export const ENTER = 'data-cynario-enter';
export const SPEED = 'data-cynario-pace';
export const SIZE = 'data-cynario-fit';
export const isProjectionName = (name: string) => name === ENTER || name === SPEED || name === SIZE;
export const acceptsProjection = (name: string, value: string) =>
  name === ENTER
    ? SUPPORTED_EFFECTS.includes(value)
    : name === SPEED
      ? PACES.includes(value)
      : name === SIZE && FIT_HINTS.includes(value);
export const BUILD = { attribute: 'data-build', values: { effects: SUPPORTED_EFFECTS } } as const;
export const STEP = { attribute: 'data-step', values: { min: 1, max: 99 } } as const;
// Step marks build a click timeline. The size hint is admitted by the same source
// policy but never creates a step, so it stays out of the step selector.
const stepFamilies = [BUILD, STEP, MOTION, PACE] as const;
const families = [...stepFamilies, FIT] as const;
const registry = new Map(families.map((mark) => [String(mark.attribute), mark] as const));
export const MARK_SELECTOR = stepFamilies.map((mark) => `[${mark.attribute}]`).join(',');
export const isMarkName = (name: string) => !!registry.get(name)?.values;
export const isSourceMarkName = (name: string) =>
  registry.has(name) || families.some((mark) => name.startsWith(`${mark.attribute}-`));

/** A parser may have discarded the marked tag entirely (e.g. an orphan table row). */
export const hasMarkInSource = (html: string) => {
  for (const m of html.matchAll(/\s(data-[a-z-]+)(?=[\s=/>])/gi)) {
    const name = m[1].toLowerCase();
    if (isMarkName(name) && name !== FIT.attribute) return true;
  }
  return false;
};
/** Null rejects the instruction; the empty string is a valid, plain click build. */
export function normalizeMark(name: string, value: string): string | null {
  const rule = registry.get(name)?.values;
  if (!rule) return null;
  if ('effects' in rule) return rule.effects.includes(value) ? value : '';
  if ('words' in rule) return rule.words.includes(value) ? value : null;
  const n = Number(value);
  return Number.isSafeInteger(n) && String(n) === value && n >= rule.min && n <= rule.max
    ? value
    : null;
}
export const acceptsMark = (name: string, value: string) => normalizeMark(name, value) !== null;

export const BUILD_EXAMPLE = `<ul ${BUILD.attribute}><li>Survey the site</li><li>Choose a route</li></ul>`;
export const SVG_BUILD_EXAMPLE = `<svg viewBox="0 0 180 60" role="img" aria-label="Survey route">
  <g ${BUILD.attribute}="draw" data-pace="slow">
    <g><path d="M4 28h70" stroke="currentColor"/><text x="4" y="20">Depot</text></g>
    <g><path d="M74 28h80" stroke="currentColor"/><text x="85" y="52">Summit</text></g>
  </g>
</svg>`;
export const BUILD_GUIDANCE = `Store a finished diagram or HTML block once. In Slides, put ${BUILD.attribute} on its container to reveal one direct child per click. On a table it reveals body rows individually. Close every list item with </li>. Put ${STEP.attribute}="2" on elements that should appear together. Use plain integers from ${STEP.values.min} to ${STEP.values.max} as order keys; equal numbers appear together and gaps do not add clicks. For motion, set ${BUILD.attribute} to one of: ${SUPPORTED_EFFECTS.join(', ')}. Use draw for SVG strokes. Override an entering element with data-motion, and set data-pace to fast, normal or slow on the group or element. Omit the effect for an instant reveal. Back and reduced motion show the completed step without animation.`;

export const FIT_EXAMPLE = `<svg ${FIT.attribute}="keep" viewBox="0 0 960 400" role="img" aria-label="Network map"><rect x="40" y="40" width="880" height="320" fill="none" stroke="currentColor"/></svg>
<svg ${FIT.attribute}="first" viewBox="0 0 960 120" role="img" aria-label="Decorative wave"><path d="M0 60q240-60 480 0t480 0" fill="none" stroke="currentColor"/></svg>`;
export const FIT_GUIDANCE = `Fit all size hints: the View menu's Fit all size shrinks the largest picture first, then scales the whole slide, so it fits one screen. Steer it per element with ${FIT.attribute}. Put ${FIT.attribute}="keep" on something that must stay full size, such as a logo, a header, or the key diagram the room must read; the text around it scales instead. Put ${FIT.attribute}="first" on decorative or secondary art; it shrinks before anything else. Only keep and first are valid; any other value is dropped. Use keep on one or two elements at most: if kept content alone fills the screen, the slide scrolls rather than shrinking it. Other Slide sizes ignore the hint. Example:
${FIT_EXAMPLE}`;
