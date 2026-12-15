/**
 * Shared probes for the LMS presentation/playback browser proofs.
 *
 * Two halves, deliberately separated:
 *
 *  - PURE predicates, which decide whether a measurement is acceptable. They take
 *    plain numbers, so they are unit-tested in Node and reviewable without a
 *    browser.
 *  - READERS, which take anything with Playwright's `evaluate` shape (a `Page`,
 *    a `Frame`) and return those numbers. They are the only part that needs a
 *    real engine, and they read the layout the engine actually produced —
 *    `getBoundingClientRect` and `getComputedStyle`, never a value the app told
 *    us about itself.
 *
 * Nothing here asserts. Callers raise their own suite's error type so the
 * existing scripts keep their own reporting and artifact conventions.
 *
 * What this CANNOT establish, and no caller may claim it does: that a jsdom or
 * unit run proves geometry. Only a real browser run of the hosting script does.
 */

import type { Scenario } from '../../types/scenario';

/** A rectangle in CSS pixels, viewport-relative. */
export interface ProofBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PresentationGeometry {
  label: string;
  /** Only the explicit authoring-preview scroll reader supplies this evidence. */
  previewScroll?: PreviewScrollEvidence;
  viewport: { width: number; height: number };
  /** `document.documentElement` scroll vs client width — horizontal overflow. */
  documentScrollWidth: number;
  documentClientWidth: number;
  /** The presentation track (`.cy-presentation-track`). */
  track: ProofBox | null;
  /** The media element's measured border box, NOT its painted frame. */
  media: ProofBox | null;
  /** Measured border box minus computed border and padding on each side. */
  mediaContentBox: ProofBox | null;
  /** Resolved styles from the actual media element, not the authored projection. */
  objectFit: string | null;
  objectPosition: string | null;
  /** Hidden/clip ancestor padding boxes, even when no scroll overflow is reported. */
  mediaClips: { box: ProofBox; clipX: boolean; clipY: boolean }[];
  /** Intrinsic media size, so a crop or a distorted fit is visible numerically. */
  intrinsic: { width: number; height: number } | null;
  /** The player's own control bar, when the Scene shows one. */
  controls: ProofBox | null;
  /** Every interactive control inside the media surface, with its accessible name. */
  targets: {
    name: string;
    box: ProofBox;
    kind?: 'cold-start' | 'playback' | 'stage-toggle';
  }[];
  /** The nearest clipping ancestor that is NOT sized by its content, if any. */
  scrollport: (ProofBox & { clientHeight: number; scrollHeight: number; scrollTop: number }) | null;
  /**
   * The canvas inset probe the Player measures its available space FROM.
   *
   * Carried so a case can recompute the cap the product is required to publish
   * from media-independent inputs only, instead of asking whether the published
   * cap happens to look reasonable.
   */
  probe: ProofBox | null;
  /** The published cap, read back off the track's computed custom property. */
  mediaMaxHeightPx: number | null;
  /** Reading-measure outputs, to show text and media scale independently. */
  readingWidthPx: number | null;
  readingFontSizePx: number | null;
  /** The presentation projection the track is actually rendering. */
  projection: Record<string, string>;
  /**
   * The pointer the ENGINE reports for this context, read from
   * `matchMedia('(pointer: coarse)')` — the same query the product's `coarse:`
   * variant is compiled to. Carried because the product's target sizes are
   * pointer-conditional, so a floor applied without knowing the pointer is
   * measuring one design against another design's contract.
   */
  pointer: 'coarse' | 'fine';
  /**
   * The non-media chrome around the stage, measured independently of the
   * product's own reservation so a case can recompute the cap the Player is
   * required to publish. Positions and non-stage boxes only; the stage's height
   * appears nowhere.
   */
  chrome: {
    /** Probe top edge → stage top edge: the track's top padding plus anything above. */
    stageOffsetPx: number | null;
    /** The player's own control bar, border-box height. 0 when it renders none. */
    controlsHeightPx: number;
    /** Row gap between the stage and that bar. */
    controlsGapPx: number;
    /** The track's own bottom padding. */
    trackPaddingBottomPx: number;
  };
}

/**
 * The product's target-size floors, in CSS pixels, per POINTER — not per viewport.
 *
 * The media controls are `h-9 w-9` (36px) on a fine pointer and `coarse:h-11
 * coarse:w-11` (44px) under `@media (pointer: coarse)`, deliberately: WCAG 2.5.5
 * AAA's 44px is the touch floor, and 36px clears the AA 24px floor a mouse or a
 * trackpad is held to. A single unconditional 44 therefore cannot be satisfied by
 * the product as designed on a desktop context, and lowering it to 36
 * everywhere would stop proving the touch floor at all. Both numbers are kept,
 * and which one applies is decided by what the engine reports.
 */
export const MIN_TAP_TARGET_COARSE_PX = 44;
export const MIN_TAP_TARGET_FINE_PX = 36;

/** @deprecated Use `MIN_TAP_TARGET_COARSE_PX`; kept so no caller silently changes meaning. */
export const MIN_TAP_TARGET_PX = MIN_TAP_TARGET_COARSE_PX;

/** The floor that applies to a measurement, from the pointer it was taken under. */
export function minTapTargetPx(pointer: 'coarse' | 'fine'): number {
  return pointer === 'coarse' ? MIN_TAP_TARGET_COARSE_PX : MIN_TAP_TARGET_FINE_PX;
}

/** Anything with Playwright's evaluate contract: a `Page`, a `Frame`. */
export interface ProofScope {
  evaluate<R, A>(fn: (arg: A) => R | Promise<R>, arg: A): Promise<R>;
}

// ── Pure predicates ─────────────────────────────────────────────────────────

function fits(inner: number, outer: number, slack = 1): boolean {
  return inner <= outer + slack;
}

function validBox(box: ProofBox | null): boolean {
  return (
    box !== null &&
    [box.x, box.y, box.width, box.height, box.x + box.width, box.y + box.height].every(
      Number.isFinite
    ) &&
    box.width > 0 &&
    box.height > 0
  );
}

/**
 * CSS contain math, NOT independent evidence of painting. Acceptance also needs
 * the resolved fit and independently measured content/ancestor/viewport bounds.
 * The current markup resolves position to `50% 50%`; two-axis percent/px values
 * are supported too. Other CSS position grammars fail closed rather than guess.
 */
export function containedPaintedRect(
  content: ProofBox | null,
  intrinsic: PresentationGeometry['intrinsic'],
  position: string | null
): ProofBox | null {
  if (
    !content ||
    !validBox(content) ||
    !intrinsic ||
    !Number.isFinite(intrinsic.width) ||
    !Number.isFinite(intrinsic.height) ||
    intrinsic.width <= 0 ||
    intrinsic.height <= 0
  )
    return null;
  const tokens = position?.trim().split(/\s+/);
  if (!tokens || tokens.length !== 2) return null;
  const scale = Math.min(content.width / intrinsic.width, content.height / intrinsic.height);
  const width = intrinsic.width * scale;
  const height = intrinsic.height * scale;
  const offset = (token: string, free: number): number => {
    const match = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))(px|%)$/.exec(token);
    if (!match) return Number.NaN;
    const value = Number(match[1]);
    return match[2] === '%' ? (free * value) / 100 : value;
  };
  const painted = {
    x: content.x + offset(tokens[0], content.width - width),
    y: content.y + offset(tokens[1], content.height - height),
    width,
    height,
  };
  return validBox(painted) ? painted : null;
}

function rectClipped(painted: ProofBox, bound: ProofBox, clipX = true, clipY = true): boolean {
  return (
    (clipX &&
      (painted.x < bound.x - 1 || !fits(painted.x + painted.width, bound.x + bound.width))) ||
    (clipY &&
      (painted.y < bound.y - 1 || !fits(painted.y + painted.height, bound.y + bound.height)))
  );
}

/**
 * Everything wrong with ONE measurement, as human-readable lines. Empty means
 * the measurement is acceptable.
 *
 * `bound` is the box the media is required to fit inside: the viewport for a
 * top-level or iframe-hosted page, the scrollport's padding box when the Scene
 * sits in a bounded pane. `chromeAllowancePx` is the room the player keeps for
 * its own controls, so "fits" means "fits WITH its controls", not "fits if the
 * learner never needs to press anything".
 */
export function geometryProblems(
  geometry: PresentationGeometry,
  options: {
    /** Expected bound: 'viewport' or 'scrollport'. */
    bound: 'viewport' | 'scrollport';
    chromeAllowancePx?: number;
    /** Set when the Scene is expected to render a media stage at all. */
    requireMedia?: boolean;
    /**
     * Authoring surfaces legitimately scroll horizontally (the graph canvas) and
     * carry authoring affordances that are not learner tap targets. A case that
     * measures one of those says so here rather than lowering the floor for the
     * learner-facing cases.
     */
    allowDocumentOverflow?: boolean;
    skipTargets?: boolean;
    /**
     * Drop the VERTICAL fit assertions — and only those — for a case whose subject
     * is the uncapped default.
     *
     * Authored sizing is opt-in. On an unauthored Scene the Player publishes no
     * `--cy-presentation-media-max-h` at all, by design and for legacy
     * compatibility, so the media is laid out at its own intrinsic height and the
     * frame may well be taller than the viewport. Asserting "fits the fold" there
     * is asserting a promise the product never made: the honest default behaviour
     * is that the page scrolls. The horizontal, ratio and target-size assertions
     * still apply, because none of them depend on an authored height.
     *
     * This cannot be used to quiet a failing authored case: a measurement that
     * published a cap is rejected outright below, so the only cases it admits are
     * the ones that genuinely have no height to fit.
     */
    uncappedDefault?: boolean;
  }
): string[] {
  const problems: string[] = [];
  const at = `[${geometry.label}]`;
  const allowance = options.chromeAllowancePx ?? 0;
  const painted =
    geometry.objectFit === 'contain'
      ? containedPaintedRect(geometry.mediaContentBox, geometry.intrinsic, geometry.objectPosition)
      : null;
  const diagnosed = () =>
    problems.map(
      (problem) =>
        `${problem}; measurement=${JSON.stringify({
          media: geometry.media,
          content: geometry.mediaContentBox,
          intrinsic: geometry.intrinsic,
          objectFit: geometry.objectFit,
          objectPosition: geometry.objectPosition,
          painted,
          cap: geometry.mediaMaxHeightPx,
          probe: geometry.probe,
          clips: geometry.mediaClips,
          scrollport: geometry.scrollport,
          viewport: geometry.viewport,
        })}`
    );
  if (options.uncappedDefault && geometry.mediaMaxHeightPx !== null) {
    problems.push(
      `${at} this case waived the vertical fit as an uncapped default, but the Player published a ` +
        `${Math.round(geometry.mediaMaxHeightPx)}px cap: an authored height owes the fit and must be asserted`
    );
  }

  if (
    !options.allowDocumentOverflow &&
    !fits(geometry.documentScrollWidth, geometry.documentClientWidth)
  ) {
    problems.push(
      `${at} horizontal overflow: scrollWidth ${geometry.documentScrollWidth} > clientWidth ${geometry.documentClientWidth}`
    );
  }

  if (options.requireMedia && !geometry.media) {
    problems.push(`${at} no media box was measured`);
    return problems;
  }
  if (!geometry.media) return problems;

  const media = geometry.media;
  if (!validBox(media)) {
    problems.push(
      `${at} media has invalid geometry: ${media.width}x${media.height} at ${media.x},${media.y}`
    );
    return diagnosed();
  }

  if (!fits(media.x + media.width, geometry.viewport.width)) {
    problems.push(
      `${at} media right edge ${media.x + media.width} exceeds viewport width ${geometry.viewport.width}`
    );
  }

  if (options.bound === 'scrollport') {
    const port = geometry.scrollport;
    if (!port) {
      problems.push(`${at} expected a bounded scrollport ancestor and found none`);
    } else {
      const limit = port.y + port.clientHeight;
      if (!options.uncappedDefault && !fits(media.y + media.height + allowance, limit)) {
        problems.push(
          `${at} media bottom ${media.y + media.height} (+${allowance} chrome) exceeds the pane bottom ${limit}`
        );
      }
      if (geometry.mediaMaxHeightPx !== null && geometry.mediaMaxHeightPx > port.clientHeight) {
        problems.push(
          `${at} published cap ${geometry.mediaMaxHeightPx}px is taller than the pane it sits in (${port.clientHeight}px)`
        );
      }
    }
  } else if (
    !options.uncappedDefault &&
    !fits(media.y + media.height + allowance, geometry.viewport.height)
  ) {
    problems.push(
      `${at} media bottom ${media.y + media.height} (+${allowance} chrome) exceeds viewport height ${geometry.viewport.height}`
    );
  }

  if (geometry.controls) {
    const controls = geometry.controls;
    if (!fits(controls.x + controls.width, geometry.viewport.width)) {
      problems.push(`${at} control bar is clipped horizontally`);
    }
    // Vertical, so it moves with the media height and is waived for the same
    // reason: an uncapped default that is taller than the frame puts its own bar
    // below the fold and the learner scrolls to it, which is the legacy behaviour.
    if (!options.uncappedDefault && controls.y + controls.height > geometry.viewport.height + 1) {
      problems.push(
        `${at} control bar bottom ${controls.y + controls.height} is below the viewport fold ${geometry.viewport.height}`
      );
    }
  }

  if (geometry.objectFit === 'contain') {
    const content = geometry.mediaContentBox;
    if (!content || !validBox(content) || !painted) {
      problems.push(
        `${at} contain requires finite positive content/intrinsic geometry and a supported resolved object-position`
      );
    } else {
      if (rectClipped(content, media))
        problems.push(`${at} media content box exceeds its border box`);
      if (rectClipped(painted, content))
        problems.push(`${at} contained painted frame is clipped by the media content box`);
      // This ratio is a consistency check of the math, not independent crop proof.
      const want = geometry.intrinsic!.width / geometry.intrinsic!.height;
      const got = painted.width / painted.height;
      if (!Number.isFinite(want) || !Number.isFinite(got) || Math.abs(got / want - 1) > 1e-9) {
        problems.push(`${at} contained painted frame does not preserve the natural aspect ratio`);
      }
      for (const clip of geometry.mediaClips) {
        if (!validBox(clip.box)) {
          problems.push(`${at} media clipping ancestor has invalid geometry`);
        } else if (rectClipped(painted, clip.box, clip.clipX, clip.clipY)) {
          problems.push(`${at} contained painted frame is clipped by a measured ancestor`);
        }
      }
      // Window/pane scrolling may legitimately move the frame's top above the
      // visible bound. Preserve the existing bottom/chrome-fit contract there;
      // hidden-stage clips above still check ALL edges against measured boxes.
      const exceedsVisibleBound = (bound: ProofBox) =>
        !validBox(bound) ||
        rectClipped(painted, bound, true, false) ||
        (!options.uncappedDefault && !fits(painted.y + painted.height, bound.y + bound.height));
      const viewport = { x: 0, y: 0, ...geometry.viewport };
      if (exceedsVisibleBound(viewport)) {
        problems.push(`${at} contained painted frame exceeds viewport bounds`);
      }
      if (options.bound === 'scrollport' && geometry.scrollport) {
        const port = geometry.scrollport;
        const bound = { x: port.x, y: port.y, width: port.width, height: port.clientHeight };
        if (exceedsVisibleBound(bound)) {
          problems.push(`${at} contained painted frame exceeds pane bounds`);
        }
      }
    }
  } else if (geometry.intrinsic) {
    if (!['cover', 'fill', 'none', 'scale-down'].includes(geometry.objectFit ?? '')) {
      problems.push(`${at} resolved object-fit was not measured or is unsupported`);
    }
    const { width, height } = geometry.intrinsic;
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      problems.push(`${at} intrinsic media dimensions must be finite and positive`);
    } else {
      // Keep the existing divergence guard unchanged on every non-contain path.
      const want = width / height;
      const got = media.width / media.height;
      if (got > want * 2.5 || got < want / 2.5) {
        problems.push(
          `${at} media box ratio ${got.toFixed(3)} is far from the source ratio ${want.toFixed(3)}`
        );
      }
    }
  }

  const floor = minTapTargetPx(geometry.pointer);
  for (const target of options.skipTargets ? [] : geometry.targets) {
    if (target.box.width < floor || target.box.height < floor) {
      problems.push(
        `${at} control "${target.name}" is ${Math.round(target.box.width)}x${Math.round(
          target.box.height
        )} CSS px, below the ${floor}px ${geometry.pointer}-pointer floor`
      );
    }
  }

  return diagnosed();
}

export interface PreviewScrollEvidence {
  owner: ProofBox & {
    clientWidth: number;
    clientHeight: number;
    scrollWidth: number;
    scrollHeight: number;
    scrollTop: number;
    scrollLeft: number;
    overflowX: string;
    overflowY: string;
  };
  ancestryKnown: boolean;
  identity: boolean;
  authoringStage: boolean;
  zoomPercent: string | null;
  localClips: PresentationGeometry['mediaClips'];
  outerClips: PresentationGeometry['mediaClips'];
  nativeControls: boolean;
  mediaOccluders: ProofBox[];
  visibleMediaHit: boolean;
  /** Conservative bottom control strip, not a measurement of UA shadow widgets. */
  nativeDestination: { box: ProofBox; hit: boolean } | null;
  authoringDestinations: { name: string; box: ProofBox; hit: boolean; safe: boolean }[];
}

/** Intersect only the axes the engine says clip; offscreen document is not a crop. */
export function previewAperture(geometry: PresentationGeometry, media = true): ProofBox | null {
  const evidence = geometry.previewScroll;
  if (!evidence) return null;
  const port = evidence.owner;
  let left = Math.max(0, port.x);
  let top = Math.max(0, port.y);
  let right = Math.min(geometry.viewport.width, port.x + port.clientWidth);
  let bottom = Math.min(geometry.viewport.height, port.y + port.clientHeight);
  for (const clip of evidence.outerClips) {
    if (!validBox(clip.box)) return null;
    if (clip.clipX) {
      left = Math.max(left, clip.box.x);
      right = Math.min(right, clip.box.x + clip.box.width);
    }
    if (clip.clipY) {
      top = Math.max(top, clip.box.y);
      bottom = Math.min(bottom, clip.box.y + clip.box.height);
    }
  }
  for (const occluder of media ? evidence.mediaOccluders : []) {
    if (!validBox(occluder)) return null;
    if (
      occluder.x >= right ||
      occluder.x + occluder.width <= left ||
      occluder.y >= bottom ||
      occluder.y + occluder.height <= top
    )
      continue;
    if (occluder.y <= top) top = Math.max(top, occluder.y + occluder.height);
    else if (occluder.y + occluder.height >= bottom - 1) bottom = occluder.y;
    else return null; // Interior/unknown occlusion cannot become a coverage waiver.
  }
  const aperture = { x: left, y: top, width: right - left, height: bottom - top };
  return validBox(aperture) ? aperture : null;
}

/** Preview ONLY: retain contain/local-crop checks, replace fold-fit with reachability. */
export function previewScrollGeometryProblems(geometry: PresentationGeometry): string[] {
  const at = `[${geometry.label}]`;
  const evidence = geometry.previewScroll;
  if (!evidence) return [`${at} no explicit preview scroll evidence`];
  const problems = geometryProblems(
    { ...geometry, mediaClips: evidence.localClips },
    {
      bound: 'scrollport',
      requireMedia: true,
      uncappedDefault: true,
      allowDocumentOverflow: true,
      skipTargets: true,
    }
  );
  problems.push(...unauthoredDefaultProblems(geometry));
  if (!evidence.ancestryKnown || !evidence.identity)
    problems.push(`${at} unknown preview ancestry or nonidentity/unsupported transform`);
  if (!evidence.authoringStage || evidence.zoomPercent !== '100%')
    problems.push(`${at} preview must measure the edit stage at 100% zoom`);
  if (geometry.objectFit !== 'contain') problems.push(`${at} preview requires contain painting`);
  const port = evidence.owner;
  const max = port.scrollHeight - port.clientHeight;
  if (
    !validBox(port) ||
    ![
      port.clientWidth,
      port.clientHeight,
      port.scrollWidth,
      port.scrollHeight,
      port.scrollTop,
      port.scrollLeft,
    ].every(Number.isFinite) ||
    port.clientWidth <= 0 ||
    port.clientHeight <= 0 ||
    max <= 0 ||
    !['auto', 'scroll', 'overlay'].includes(port.overflowY) ||
    port.scrollTop < -1 ||
    port.scrollTop > max + 1
  )
    problems.push(`${at} preview has no real interactive auto/scroll owner with usable dimensions`);
  if (port.scrollWidth > port.clientWidth + 1 || Math.abs(port.scrollLeft) > 1)
    problems.push(`${at} preview horizontal overflow or sideways scrolling`);
  const aperture = previewAperture(geometry);
  if (!aperture) return [...problems, `${at} outer clips leave no usable visible aperture`];
  const painted = containedPaintedRect(
    geometry.mediaContentBox,
    geometry.intrinsic,
    geometry.objectPosition
  );
  const destinations = [
    ...(painted ? [{ name: 'painted frame', box: painted }] : []),
    ...(evidence.nativeDestination
      ? [{ name: 'native controls', box: evidence.nativeDestination.box }]
      : []),
    ...evidence.authoringDestinations,
  ];
  for (const destination of destinations) {
    const box = destination.box;
    const destinationAperture =
      'safe' in destination ? previewAperture(geometry, false)! : aperture;
    const contentTop = box.y - port.y + port.scrollTop;
    const contentBottom = contentTop + box.height;
    const earliestVisible = destinationAperture.y - port.y;
    const latestVisible = max + destinationAperture.y - port.y + destinationAperture.height;
    if (
      !validBox(box) ||
      rectClipped(box, destinationAperture, true, false) ||
      contentTop < earliestVisible - 1 ||
      contentBottom > latestVisible + 1 ||
      (destination.name !== 'painted frame' && box.height > destinationAperture.height + 1)
    )
      problems.push(
        `${at} ${destination.name} destination unreachable through the outer aperture/range`
      );
  }
  if (!evidence.nativeControls || !evidence.nativeDestination)
    problems.push(`${at} native playback controls are hidden, disabled or absent`);
  if (!evidence.authoringDestinations.length || evidence.authoringDestinations.some((d) => !d.safe))
    problems.push(`${at} authoring control access is absent or locally clipped/unsafe`);
  return problems;
}

/** Overlapping stops cover tall painting; do not assert it fits simultaneously. */
export function previewScrollTargets(geometry: PresentationGeometry): number[] {
  if (previewScrollGeometryProblems(geometry).length) return [];
  const port = geometry.previewScroll!.owner;
  const aperture = previewAperture(geometry)!;
  const painted = containedPaintedRect(
    geometry.mediaContentBox,
    geometry.intrinsic,
    geometry.objectPosition
  )!;
  const max = port.scrollHeight - port.clientHeight;
  const clamp = (value: number) => Math.max(0, Math.min(max, value));
  const top = clamp(painted.y + port.scrollTop - aperture.y);
  const bottom = clamp(painted.y + painted.height + port.scrollTop - aperture.y - aperture.height);
  const targets = [top];
  for (
    let target = top + aperture.height * 0.75;
    target < bottom;
    target += aperture.height * 0.75
  ) {
    if (targets.length >= 32) return []; // Hard bound on future browser input, not retry-to-green.
    targets.push(target);
  }
  targets.push(Math.max(top, bottom));
  const controlAperture = previewAperture(geometry, false)!;
  for (const destination of geometry.previewScroll!.authoringDestinations)
    targets.push(
      clamp(
        destination.box.y +
          destination.box.height +
          port.scrollTop -
          controlAperture.y -
          controlAperture.height
      )
    );
  return targets.filter((value, i) => i === 0 || Math.abs(value - targets[i - 1]) > 1);
}

export interface PreviewScrollStep {
  before: PresentationGeometry;
  target: number;
  samples: PresentationGeometry[];
  problems: string[];
}

/** Decide from actual displacement and continuous visible slices, never scrollHeight alone. */
export function previewReachabilityProblems(
  initial: PresentationGeometry,
  steps: PreviewScrollStep[],
  playback: { focused: boolean; beforePaused: boolean; afterPaused: boolean; timeAdvanced: boolean }
): string[] {
  const problems = previewScrollGeometryProblems(initial);
  const observed = [initial];
  for (const step of steps) {
    problems.push(...step.problems);
    if (step.samples.length < 4)
      problems.push('[preview-pane] insufficient settled scroll observations');
    const after = step.samples.at(-1);
    if (!after?.previewScroll || !step.before.previewScroll) {
      problems.push('[preview-pane] missing scroll displacement evidence');
      continue;
    }
    const beforePort = step.before.previewScroll.owner;
    const afterPort = after.previewScroll.owner;
    if (!Number.isFinite(step.target) || Math.abs(afterPort.scrollTop - step.target) > 1)
      problems.push('[preview-pane] wrong-target/no-op scroll');
    const beforePaint = containedPaintedRect(
      step.before.mediaContentBox,
      step.before.intrinsic,
      step.before.objectPosition
    );
    const afterPaint = containedPaintedRect(
      after.mediaContentBox,
      after.intrinsic,
      after.objectPosition
    );
    const delta = afterPort.scrollTop - beforePort.scrollTop;
    if (
      !beforePaint ||
      !afterPaint ||
      Math.abs(afterPaint.y - beforePaint.y + delta) > 1 ||
      Math.abs(afterPaint.height - beforePaint.height) > 1 ||
      Math.abs(afterPort.y - beforePort.y) > 1 ||
      Math.abs(afterPort.clientHeight - beforePort.clientHeight) > 1
    )
      problems.push(
        '[preview-pane] scroll did not displace the same painted document in a stationary pane'
      );
    observed.push(...step.samples);
  }
  if (
    !steps.length ||
    !steps.some(
      (s) =>
        Math.abs(
          (s.samples.at(-1)?.previewScroll?.owner.scrollTop ?? 0) -
            (s.before.previewScroll?.owner.scrollTop ?? 0)
        ) > 1
    )
  )
    problems.push('[preview-pane] no actual scrolling was observed');
  const slices: { top: number; bottom: number }[] = [];
  let nativeReachable = false;
  const authoring = new Set<string>();
  for (const sample of observed) {
    problems.push(...previewScrollGeometryProblems(sample));
    const aperture = previewAperture(sample);
    const frame = containedPaintedRect(
      sample.mediaContentBox,
      sample.intrinsic,
      sample.objectPosition
    );
    if (!aperture || !frame) continue;
    const top = Math.max(0, aperture.y - frame.y);
    const bottom = Math.min(frame.height, aperture.y + aperture.height - frame.y);
    if (bottom > top && sample.previewScroll!.visibleMediaHit) slices.push({ top, bottom });
    const evidence = sample.previewScroll!;
    if (evidence.nativeDestination?.hit && !rectClipped(evidence.nativeDestination.box, aperture))
      nativeReachable = true;
    for (const destination of evidence.authoringDestinations)
      if (destination.hit && !rectClipped(destination.box, previewAperture(sample, false)!))
        authoring.add(destination.name);
  }
  let covered = 0;
  for (const slice of slices.sort((a, b) => a.top - b.top)) {
    if (slice.top > covered + 1) break;
    covered = Math.max(covered, slice.bottom);
  }
  const initialFrame = containedPaintedRect(
    initial.mediaContentBox,
    initial.intrinsic,
    initial.objectPosition
  );
  if (!initialFrame || covered < initialFrame.height - 1)
    problems.push('[preview-pane] insufficient continuous upper/lower painted-frame coverage');
  if (
    !nativeReachable ||
    !playback.focused ||
    !playback.beforePaused ||
    playback.afterPaused ||
    !playback.timeAdvanced
  )
    problems.push(
      '[preview-pane] native controls were not visibly reachable with genuine focused playback input'
    );
  for (const destination of initial.previewScroll?.authoringDestinations ?? [])
    if (!authoring.has(destination.name))
      problems.push(`[preview-pane] authoring control ${destination.name} never became reachable`);
  return [...new Set(problems)];
}

/**
 * Did the context this measurement came from actually activate the pointer the
 * case is ABOUT?
 *
 * A narrow viewport is not a touch device: `@media (pointer: coarse)` keys off the
 * input, so a 380px desktop context renders the 36px control and a case that
 * measured it has proved nothing about the 44px one. This is asserted BEFORE the
 * floor is applied, so a context that silently lost its touch emulation fails
 * loudly instead of passing against the wrong contract.
 */
export function pointerContextProblems(
  geometry: PresentationGeometry,
  expected: 'coarse' | 'fine'
): string[] {
  if (geometry.pointer === expected) return [];
  return [
    `[${geometry.label}] the engine reports a ${geometry.pointer} pointer, but this case is about a ${expected} pointer, ` +
      `so the ${minTapTargetPx(expected)}px floor it means to prove is not the one the product rendered`,
  ];
}

// ── Nested bounded pane: the cap itself, not just "it fits" ──────────────────
//
// `geometryProblems(bound: 'scrollport')` asks whether the media happens to fit
// the pane. That is one-sided: a cap that is far too SMALL fits everything, and a
// cap taken from the viewport instead of the pane also fits whenever the pane
// happens to be the taller of the two. These predicates ask the other question —
// is the published cap the pane's own answer? — which has exactly one correct
// value and so fails in both directions.

/**
 * The non-media chrome the Player is REQUIRED to reserve, recomputed here from
 * the measurement's own independently-read parts.
 *
 * This is the test's own arithmetic over the test's own DOM reads — a stage
 * POSITION, the control bar's box, the track's padding — not a number the app
 * reported and not a call into the product's implementation. It is what makes the
 * cap assertions below two-sided: a reservation that covers only the track padding
 * (the defect this replaced) and a reservation inflated to make something fit are
 * both numerically different from this.
 *
 * `null` when the measurement has no stage, in which case there is no stage chrome
 * to require and a case that needs one must say so.
 */
export function expectedMediaChromePx(geometry: PresentationGeometry): number | null {
  const chrome = geometry.chrome;
  if (!chrome) return null;
  const offset = chrome.stageOffsetPx;
  if (offset === null || !Number.isFinite(offset)) return null;
  const positive = (value: number): number => (Number.isFinite(value) && value > 0 ? value : 0);
  const controls = positive(chrome.controlsHeightPx);
  const gap = controls > 0 ? positive(chrome.controlsGapPx) : 0;
  return Math.round(
    Math.max(0, positive(offset) + controls + gap + positive(chrome.trackPaddingBottomPx))
  );
}

/**
 * The cap the Player MUST publish for one measurement inside a bounded pane.
 *
 * Every input is media-independent: the pane's padding box, the probe's top edge
 * and the viewport the activity was given. The media stage appears nowhere, which
 * is the whole property the cap claims to have. An answer taken from the viewport
 * alone (the pane ignored) and an answer frozen before the pane was shortened are
 * both numerically different from this, so matching it is a real claim.
 *
 * `null` means the measurement cannot support the question at all — no pane, no
 * probe, or a pane with no usable height — and callers must treat that as a
 * failure of the case rather than as a pass.
 */
export function expectedPaneCapPx(
  geometry: PresentationGeometry,
  chromeAllowancePx?: number | null
): number | null {
  const port = geometry.scrollport;
  const probe = geometry.probe;
  if (!port || !probe) return null;
  if (!Number.isFinite(port.clientHeight) || port.clientHeight <= 0) return null;
  if (!Number.isFinite(geometry.viewport.height) || geometry.viewport.height <= 0) return null;
  // An explicit allowance means "prove this constant". Unset means "prove the
  // reservation the product is required to measure", recomputed independently.
  const allowance =
    typeof chromeAllowancePx === 'number' && Number.isFinite(chromeAllowancePx)
      ? chromeAllowancePx
      : expectedMediaChromePx(geometry);
  if (allowance === null) return null;
  const bottom = Math.min(geometry.viewport.height, port.y + port.clientHeight);
  const top = Math.max(Math.max(0, probe.y), port.y);
  return Math.max(0, bottom - top - allowance);
}

export interface PaneCapOptions {
  /**
   * A FIXED reservation to hold the cap to. Left unset, the required reservation
   * is recomputed from the measurement's own chrome parts, which is what the
   * product is required to do.
   */
  chromeAllowancePx?: number | null;
  /** Rounding and sub-pixel slack, in CSS pixels. */
  slackPx?: number;
  /** Floor below which a "cap" is a collapse, not a cap. */
  minCapPx?: number;
}

const round = (value: number): number => Math.round(value);

/**
 * Everything wrong with the CAP of one measurement taken inside a bounded pane.
 *
 * Nothing here is conditional on the cap being present: a surface that is meant
 * to publish one and does not is the defect, not an exemption.
 */
export function paneCapProblems(geometry: PresentationGeometry, options: PaneCapOptions): string[] {
  const problems: string[] = [];
  const at = `[${geometry.label}]`;
  const slack = options.slackPx ?? 2;
  const minCap = options.minCapPx ?? 24;
  const port = geometry.scrollport;
  const probe = geometry.probe;

  if (!port) {
    problems.push(`${at} no bounded pane was measured, so there is no nested cap to prove`);
    return problems;
  }
  if (!probe) {
    problems.push(
      `${at} the presentation probe was not measurable, so the required cap is unknown`
    );
    return problems;
  }
  if (port.scrollHeight - port.clientHeight <= 1) {
    problems.push(
      `${at} the pane does not actually scroll (scrollHeight ${round(port.scrollHeight)} vs clientHeight ${round(port.clientHeight)}), so it is not the bounded host this case is about`
    );
  }

  const cap = geometry.mediaMaxHeightPx;
  if (cap === null) {
    problems.push(
      `${at} the Player published no --cy-presentation-media-max-h inside a bounded pane, so the measured fit is a property of the page CSS and not of a cap`
    );
    return problems;
  }
  if (!Number.isFinite(cap) || cap <= 0) {
    problems.push(`${at} published cap is ${cap}, which is not a finite positive height`);
    return problems;
  }
  if (cap < minCap) {
    problems.push(`${at} published cap ${round(cap)}px is a collapse, below the ${minCap}px floor`);
  }

  const requiredChrome =
    typeof options.chromeAllowancePx === 'number' && Number.isFinite(options.chromeAllowancePx)
      ? options.chromeAllowancePx
      : expectedMediaChromePx(geometry);
  if (requiredChrome === null) {
    problems.push(
      `${at} the required non-media chrome could not be measured (no media stage was found), so the cap cannot be checked against the space the stage actually has`
    );
    return problems;
  }
  const expected = expectedPaneCapPx(geometry, requiredChrome);
  if (expected === null) {
    problems.push(`${at} the pane's own answer could not be derived from the measurement`);
    return problems;
  }
  if (Math.abs(cap - expected) > slack) {
    problems.push(
      `${at} published cap ${round(cap)}px is not the pane's own answer ${round(expected)}px ` +
        `(pane y ${round(port.y)} clientHeight ${round(port.clientHeight)}, probe top ${round(probe.y)}, ` +
        `viewport height ${round(geometry.viewport.height)}, chrome ${round(requiredChrome)} ` +
        `= stage offset ${round(geometry.chrome?.stageOffsetPx ?? Number.NaN)} + controls ${round(
          geometry.chrome?.controlsHeightPx ?? 0
        )} + gap ${round(geometry.chrome?.controlsGapPx ?? 0)} + track pad ${round(
          geometry.chrome?.trackPaddingBottomPx ?? 0
        )})`
    );
  }
  if (cap > port.clientHeight + slack) {
    problems.push(
      `${at} published cap ${round(cap)}px is taller than the pane it sits in (${round(port.clientHeight)}px)`
    );
  }
  return problems;
}

/**
 * Independent preflight of BOTH pane budgets, before accepting any published cap.
 * A mathematically correct 13px/zero answer is an invalid strict-fit fixture, not
 * permission to lower the existing 24px floor or accept the no-cap fallback.
 */
export function paneFixtureProblems(
  geometry: PresentationGeometry,
  heights: readonly number[]
): string[] {
  const problems: string[] = [];
  const at = `[${geometry.label}]`;
  const port = geometry.scrollport;
  const chrome = expectedMediaChromePx(geometry);
  if (!port || !geometry.probe || chrome === null || !validBox(geometry.controls))
    return [`${at} fixture feasibility needs a pane, probe, real stage chrome and control bar`];
  if (
    ![
      port.x,
      port.y,
      port.width,
      port.clientHeight,
      port.scrollHeight,
      geometry.probe.y,
      geometry.probe.width,
      geometry.viewport.height,
    ].every(Number.isFinite) ||
    port.width <= 0 ||
    port.clientHeight <= 0 ||
    geometry.probe.width <= 0
  )
    problems.push(`${at} fixture media-independent bounds must be finite and measurable`);
  if (port.scrollHeight - port.clientHeight <= 1)
    problems.push(`${at} fixture root must really overflow the bounded pane`);
  if (!validBox(geometry.media))
    problems.push(`${at} fixture needs an actually measurable local media surface`);
  const cold = geometry.targets.find((target) => target.kind === 'cold-start');
  const playback = geometry.targets.find((target) => target.kind === 'playback');
  const floor = minTapTargetPx(geometry.pointer);
  for (const [name, target] of [
    ['cold-start', cold],
    ['playback', playback],
  ] as const) {
    if (!target || !validBox(target.box)) {
      problems.push(`${at} fixture needs an actually measured ${name} target`);
    } else {
      if (target.box.width < floor || target.box.height < floor)
        problems.push(`${at} fixture ${name} target is below the ${floor}px pointer floor`);
      const surface = name === 'cold-start' ? geometry.media : geometry.controls;
      if (!surface || target.box.width > surface.width + 1)
        problems.push(`${at} fixture ${name} target cannot fit its actual surface width`);
    }
  }
  if (Math.abs(geometry.controls!.height - geometry.chrome.controlsHeightPx) > 1)
    problems.push(`${at} fixture chrome does not match the actual control bar height`);
  const budgets = heights.map((height) =>
    expectedPaneCapPx({ ...geometry, scrollport: { ...port, height, clientHeight: height } })
  );
  heights.forEach((height, i) => {
    const budget = budgets[i];
    const minimum = Math.max(24, cold?.box.height ?? floor);
    if (
      !Number.isFinite(height) ||
      height <= 0 ||
      budget === null ||
      !Number.isFinite(budget) ||
      budget < minimum
    )
      problems.push(
        `${at} ${height}px pane has ${budget ?? 'unknown'}px independently available: infeasible strict-fit fixture (needs 24px media floor and actual cold-start height ${cold?.box.height ?? 'unknown'}px)`
      );
  });
  if (
    budgets.length < 2 ||
    budgets.some((budget) => budget === null) ||
    Math.abs((budgets[0] ?? 0) - (budgets[budgets.length - 1] ?? 0)) < 24
  )
    problems.push(`${at} fixture pane budgets do not discriminate a stale cap by at least 24px`);
  if (geometry.probe.y - Math.max(0, port.y) < 24 || port.scrollHeight - port.clientHeight < 24)
    problems.push(`${at} fixture lacks 24px of actual scroll/probe cap-change headroom`);
  return problems;
}

/** Strict containment of the cold-start target AND playback bar in an accepted pane. */
export function paneControlContainmentProblems(geometry: PresentationGeometry): string[] {
  const problems: string[] = [];
  const port = geometry.scrollport;
  if (!port) return [`[${geometry.label}] control containment needs a bounded pane`];
  const aperture = {
    ...port,
    height: Math.min(port.clientHeight, geometry.viewport.height - port.y),
  };
  const contains = (outer: ProofBox | null, inner: ProofBox) =>
    validBox(outer) &&
    validBox(inner) &&
    inner.x >= outer!.x - 1 &&
    inner.y >= outer!.y - 1 &&
    inner.x + inner.width <= outer!.x + outer!.width + 1 &&
    inner.y + inner.height <= outer!.y + outer!.height + 1;
  for (const kind of ['cold-start', 'playback'] as const) {
    const target = geometry.targets.find((candidate) => candidate.kind === kind);
    if (
      !target ||
      !contains(aperture, target.box) ||
      !contains(kind === 'cold-start' ? geometry.media : geometry.controls, target.box)
    )
      problems.push(
        `[${geometry.label}] ${kind} target is absent or not fully contained in its surface and pane`
      );
  }
  if (!geometry.controls || !contains(aperture, geometry.controls))
    problems.push(`[${geometry.label}] playback bar is absent or not fully contained in the pane`);
  return problems;
}

// ── Authored fit: the cap the AUTHOR asked for, and what it has to leave room for ──
//
// `geometryProblems` asks whether a measurement happens to fit. On an UNAUTHORED
// Scene that question has no cap behind it — the product publishes none by design,
// so the fit is a property of the page's own CSS and the case is measuring the
// browser, not the contract. These predicates are for the other half: a Scene that
// authored a height, where there is a specific cap the Player owes and a specific
// thing that cap has to leave on screen.

export interface AuthoredFitExpectation {
  /** The box the authored stage is sized against. */
  bound: 'viewport' | 'scrollport';
  /** The authored height token the track must report back. */
  height: string;
  /**
   * The share of the available space that token means, stated LITERALLY by the
   * case rather than imported from the implementation. `fill` is 1: the whole of
   * it, which is the value that makes the reservation load-bearing — if the
   * chrome were not reserved, a share of 1 would put the control bar off the
   * bottom of the frame by exactly the chrome's height.
   */
  share: number;
  /**
   * Require a player control bar to have been measured. Without this a Scene that
   * rendered no controls passes the control-bound check vacuously, which is the
   * easiest way to make a fit case look green while proving nothing.
   */
  requireControls?: boolean;
  slackPx?: number;
}

export function authoredFitProblems(
  geometry: PresentationGeometry,
  expect: AuthoredFitExpectation
): string[] {
  const problems: string[] = [];
  const at = `[${geometry.label}]`;
  const slack = expect.slackPx ?? 2;

  const reported = geometry.projection?.presentationMediaHeight;
  if (reported !== expect.height) {
    problems.push(
      `${at} the track reports media height "${reported ?? '(none)'}", so this case did not measure the authored "${expect.height}" projection it claims to`
    );
  }

  const chrome = expectedMediaChromePx(geometry);
  if (chrome === null) {
    problems.push(`${at} no media stage was measured, so an authored fit cannot be checked`);
    return problems;
  }
  if (expect.requireControls !== false && !geometry.controls) {
    problems.push(
      `${at} no player control bar was measured, so "fits with its controls" would pass vacuously`
    );
  }

  const probe = geometry.probe;
  if (!probe) {
    problems.push(`${at} the presentation probe was not measurable`);
    return problems;
  }
  let boundBottom: number;
  let boundTop: number;
  if (expect.bound === 'scrollport') {
    const port = geometry.scrollport;
    if (!port) {
      problems.push(`${at} expected a bounded scrollport ancestor and found none`);
      return problems;
    }
    boundBottom = Math.min(geometry.viewport.height, port.y + port.clientHeight);
    boundTop = Math.max(Math.max(0, probe.y), port.y);
  } else {
    boundBottom = geometry.viewport.height;
    boundTop = Math.max(0, probe.y);
  }

  const cap = geometry.mediaMaxHeightPx;
  if (cap === null) {
    problems.push(
      `${at} the Scene authored media height "${expect.height}" and the Player published no --cy-presentation-media-max-h, so nothing capped the stage`
    );
    return problems;
  }
  const expectedCap = Math.max(1, Math.round((boundBottom - boundTop - chrome) * expect.share));
  if (Math.abs(cap - expectedCap) > slack) {
    problems.push(
      `${at} published cap ${round(cap)}px is not ${expect.share} of the space left after the real chrome, ${round(expectedCap)}px ` +
        `(bound ${round(boundTop)}→${round(boundBottom)}, chrome ${round(chrome)} = stage offset ${round(
          geometry.chrome?.stageOffsetPx ?? Number.NaN
        )} + controls ${round(geometry.chrome?.controlsHeightPx ?? 0)} + gap ${round(
          geometry.chrome?.controlsGapPx ?? 0
        )} + track pad ${round(geometry.chrome?.trackPaddingBottomPx ?? 0)})`
    );
  }

  // The point of the reservation, asserted directly rather than inferred from the
  // cap: the stage fits AND the controls the learner has to press are still on
  // screen. Both edges are measured against the same bound.
  const media = geometry.media;
  if (!media) {
    problems.push(`${at} no media box was measured`);
  } else if (media.y + media.height > boundBottom + 1) {
    problems.push(
      `${at} authored "${expect.height}" media bottom ${round(media.y + media.height)} exceeds the ${expect.bound} bottom ${round(boundBottom)}`
    );
  }
  if (geometry.controls) {
    const controls = geometry.controls;
    if (controls.y + controls.height > boundBottom + 1) {
      problems.push(
        `${at} authored "${expect.height}" left the control bar at ${round(controls.y + controls.height)}, below the ${expect.bound} bottom ${round(boundBottom)}`
      );
    }
    if (media && controls.y + 1 < media.y + media.height) {
      problems.push(
        `${at} the control bar top ${round(controls.y)} overlaps the media bottom ${round(media.y + media.height)}`
      );
    }
  }
  return problems;
}

/**
 * The OTHER half: an unauthored Scene must still publish no cap at all, so the
 * legacy default stays exactly what it was. A case that measures the default and
 * finds a cap has found a new opinion applied retroactively.
 */
export function unauthoredDefaultProblems(geometry: PresentationGeometry): string[] {
  const problems: string[] = [];
  const at = `[${geometry.label}]`;
  const reported = geometry.projection?.presentationMediaHeight;
  if (reported !== undefined && reported !== 'default') {
    problems.push(
      `${at} this case is about the unauthored default and the track reports "${reported}"`
    );
  }
  if (geometry.mediaMaxHeightPx !== null) {
    problems.push(
      `${at} an unauthored Scene published a media cap (${round(geometry.mediaMaxHeightPx)}px); the default is uncapped and must stay uncapped`
    );
  }
  return problems;
}

export interface PaneMotionOptions extends PaneCapOptions {
  /** The pane's scroll offset must move at least this far. */
  minScrolledPx?: number;
  /** The two required caps must differ by at least this much, or the case is vacuous. */
  minCapDeltaPx?: number;
  /** The pane's own height must change by at least this much (resize case only). */
  minHeightDeltaPx?: number;
}

function sharedPaneMotionProblems(
  before: PresentationGeometry,
  after: PresentationGeometry,
  options: PaneMotionOptions
): string[] {
  const problems: string[] = [];
  const at = `[${before.label} → ${after.label}]`;
  const minCapDelta = options.minCapDeltaPx ?? 24;

  // The OUTER frame must be identical, or the case has proved that a window resize
  // moves the cap — which the viewport cases already prove — rather than that the
  // pane does.
  if (
    before.viewport.width !== after.viewport.width ||
    before.viewport.height !== after.viewport.height
  ) {
    problems.push(
      `${at} the viewport changed (${before.viewport.width}x${before.viewport.height} → ${after.viewport.width}x${after.viewport.height}), so this is a window case, not a pane case`
    );
  }

  if (JSON.stringify(before.chrome) !== JSON.stringify(after.chrome))
    problems.push(`${at} media-independent chrome changed within the fixed-width pane case`);
  if (before.probe && after.probe && Math.abs(before.probe.width - after.probe.width) > 1)
    problems.push(`${at} probe width changed within the fixed-width pane case`);

  const expectedBefore = expectedPaneCapPx(before, options.chromeAllowancePx);
  const expectedAfter = expectedPaneCapPx(after, options.chromeAllowancePx);
  if (expectedBefore === null || expectedAfter === null) {
    problems.push(`${at} one of the two measurements could not support a required cap`);
    return problems;
  }
  if (Math.abs(expectedAfter - expectedBefore) < minCapDelta) {
    problems.push(
      `${at} the required cap barely moved (${round(expectedBefore)}px → ${round(expectedAfter)}px), so a stale cap would satisfy both and the case discriminates nothing`
    );
  }
  // Two-sided: BOTH published caps must equal their own pane's answer. A cap that
  // is stale after the change fails on `after`; a cap that was already wrong fails
  // on `before`.
  problems.push(...paneCapProblems(before, options));
  problems.push(...paneCapProblems(after, options));
  return problems;
}

/**
 * Scrolling a nested pane moves the probe and leaves the pane where it is, so the
 * required cap grows until it saturates at the pane's full height. A cap that was
 * computed once and cached satisfies "it still fits" and fails here.
 */
export function paneScrollProblems(
  before: PresentationGeometry,
  after: PresentationGeometry,
  options: PaneMotionOptions
): string[] {
  const problems: string[] = [];
  const at = `[${before.label} → ${after.label}]`;
  const slack = options.slackPx ?? 2;
  const minScrolled = options.minScrolledPx ?? 24;
  const portBefore = before.scrollport;
  const portAfter = after.scrollport;
  const probeBefore = before.probe;
  const probeAfter = after.probe;

  if (!portBefore || !portAfter || !probeBefore || !probeAfter) {
    problems.push(`${at} a bounded pane and a probe are required on both measurements`);
    return problems;
  }
  if (portBefore.scrollHeight - portBefore.clientHeight <= 1) {
    problems.push(
      `${at} the pane was not scrollable before scrolling (scrollHeight ${round(portBefore.scrollHeight)} vs clientHeight ${round(portBefore.clientHeight)}), so the scroll was a no-op`
    );
  }
  const scrolled = portAfter.scrollTop - portBefore.scrollTop;
  if (scrolled < minScrolled) {
    problems.push(
      `${at} the pane's scroll offset moved ${round(scrolled)}px (${round(portBefore.scrollTop)} → ${round(portAfter.scrollTop)}), under the ${minScrolled}px this case requires`
    );
  }
  if (Math.abs(portAfter.y - portBefore.y) > slack + 1) {
    problems.push(
      `${at} the pane itself moved (${round(portBefore.y)} → ${round(portAfter.y)}); this case is about its CONTENT scrolling`
    );
  }
  if (Math.abs(portAfter.clientHeight - portBefore.clientHeight) > slack) {
    problems.push(
      `${at} the pane's height changed during a scroll-only case (${round(portBefore.clientHeight)} → ${round(portAfter.clientHeight)})`
    );
  }
  const probeMoved = probeBefore.y - probeAfter.y;
  if (scrolled >= minScrolled && Math.abs(probeMoved - scrolled) > slack + 2) {
    problems.push(
      `${at} the probe moved ${round(probeMoved)}px while the pane scrolled ${round(scrolled)}px, so the probe is not inside the pane that scrolled`
    );
  }
  problems.push(...sharedPaneMotionProblems(before, after, options));
  return problems;
}

/**
 * The pane's own height changing while the OUTER frame and the pane's width hold
 * still — a host panel collapsing, a split pane dragged, an LMS chrome band
 * unfolding. There is no window resize and no scroll here, so a cap that only
 * re-reads the pane on those signals keeps describing a pane that no longer
 * exists.
 */
export function paneResizeProblems(
  before: PresentationGeometry,
  after: PresentationGeometry,
  options: PaneMotionOptions
): string[] {
  const problems: string[] = [];
  const at = `[${before.label} → ${after.label}]`;
  const slack = options.slackPx ?? 2;
  const minHeightDelta = options.minHeightDeltaPx ?? 40;
  const portBefore = before.scrollport;
  const portAfter = after.scrollport;

  if (!portBefore || !portAfter) {
    problems.push(`${at} a bounded pane is required on both measurements`);
    return problems;
  }
  if (Math.abs(portAfter.width - portBefore.width) > slack) {
    problems.push(
      `${at} the pane's width changed (${round(portBefore.width)} → ${round(portAfter.width)}), which is a signal the cap already watches; this case must change the HEIGHT only`
    );
  }
  if (
    Math.abs(portBefore.scrollTop - portAfter.scrollTop) > 1 ||
    !before.probe ||
    !after.probe ||
    Math.abs(before.probe.y - after.probe.y) > 1
  )
    problems.push(`${at} height-only resize moved the scroll offset or probe top`);
  if (portBefore.clientHeight - portAfter.clientHeight < minHeightDelta) {
    problems.push(
      `${at} the pane was not shortened by at least ${minHeightDelta}px (${round(portBefore.clientHeight)} → ${round(portAfter.clientHeight)})`
    );
  }
  if (portAfter.scrollHeight - portAfter.clientHeight <= 1) {
    problems.push(
      `${at} the shortened pane no longer overflows, so its height may now be content-driven and the case cannot require a re-read`
    );
  }
  problems.push(...sharedPaneMotionProblems(before, after, options));
  return problems;
}

/**
 * Has the layout SETTLED? A resize-feedback loop does not announce itself with
 * an exception; it announces itself with a media box that keeps changing, or
 * that converges on nothing. Samples are taken after the engine has had frames
 * to react, so a stable layout produces identical boxes.
 */
export function settlingProblems(samples: PresentationGeometry[], epsilon = 1): string[] {
  const problems: string[] = [];
  if (samples.length < 2) return ['settling needs at least two samples'];
  const label = samples[0].label;
  const heights = samples.map((sample) => sample.media?.height ?? 0);
  const first = heights[0];
  for (let i = 1; i < heights.length; i++) {
    if (Math.abs(heights[i] - first) > epsilon) {
      problems.push(
        `[${label}] media height did not settle: ${heights.map((h) => Math.round(h)).join(' → ')}`
      );
      break;
    }
  }
  if (heights.some((height) => height > 0 && height < 24)) {
    problems.push(
      `[${label}] media collapsed to ${Math.round(Math.min(...heights.filter((h) => h > 0)))}px`
    );
  }
  return problems;
}

/**
 * Did two projections actually DIFFER where they claim to? Presets whose effects
 * are not independently measurable are not presets, they are decoration.
 */
export function independenceProblems(
  a: PresentationGeometry,
  b: PresentationGeometry,
  expect: { mediaHeightDiffers?: boolean; readingDiffers?: boolean; readingHoldsSteady?: boolean }
): string[] {
  const problems: string[] = [];
  const at = `[${a.label} vs ${b.label}]`;
  const mediaA = a.media?.height ?? 0;
  const mediaB = b.media?.height ?? 0;
  if (expect.mediaHeightDiffers && Math.abs(mediaA - mediaB) < 2) {
    problems.push(`${at} media height did not change (${mediaA} ≈ ${mediaB})`);
  }
  const readA = a.readingWidthPx ?? 0;
  const readB = b.readingWidthPx ?? 0;
  const fontA = a.readingFontSizePx ?? 0;
  const fontB = b.readingFontSizePx ?? 0;
  if (expect.readingDiffers && Math.abs(readA - readB) < 2 && Math.abs(fontA - fontB) < 0.5) {
    problems.push(`${at} reading measure and text size both held still`);
  }
  if (expect.readingHoldsSteady && (Math.abs(readA - readB) > 2 || Math.abs(fontA - fontB) > 0.5)) {
    problems.push(
      `${at} a MEDIA change moved the prose: width ${readA}→${readB}, font ${fontA}→${fontB}`
    );
  }
  return problems;
}

/**
 * How a "zoom" case was actually produced. The browser proofs cannot drive real
 * UA zoom from Playwright, so the mechanism is carried in the evidence instead of
 * being quietly relabelled. `deviceScaleFactor` and CSS transforms are NOT zoom.
 */
export type ZoomMechanism =
  | 'narrow-viewport-proxy'
  | 'root-font-size-proxy'
  | 'native-browser-zoom';

export function describeZoomMechanism(mechanism: ZoomMechanism): string {
  switch (mechanism) {
    case 'native-browser-zoom':
      return 'Genuine user-agent zoom.';
    case 'root-font-size-proxy':
      return 'PROXY ONLY: the root font size was enlarged, which exercises rem-based text scaling. It does not reproduce user-agent page zoom, device pixel ratio, or OS text scaling.';
    case 'narrow-viewport-proxy':
    default:
      return 'PROXY ONLY: a narrower viewport was used to approximate the reflow a zoomed page produces. It does not reproduce user-agent page zoom or device pixel ratio.';
  }
}

// ── Readers (real engine required) ──────────────────────────────────────────

/**
 * Read one measurement. Everything inside the callback runs in the page, so it
 * is written without any module reference — Playwright serializes the function
 * body and nothing else travels with it.
 */
export async function readPresentationGeometry(
  scope: ProofScope,
  label: string,
  options: { paneSelector?: string; previewScroll?: boolean } = {}
): Promise<PresentationGeometry> {
  return scope.evaluate(
    (input: { probeLabel: string; paneSelector?: string; previewScroll?: boolean }) => {
      const { probeLabel, paneSelector } = input;
      const box = (element: Element | null) => {
        if (!element) return null;
        const rect = element.getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      };
      const track = document.querySelector('.cy-presentation-track');
      const media = document.querySelector(
        'video, [data-image-stage-raster], img[data-image-stage]'
      );
      const controls = document.querySelector('[data-video-player-controls]');

      const measurePane = (element: Element | null): PresentationGeometry['scrollport'] => {
        if (!(element instanceof HTMLElement)) return null;
        const rect = element.getBoundingClientRect();
        const borderTop = Number.parseFloat(window.getComputedStyle(element).borderTopWidth) || 0;
        return {
          x: rect.x,
          y: rect.y + borderTop,
          width: rect.width,
          height: rect.height,
          clientHeight: element.clientHeight,
          scrollHeight: element.scrollHeight,
          scrollTop: element.scrollTop,
        };
      };

      // An explicit pane selector names the host the case is ABOUT. Without one the
      // same walk the product performs is repeated here, independently, so the case
      // is not simply asking the implementation to confirm itself.
      let scrollport: PresentationGeometry['scrollport'] = paneSelector
        ? measurePane(document.querySelector(paneSelector))
        : null;
      if (!paneSelector) {
        const clipping = new Set(['auto', 'scroll', 'hidden', 'clip', 'overlay']);
        let node = (media ?? track)?.parentElement ?? null;
        while (node && node !== document.body && node !== document.documentElement) {
          const style = window.getComputedStyle(node);
          if (clipping.has(style.overflowY) && node.scrollHeight - node.clientHeight > 1) {
            scrollport = measurePane(node);
            break;
          }
          node = node.parentElement;
        }
      }

      let mediaMaxHeightPx: number | null = null;
      const projection: Record<string, string> = {};
      if (track instanceof HTMLElement) {
        const raw = window
          .getComputedStyle(track)
          .getPropertyValue('--cy-presentation-media-max-h');
        const parsed = Number.parseFloat(raw);
        mediaMaxHeightPx = Number.isFinite(parsed) ? parsed : null;
        for (const [key, value] of Object.entries(track.dataset)) {
          if (key.startsWith('presentation') && typeof value === 'string') projection[key] = value;
        }
      }

      const prose = document.querySelector('.markdown-content, [data-presentation-reading]');
      let readingWidthPx: number | null = null;
      let readingFontSizePx: number | null = null;
      if (prose) {
        readingWidthPx = prose.getBoundingClientRect().width;
        readingFontSizePx = Number.parseFloat(window.getComputedStyle(prose).fontSize) || null;
      }

      const targets: PresentationGeometry['targets'] = [];
      const selectors = [
        '[data-video-playback-toggle]',
        '[data-video-start-button]',
        '[data-video-stage-toggle]',
      ];
      for (const selector of selectors) {
        for (const element of Array.from(document.querySelectorAll(selector))) {
          const rect = element.getBoundingClientRect();
          if (rect.width === 0 && rect.height === 0) continue;
          targets.push({
            kind:
              selector === '[data-video-start-button]'
                ? 'cold-start'
                : selector === '[data-video-playback-toggle]'
                  ? 'playback'
                  : 'stage-toggle',
            name:
              element.getAttribute('aria-label') ??
              element.textContent?.trim().slice(0, 40) ??
              selector,
            box: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
          });
        }
      }

      // The non-media chrome, measured here rather than asked of the app: a stage
      // POSITION (what sits above it), the control bar's own box, and the track's
      // own bottom padding. The stage's HEIGHT is deliberately not read.
      const probeElement = document.querySelector('.cy-presentation-probe');
      const stage = document.querySelector('[data-presentation-media-stage]');
      const lengthOf = (element: Element | null, property: string): number => {
        if (!(element instanceof HTMLElement)) return 0;
        const parsed = Number.parseFloat(
          window.getComputedStyle(element).getPropertyValue(property)
        );
        return Number.isFinite(parsed) ? parsed : 0;
      };
      let stageOffsetPx: number | null = null;
      if (probeElement && stage) {
        const probeTop = probeElement.getBoundingClientRect().top;
        const stageTop = stage.getBoundingClientRect().top;
        stageOffsetPx =
          Number.isFinite(probeTop) && Number.isFinite(stageTop) ? stageTop - probeTop : null;
      }
      const controlsHeightPx = controls ? controls.getBoundingClientRect().height : 0;
      const controlsGapPx = controls ? lengthOf(controls.parentElement, 'row-gap') : 0;
      const trackPaddingBottomPx = lengthOf(track, 'padding-bottom');

      const videoElement = media instanceof HTMLVideoElement ? media : null;
      const imageElement = media instanceof HTMLImageElement ? media : null;
      const mediaStyle = media ? window.getComputedStyle(media) : null;
      // Object-fit paints in the CONTENT box. Overflow clips at an ancestor's
      // PADDING box; neither is the element's border box used by the old ratio check.
      const insetBox = (element: Element, content: boolean): ProofBox => {
        const rect = element.getBoundingClientRect();
        const style = window.getComputedStyle(element);
        const length = (property: string) =>
          Number.parseFloat(style.getPropertyValue(property)) || 0;
        const left = length('border-left-width') + (content ? length('padding-left') : 0);
        const right = length('border-right-width') + (content ? length('padding-right') : 0);
        const top = length('border-top-width') + (content ? length('padding-top') : 0);
        const bottom = length('border-bottom-width') + (content ? length('padding-bottom') : 0);
        return {
          x: rect.x + left,
          y: rect.y + top,
          width: rect.width - left - right,
          height: rect.height - top - bottom,
        };
      };
      const mediaClips: PresentationGeometry['mediaClips'] = [];
      let mediaContentBox = media ? insetBox(media, true) : null;
      // PreviewPane applies scale(1) at its default zoom. Identity transforms leave
      // CSS insets in viewport pixels; every other transform still fails closed,
      // rather than subtracting unscaled padding from a transformed rectangle.
      const transformed = (element: Element) => {
        const transform = window.getComputedStyle(element).transform.trim();
        if (!transform || transform === 'none') return false;
        const match = /^(scale|scale3d|scaleX|scaleY|scaleZ|matrix|matrix3d)\(([^()]*)\)$/.exec(
          transform
        );
        if (!match) return true;
        const tokens = match[2].split(',').map((token) => token.trim());
        const number = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/;
        if (tokens.some((token) => !number.test(token))) return true;
        const values = tokens.map(Number);
        if (!values.every(Number.isFinite)) return true;
        const kind = match[1];
        if (kind.startsWith('scale')) {
          const validLength =
            kind === 'scale'
              ? values.length === 1 || values.length === 2
              : values.length === (kind === 'scale3d' ? 3 : 1);
          return !validLength || values.some((value) => value !== 1);
        }
        const identity =
          kind === 'matrix' ? [1, 0, 0, 1, 0, 0] : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
        return (
          values.length !== identity.length || values.some((value, i) => value !== identity[i])
        );
      };
      if (media && transformed(media)) mediaContentBox = null;
      let ancestor = media?.parentElement ?? null;
      while (ancestor && ancestor !== document.body && ancestor !== document.documentElement) {
        const style = window.getComputedStyle(ancestor);
        const clipX = style.overflowX === 'hidden' || style.overflowX === 'clip';
        const clipY = style.overflowY === 'hidden' || style.overflowY === 'clip';
        if (clipX || clipY) mediaClips.push({ box: insetBox(ancestor, false), clipX, clipY });
        if (transformed(ancestor)) mediaContentBox = null;
        ancestor = ancestor.parentElement;
      }

      let previewScroll: PreviewScrollEvidence | undefined;
      if (input.previewScroll) {
        const owner = paneSelector ? document.querySelector(paneSelector) : null;
        if (owner instanceof HTMLElement && videoElement) {
          const ownerStyle = window.getComputedStyle(owner);
          const ownerBox = insetBox(owner, false);
          const localClips: PresentationGeometry['mediaClips'] = [];
          const outerClips: PresentationGeometry['mediaClips'] = [];
          let crossedOwner = false;
          let identity = true;
          const unsupported = (element: Element) => {
            const style = window.getComputedStyle(element);
            return (
              transformed(element) ||
              [
                'clip-path',
                'mask-image',
                'perspective',
                'filter',
                'rotate',
                'translate',
                'scale',
              ].some((property) => {
                const value = style.getPropertyValue(property).trim();
                return value !== '' && value !== 'none';
              }) ||
              !['', '1', 'normal'].includes(style.getPropertyValue('zoom').trim())
            );
          };
          const clipping = new Set(['hidden', 'clip', 'auto', 'scroll', 'overlay']);
          let current: Element | null = videoElement;
          while (current) {
            const style = window.getComputedStyle(current);
            if (
              unsupported(current) ||
              style.visibility === 'hidden' ||
              style.visibility === 'collapse' ||
              style.display === 'none' ||
              Number.parseFloat(style.opacity) === 0 ||
              current.hasAttribute('inert')
            )
              identity = false;
            if (current === owner) crossedOwner = true;
            else if (current !== videoElement) {
              const clipX = clipping.has(style.overflowX);
              const clipY = clipping.has(style.overflowY);
              if (clipX || clipY)
                (crossedOwner ? outerClips : localClips).push({
                  box: insetBox(current, false),
                  clipX,
                  clipY,
                });
            }
            current = current.parentElement;
          }
          const hit = (element: Element, destination: ProofBox) => {
            const { x, y, width, height } = destination;
            return [0.25, 0.5, 0.75]
              .flatMap((horizontal) =>
                [0.25, 0.5, 0.75].map((vertical) => [x + width * horizontal, y + height * vertical])
              )
              .every(([px, py]) => {
                const found = document.elementFromPoint(px, py);
                return found !== null && (found === element || element.contains(found));
              });
          };
          const mediaBox = insetBox(videoElement, true);
          // The engine's controls live in UA shadow DOM. Their bottom strip is a
          // destination proxy; trusted focus/Space plus observed playback below is
          // the behavioral evidence, not this estimate alone.
          const stripHeight = Math.min(44, mediaBox.height);
          const nativeBox = {
            ...mediaBox,
            y: mediaBox.y + mediaBox.height - stripHeight,
            height: stripHeight,
          };
          const pseudoVisible = [
            '::-webkit-media-controls',
            '::-webkit-media-controls-panel',
          ].every((pseudo) => {
            const style = window.getComputedStyle(videoElement, pseudo);
            return (
              style.display !== 'none' &&
              style.visibility !== 'hidden' &&
              Number.parseFloat(style.opacity) !== 0
            );
          });
          const nativeStyle = window.getComputedStyle(videoElement);
          const authoringDestinations = Array.from(
            owner.querySelectorAll('[data-stage-tool="browse"], [data-video-stage-toggle]')
          ).map((element) => {
            const destination = box(element)!;
            let safe = element instanceof HTMLButtonElement && !element.disabled;
            let node: Element | null = element;
            let foundOwner = false;
            while (node) {
              const style = window.getComputedStyle(node);
              if (
                unsupported(node) ||
                node.hasAttribute('inert') ||
                style.display === 'none' ||
                style.visibility === 'hidden' ||
                Number.parseFloat(style.opacity) === 0 ||
                style.pointerEvents === 'none'
              )
                safe = false;
              if (node === owner) {
                foundOwner = true;
                break;
              }
              const clip = insetBox(node, false);
              if (
                node !== element &&
                ((clipping.has(style.overflowX) &&
                  (destination.x < clip.x - 1 ||
                    destination.x + destination.width > clip.x + clip.width + 1)) ||
                  (clipping.has(style.overflowY) &&
                    (destination.y < clip.y - 1 ||
                      destination.y + destination.height > clip.y + clip.height + 1)))
              )
                safe = false;
              node = node.parentElement;
            }
            return {
              name:
                element.getAttribute('aria-label') ??
                element.textContent?.trim() ??
                'authoring control',
              box: destination,
              hit: hit(element, destination),
              safe: safe && foundOwner,
            };
          });
          const mediaOccluders = Array.from(
            owner.querySelectorAll(
              '[data-video-authoring-toolbar], [data-preview-docked-affordances]'
            )
          )
            .filter((element) =>
              ['sticky', 'fixed'].includes(window.getComputedStyle(element).position)
            )
            .map((element) => box(element)!)
            .filter((rect) => rect.width > 0 && rect.height > 0);
          let left = Math.max(0, ownerBox.x);
          let top = Math.max(0, ownerBox.y);
          let right = Math.min(window.innerWidth, ownerBox.x + owner.clientWidth);
          let bottom = Math.min(window.innerHeight, ownerBox.y + owner.clientHeight);
          for (const clip of outerClips) {
            if (clip.clipX) {
              left = Math.max(left, clip.box.x);
              right = Math.min(right, clip.box.x + clip.box.width);
            }
            if (clip.clipY) {
              top = Math.max(top, clip.box.y);
              bottom = Math.min(bottom, clip.box.y + clip.box.height);
            }
          }
          for (const occluder of mediaOccluders) {
            if (
              occluder.x >= right ||
              occluder.x + occluder.width <= left ||
              occluder.y >= bottom ||
              occluder.y + occluder.height <= top
            )
              continue;
            if (occluder.y <= top) top = Math.max(top, occluder.y + occluder.height);
            else bottom = Math.min(bottom, occluder.y);
          }
          const visibleMedia = {
            x: Math.max(left, mediaBox.x),
            y: Math.max(top, mediaBox.y),
            width: Math.min(right, mediaBox.x + mediaBox.width) - Math.max(left, mediaBox.x),
            height: Math.min(bottom, mediaBox.y + mediaBox.height) - Math.max(top, mediaBox.y),
          };
          previewScroll = {
            owner: {
              ...ownerBox,
              clientWidth: owner.clientWidth,
              clientHeight: owner.clientHeight,
              scrollWidth: owner.scrollWidth,
              scrollHeight: owner.scrollHeight,
              scrollTop: owner.scrollTop,
              scrollLeft: owner.scrollLeft,
              overflowX: ownerStyle.overflowX,
              overflowY: ownerStyle.overflowY,
            },
            ancestryKnown: crossedOwner && videoElement.isConnected && owner.isConnected,
            identity,
            authoringStage: videoElement.closest('[data-video-authoring-stage]') !== null,
            zoomPercent:
              document.querySelector('[data-preview-zoom-percent]')?.textContent?.trim() ?? null,
            localClips,
            outerClips,
            mediaOccluders,
            visibleMediaHit:
              visibleMedia.width > 0 && visibleMedia.height > 0 && hit(videoElement, visibleMedia),
            nativeControls:
              videoElement.controls && pseudoVisible && nativeStyle.pointerEvents !== 'none',
            nativeDestination: { box: nativeBox, hit: hit(videoElement, nativeBox) },
            authoringDestinations,
          };
        }
      }

      return {
        label: probeLabel,
        ...(previewScroll ? { previewScroll } : {}),
        viewport: { width: window.innerWidth, height: window.innerHeight },
        documentScrollWidth: document.documentElement.scrollWidth,
        documentClientWidth: document.documentElement.clientWidth,
        track: box(track),
        media: box(media),
        mediaContentBox,
        objectFit: mediaStyle?.objectFit ?? null,
        objectPosition: mediaStyle?.objectPosition ?? null,
        mediaClips,
        intrinsic: videoElement
          ? { width: videoElement.videoWidth, height: videoElement.videoHeight }
          : imageElement
            ? { width: imageElement.naturalWidth, height: imageElement.naturalHeight }
            : null,
        controls: box(controls),
        targets,
        scrollport,
        probe: box(document.querySelector('.cy-presentation-probe')),
        mediaMaxHeightPx,
        readingWidthPx,
        readingFontSizePx,
        projection,
        // The same query `coarse:` compiles to, asked of the engine itself.
        pointer:
          typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches
            ? 'coarse'
            : 'fine',
        chrome: {
          stageOffsetPx,
          controlsHeightPx,
          controlsGapPx,
          trackPaddingBottomPx,
        },
      } as PresentationGeometry;
    },
    { probeLabel: label, paneSelector: options.paneSelector, previewScroll: options.previewScroll }
  );
}

/**
 * Observe ONE trusted input request; never assign scrollTop or infer movement
 * from a wheel event. Both the target and stable geometry must actually arrive.
 */
export async function scrollPreviewUntilSettled(
  scope: ProofScope,
  label: string,
  target: number,
  request: (before: PresentationGeometry) => Promise<void>,
  timeoutMs = 2000
): Promise<PreviewScrollStep> {
  const options = { paneSelector: '[data-preview-scrollport]', previewScroll: true };
  const before = await readPresentationGeometry(scope, label, options);
  const port = before.previewScroll?.owner;
  if (
    !port ||
    !Number.isFinite(target) ||
    target < 0 ||
    target > port.scrollHeight - port.clientHeight ||
    !Number.isFinite(timeoutMs) ||
    timeoutMs <= 0
  )
    throw new Error('Preview scroll requires measured owner, valid target and positive timeout');
  const deadline = Date.now() + Math.min(2000, timeoutMs);
  await request(before);
  const samples: PresentationGeometry[] = [];
  let settled = false;
  let observations = 0;
  while (Date.now() < deadline && observations < 120) {
    const framed = await scope.evaluate(
      (remaining: number) =>
        new Promise<boolean>((resolve) => {
          const timer = setTimeout(() => resolve(false), remaining);
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              clearTimeout(timer);
              resolve(true);
            })
          );
        }),
      Math.max(1, deadline - Date.now())
    );
    if (!framed || Date.now() >= deadline) break;
    samples.push(await readPresentationGeometry(scope, label, options));
    observations++;
    if (samples.length > 4) samples.shift();
    if (
      samples.length === 4 &&
      samples.every(
        (sample) =>
          sample.previewScroll && Math.abs(sample.previewScroll.owner.scrollTop - target) <= 1
      ) &&
      scrollGeometryStable(samples)
    ) {
      settled = true;
      break;
    }
  }
  const problems = settled
    ? []
    : [
        `[${label}] preview scroll/geometry did not converge at target ${target} within ${Math.min(2000, timeoutMs)}ms / 120 observations`,
      ];
  return { before, target, samples, problems };
}

/** Take several measurements a frame apart, so an oscillation cannot hide. */
export async function sampleUntilSettled(
  scope: ProofScope,
  label: string,
  samples = 4,
  options: { paneSelector?: string } = {}
): Promise<PresentationGeometry[]> {
  const out: PresentationGeometry[] = [];
  for (let i = 0; i < samples; i++) {
    await scope.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        ),
      null
    );
    out.push(await readPresentationGeometry(scope, label, options));
  }
  return out;
}

export interface WindowScrollState {
  root: string | null;
  offset: number;
  windowOffset: number;
  maxOffset: number;
}

async function readWindowScrollState(scope: ProofScope): Promise<WindowScrollState> {
  return scope.evaluate(() => {
    const root = document.scrollingElement;
    return {
      root: root?.tagName ?? null,
      offset: root?.scrollTop ?? Number.NaN,
      windowOffset: window.scrollY,
      maxOffset: root ? Math.max(0, root.scrollHeight - root.clientHeight) : Number.NaN,
    };
  }, null);
}

function scrollGeometryStable(samples: PresentationGeometry[]): boolean {
  if (samples.length !== 4 || settlingProblems(samples).length > 0) return false;
  const values = (sample: PresentationGeometry) => [
    sample.viewport.width,
    sample.viewport.height,
    sample.mediaMaxHeightPx,
    ...[sample.media, sample.probe, sample.controls].flatMap((box) =>
      box ? [box.x, box.y, box.width, box.height] : [null, null, null, null]
    ),
  ];
  const first = values(samples[0]);
  return samples.every((sample) =>
    values(sample).every((value, i) =>
      value === null || first[i] === null
        ? value === first[i]
        : Number.isFinite(value) && Number.isFinite(first[i]) && Math.abs(value - first[i]!) <= 1
    )
  );
}

/**
 * Request ONE window scroll and wait for its actual target plus geometry convergence.
 * `scrollBy` inherits the page's smooth-scroll CSS: its synchronous return is not
 * displacement evidence, and its animated intermediate caps are not final layout.
 * No assertion is retried and no animation is disabled. Permanent nonmovement or
 * size oscillation exhausts the bounded observation and remains a failed proof.
 */
export async function scrollWindowUntilSettled(
  scope: ProofScope,
  label: string,
  deltaPx: number,
  timeoutMs = 2000
): Promise<{
  before: WindowScrollState;
  after: WindowScrollState;
  target: number;
  samples: PresentationGeometry[];
  problems: string[];
}> {
  if (!Number.isFinite(deltaPx) || deltaPx <= 0 || !Number.isFinite(timeoutMs) || timeoutMs <= 0)
    throw new Error('Window scroll requires a positive finite delta and timeout');
  const before = await readWindowScrollState(scope);
  const target = Math.min(before.maxOffset, before.offset + deltaPx);
  const deadline = Date.now() + Math.min(timeoutMs, 2000);
  await scope.evaluate((delta: number) => window.scrollBy(0, delta), deltaPx);
  const samples: PresentationGeometry[] = [];
  const states: WindowScrollState[] = [];
  let after = before;
  let settled = false;
  let observations = 0;
  const atTarget = (state: WindowScrollState) =>
    state.root !== null &&
    state.root === before.root &&
    Number.isFinite(state.offset) &&
    Number.isFinite(state.windowOffset) &&
    Math.abs(state.offset - target) <= 1 &&
    Math.abs(state.windowOffset - state.offset) <= 1;
  // Time AND observation caps: a broken frame scheduler cannot create an unbounded
  // loop. The timer also bounds a page that stops delivering animation frames.
  while (Date.now() < deadline && observations < 120) {
    const framed = await scope.evaluate(
      (remaining: number) =>
        new Promise<boolean>((resolve) => {
          const timer = setTimeout(() => resolve(false), remaining);
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              clearTimeout(timer);
              resolve(true);
            })
          );
        }),
      Math.max(1, deadline - Date.now())
    );
    if (!framed || Date.now() >= deadline) break;
    samples.push(await readPresentationGeometry(scope, label));
    after = await readWindowScrollState(scope);
    states.push(after);
    observations++;
    if (samples.length > 4) samples.shift();
    if (states.length > 4) states.shift();
    if (states.length === 4 && states.every(atTarget) && scrollGeometryStable(samples)) {
      settled = true;
      break;
    }
  }
  after = await readWindowScrollState(scope);
  const problems: string[] = [];
  if (!settled)
    problems.push(
      `[${label}] window scroll/geometry did not converge within ${Math.min(timeoutMs, 2000)}ms / 120 observations; ` +
        `observations=${observations}, before=${JSON.stringify(before)}, target=${target}, after=${JSON.stringify(after)}, ` +
        `tail=${JSON.stringify(samples.map((sample, i) => ({ scroll: states[i], media: sample.media, probe: sample.probe, cap: sample.mediaMaxHeightPx })))}`
    );
  if (!atTarget(after))
    problems.push(
      `[${label}] document scroll target ${target}px was not reached by the window: ${JSON.stringify(after)}`
    );
  const available = before.maxOffset - before.offset;
  if (available > 24 && after.offset - before.offset < 24)
    problems.push(
      `[${label}] the page had ${Math.round(available)}px of scroll available and did not move`
    );
  return { before, after, target, samples, problems };
}

export interface PlayedEvidence {
  /** Total seconds the user agent itself records as PLAYED. Never stubbed here. */
  totalPlayedSeconds: number;
  ranges: [number, number][];
  duration: number;
  currentTime: number;
  ended: boolean;
  /** True when the element is a real `HTMLVideoElement` with a native played set. */
  nativePlayed: boolean;
}

/**
 * Read the element's OWN played set. This is the gate's only evidence source, so
 * the proof reads it directly rather than trusting anything the app reports.
 */
export async function readPlayedEvidence(scope: ProofScope): Promise<PlayedEvidence | null> {
  return scope.evaluate(() => {
    const video = document.querySelector('video');
    if (!video) return null;
    const played = video.played;
    const ranges: [number, number][] = [];
    for (let i = 0; i < played.length; i++) ranges.push([played.start(i), played.end(i)]);
    return {
      totalPlayedSeconds: ranges.reduce((sum, [start, end]) => sum + (end - start), 0),
      ranges,
      duration: video.duration,
      currentTime: video.currentTime,
      ended: video.ended,
      nativePlayed:
        typeof HTMLVideoElement !== 'undefined' &&
        video instanceof HTMLVideoElement &&
        typeof played.start === 'function' &&
        Object.getPrototypeOf(played) !== Object.prototype,
    };
  }, null);
}

/**
 * Play REAL media until the user agent's own played set covers `seconds`, or the
 * deadline passes. Returns the final evidence; the caller decides whether that is
 * enough. Nothing is stubbed: the element plays and the engine records it.
 */
export async function playUntilCovered(
  scope: ProofScope,
  seconds: number,
  timeoutMs = 20_000
): Promise<PlayedEvidence | null> {
  await scope.evaluate(async () => {
    const video = document.querySelector('video');
    if (!video) return;
    video.muted = true;
    try {
      await video.play();
    } catch {
      /* The caller reads the played evidence and reports the shortfall. */
    }
  }, null);
  const deadline = Date.now() + timeoutMs;
  let evidence = await readPlayedEvidence(scope);
  while (Date.now() < deadline && (evidence?.totalPlayedSeconds ?? 0) < seconds) {
    await scope.evaluate(() => new Promise<void>((resolve) => setTimeout(resolve, 250)), null);
    evidence = await readPlayedEvidence(scope);
  }
  return evidence;
}

export interface TrailingGapExpectation {
  /**
   * The largest trailing gap the product's own endpoint allowance can forgive, in
   * seconds. Pass the product's answer for THIS clip, not the headline constant:
   * the allowance is capped at a tenth of the window, so a short clip forgives less.
   */
  toleranceSeconds: number;
  /** The gap must exceed this, so an "everything played" state cannot pass. */
  minGapSeconds?: number;
  /** The single played range must start no later than this. */
  maxStartSeconds?: number;
}

/**
 * Is the element in the ONE state that makes a seek-to-the-end case meaningful:
 * the interior genuinely played, and a strictly positive trailing gap left that is
 * small enough for the endpoint allowance to be the only thing still withholding
 * credit?
 *
 * Read from the user agent's own `played` set, never from anything the app reports.
 * This exists because the state is reached by real playback against a wall clock:
 * an overshoot that plays the last fraction of a second turns the gate's refusal
 * into an ordinary natural-end success and the case goes green having proved
 * nothing. Asserting the precondition is what stops that.
 */
export function trailingGapProblems(
  evidence: PlayedEvidence | null,
  label: string,
  expect: TrailingGapExpectation
): string[] {
  const problems: string[] = [];
  const at = `[${label}]`;
  const minGap = expect.minGapSeconds ?? 0.02;
  const maxStart = expect.maxStartSeconds ?? 0.05;

  if (!evidence) {
    problems.push(`${at} no media element was found to read a played set from`);
    return problems;
  }
  if (!evidence.nativePlayed) {
    problems.push(
      `${at} the element exposed no native played set, so there is no user-agent evidence here`
    );
    return problems;
  }
  if (!Number.isFinite(evidence.duration) || evidence.duration <= 0) {
    problems.push(`${at} the element reported duration ${evidence.duration}`);
    return problems;
  }
  if (evidence.ended) {
    problems.push(
      `${at} the element reports \`ended\`, so it reached its natural end and there is no withheld endpoint left to test`
    );
  }
  if (evidence.ranges.length !== 1) {
    problems.push(
      `${at} played is ${JSON.stringify(evidence.ranges)}; this case needs exactly one contiguous range, because an interior gap would shut the gate for an unrelated reason`
    );
    return problems;
  }
  const [start, end] = evidence.ranges[0];
  if (start > maxStart) {
    problems.push(`${at} the played range starts at ${start}s, not at the beginning of the window`);
  }
  const span = end - start;
  if (Math.abs(evidence.totalPlayedSeconds - span) > 0.05) {
    problems.push(
      `${at} total played ${evidence.totalPlayedSeconds}s disagrees with the single range ${span}s`
    );
  }
  const gap = evidence.duration - end;
  if (gap <= minGap) {
    problems.push(
      `${at} the trailing gap is ${gap}s, so the whole window is effectively played and the endpoint allowance is no longer what withholds credit`
    );
  }
  if (gap > expect.toleranceSeconds) {
    problems.push(
      `${at} the trailing gap is ${gap}s, beyond the ${expect.toleranceSeconds}s endpoint allowance, so the gate would refuse for coverage reasons whatever the endpoint provenance says`
    );
  }
  return problems;
}

/**
 * Play REAL media from the start and stop with a trailing gap of about
 * `gapSeconds` left.
 *
 * The stop is driven by the element's own clock, polled per animation frame
 * in-page, and the rate drops near the stop point so that one slow frame costs a
 * fraction of the gap instead of all of it. Nothing sleeps for a fixed interval
 * and nothing is faked; the caller still has to assert the resulting played set,
 * because a loaded machine can overshoot any schedule.
 */
export async function playUntilTrailingGap(
  scope: ProofScope,
  gapSeconds: number,
  options: {
    coarseRate?: number;
    fineRate?: number;
    fineWindowSeconds?: number;
    timeoutMs?: number;
  } = {}
): Promise<PlayedEvidence | null> {
  await scope.evaluate(
    async (input: {
      gap: number;
      coarseRate: number;
      fineRate: number;
      fineWindow: number;
      timeoutMs: number;
    }) => {
      const video = document.querySelector('video');
      if (!video) return;
      video.muted = true;
      if (video.currentTime > 0.01) video.currentTime = 0;
      const deadline = Date.now() + input.timeoutMs;
      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          video.pause();
          resolve();
        };
        const tick = () => {
          if (settled) return;
          if (Date.now() > deadline) {
            finish();
            return;
          }
          const duration = video.duration;
          if (!Number.isFinite(duration) || duration <= 0) {
            requestAnimationFrame(tick);
            return;
          }
          const stopAt = duration - input.gap;
          video.playbackRate =
            stopAt - video.currentTime <= input.fineWindow ? input.fineRate : input.coarseRate;
          if (video.ended || video.currentTime >= stopAt) {
            finish();
            return;
          }
          requestAnimationFrame(tick);
        };
        video.play().catch(() => {
          /* The caller reads the played evidence and reports the shortfall. */
        });
        requestAnimationFrame(tick);
      });
    },
    {
      gap: gapSeconds,
      coarseRate: options.coarseRate ?? 2,
      fineRate: options.fineRate ?? 0.5,
      fineWindow: options.fineWindowSeconds ?? 1,
      timeoutMs: options.timeoutMs ?? 25_000,
    }
  );
  return readPlayedEvidence(scope);
}

/**
 * Resume playback and jump to the very END of the file: the sequence a learner
 * produces by dragging the scrubber to the right edge of a playing video.
 *
 * The target is EXACTLY `duration`, deliberately. The engine then emits
 * `seeking → seeked → ended` with no new ground played, which is byte-for-byte
 * the event order of a genuine finish — the only thing separating the two is
 * whether the element's own played set grew in between. Landing just SHORT of
 * `duration` instead would let the element play the remaining frames, and that
 * growth is legitimate progression: the gate would release for a real reason and
 * the case would prove nothing about endpoint provenance.
 */
export async function seekToEndWhilePlaying(
  scope: ProofScope,
  options: { rate?: number; playTimeoutMs?: number; endTimeoutMs?: number } = {}
): Promise<PlayedEvidence | null> {
  await scope.evaluate(
    async (input: { rate: number; playTimeoutMs: number; endTimeoutMs: number }) => {
      const video = document.querySelector('video');
      if (!video) return;
      video.muted = true;
      // A slow rate keeps the media time spent between resuming and the seek far
      // below the trailing gap the caller just established.
      video.playbackRate = input.rate;
      await new Promise<void>((resolve) => {
        if (!video.paused) {
          resolve();
          return;
        }
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          video.removeEventListener('playing', done);
          resolve();
        };
        video.addEventListener('playing', done);
        video.play().catch(() => done());
        setTimeout(done, input.playTimeoutMs);
      });
      await new Promise<void>((resolve) => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          video.removeEventListener('ended', done);
          resolve();
        };
        video.addEventListener('ended', done);
        video.currentTime = Number.isFinite(video.duration) ? video.duration : video.currentTime;
        setTimeout(done, input.endTimeoutMs);
      });
    },
    {
      rate: options.rate ?? 0.25,
      playTimeoutMs: options.playTimeoutMs ?? 5_000,
      endTimeoutMs: options.endTimeoutMs ?? 5_000,
    }
  );
  return readPlayedEvidence(scope);
}

// ── Synthetic bounded host (browser cases only) ─────────────────────────────
//
// The standalone Player page has no bounded clip ancestor: it is the activity's
// whole frame, bounded by the viewport alone. Production DOES mount the same
// Player inside bounded panes (the mobile shell's play pane, the facilitated
// participant view), and those are where "fits the viewport" and "fits the space
// it actually has" come apart. Rather than drive one of those shells through its
// own session wiring, a case can wrap the real Player — the real component, the
// real probe, the real `observeAvailableSpace` call site — in a bounded host of
// the test's own making. Nothing in the product knows this element exists; it is
// a host, not a hook, and the product's behaviour inside it is what is measured.

export const BOUNDED_PANE_HOST_ATTRIBUTE = 'data-lms-proof-pane';

/**
 * Wrap the mounted Player in a fixed-height scrolling host. Idempotent: calling it
 * again only re-sizes the existing host.
 *
 * The host is INSERTED rather than imposed on an existing element so that the
 * Player's own `min-h-screen` root stays intact inside it. That makes
 * qualification deterministic — a full-viewport-tall root inside a 380px host
 * always overflows, so the pane is always demonstrably not content-sized — instead
 * of depending on how tall the Scene's content happens to render.
 */
export async function installBoundedPaneHost(
  scope: ProofScope,
  heightPx: number
): Promise<boolean> {
  return scope.evaluate(
    (input: { height: number; attribute: string }) => {
      const existing = document.querySelector(`[${input.attribute}]`);
      if (existing instanceof HTMLElement) {
        existing.style.setProperty('height', `${input.height}px`, 'important');
        existing.style.setProperty('max-height', `${input.height}px`, 'important');
        return true;
      }
      const probe = document.querySelector('.cy-presentation-probe');
      if (!probe) return false;
      let root: HTMLElement | null = probe.parentElement;
      while (root && root.parentElement && root.parentElement !== document.body)
        root = root.parentElement;
      if (!root || root.parentElement !== document.body) return false;
      const host = document.createElement('div');
      host.setAttribute(input.attribute, '');
      host.style.setProperty('height', `${input.height}px`, 'important');
      host.style.setProperty('max-height', `${input.height}px`, 'important');
      host.style.setProperty('overflow-y', 'auto', 'important');
      host.style.setProperty('overflow-x', 'hidden', 'important');
      host.style.setProperty('position', 'relative', 'important');
      document.body.insertBefore(host, root);
      host.appendChild(root);
      // ONE supported invalidation after synthetic post-mount installation. This
      // proves discovery after resize, NOT autonomous DOM reparent detection.
      // The existing-host branch above must remain host-ResizeObserver-only.
      window.dispatchEvent(new Event('resize'));
      return true;
    },
    { height: heightPx, attribute: BOUNDED_PANE_HOST_ATTRIBUTE }
  );
}

/** Scroll the synthetic host's CONTENT and report the offset it actually reached. */
export async function scrollBoundedPaneHost(scope: ProofScope, top: number): Promise<number> {
  return scope.evaluate(
    (input: { top: number; attribute: string }) => {
      const host = document.querySelector(`[${input.attribute}]`);
      if (!(host instanceof HTMLElement)) return -1;
      host.scrollTop = input.top;
      return host.scrollTop;
    },
    { top, attribute: BOUNDED_PANE_HOST_ATTRIBUTE }
  );
}

export interface ProofStorageSnapshot {
  local: [string, string][];
  session: [string, string][];
}

/** Synthetic contexts only; restore every key, including clone play logs/tickets. */
export async function captureProofStorage(scope: ProofScope): Promise<ProofStorageSnapshot> {
  return scope.evaluate(() => {
    const entries = (storage: Storage): [string, string][] =>
      Array.from({ length: storage.length }, (_, i) => {
        const key = storage.key(i)!;
        return [key, storage.getItem(key)!] as [string, string];
      }).sort(([a], [b]) => a.localeCompare(b));
    return { local: entries(localStorage), session: entries(sessionStorage) };
  }, null);
}

export async function restoreProofStorage(
  scope: ProofScope,
  snapshot: ProofStorageSnapshot
): Promise<void> {
  await scope.evaluate((state: ProofStorageSnapshot) => {
    for (const [storage, entries] of [
      [localStorage, state.local],
      [sessionStorage, state.session],
    ] as const) {
      storage.clear();
      for (const [key, value] of entries) storage.setItem(key, value);
    }
  }, snapshot);
  if (JSON.stringify(await captureProofStorage(scope)) !== JSON.stringify(snapshot))
    throw new Error('Proof fixture storage restoration leaked state');
}

/** Clone only: preserve the real source, title, chrome and controls; stage leads prose. */
export function compactPaneScenario(
  original: Scenario,
  sceneId: string,
  fixtureId: string
): Scenario {
  if (!fixtureId || fixtureId === original.id)
    throw new Error('Pane fixture must have an isolated id');
  const clone = structuredClone(original);
  const scene = clone.nodes.find((node) => node.id === sceneId);
  if (!scene || scene.data.sceneMode !== 'video' || !scene.data.video?.src || !scene.data.title)
    throw new Error('Pane fixture requires a titled Video Scene with its real source');
  clone.id = fixtureId;
  // No inline marker: the real Video Scene renders its stage before optional prose.
  scene.data.content = 'Proof-only compact Video Scene. Playback precedes this optional prose.';
  scene.data.presentation = { ...scene.data.presentation, media: { v: 1, height: 'fill' } };
  return clone;
}

/** Wait on state, not elapsed time: exact cap, actual scroll/reset and stable boxes. */
export async function waitForBoundedPaneReady(
  scope: ProofScope,
  label: string,
  heightPx: number,
  scrollTop = 0
): Promise<{ last: PresentationGeometry; samples: PresentationGeometry[]; problems: string[] }> {
  const deadline = Date.now() + 2000;
  const samples: PresentationGeometry[] = [];
  let last = await readPresentationGeometry(scope, label);
  let problems: string[] = [];
  for (let observations = 0; observations < 120 && Date.now() < deadline; observations++) {
    const framed = await scope.evaluate(
      (remaining: number) =>
        new Promise<boolean>((resolve) => {
          const timer = setTimeout(() => resolve(false), remaining);
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              clearTimeout(timer);
              resolve(true);
            })
          );
        }),
      Math.max(1, deadline - Date.now())
    );
    if (!framed || Date.now() >= deadline) break;
    last = await readPresentationGeometry(scope, label);
    samples.push(last);
    if (samples.length > 4) samples.shift();
    problems = paneCapProblems(last, {});
    if (
      !last.scrollport ||
      Math.abs(last.scrollport.clientHeight - heightPx) > 1 ||
      Math.abs(last.scrollport.scrollTop - scrollTop) > 1
    )
      problems.push(
        `[${label}] pane has not reached ${heightPx}px height / ${scrollTop}px actual scroll offset`
      );
    const allAtTarget = samples.every(
      (sample) =>
        sample.scrollport &&
        Number.isFinite(sample.scrollport.scrollTop) &&
        Math.abs(sample.scrollport.clientHeight - heightPx) <= 1 &&
        Math.abs(sample.scrollport.scrollTop - scrollTop) <= 1 &&
        paneCapProblems(sample, {}).length === 0
    );
    if (problems.length === 0 && allAtTarget && scrollGeometryStable(samples))
      return { last, samples, problems: [] };
  }
  return {
    last,
    samples,
    problems: [
      `[${label}] pane adoption/cap/scroll geometry did not become ready within 2000ms / 120 observations`,
      ...paneCapProblems(last, {}),
      ...problems,
    ],
  };
}

/** Engine hit testing, without clicking or starting playback, in the strict-fit pane. */
export async function paneControlReachabilityProblems(scope: ProofScope): Promise<string[]> {
  return scope.evaluate(() => {
    const problems: string[] = [];
    for (const selector of ['[data-video-start-button]', '[data-video-playback-toggle]']) {
      const target = document.querySelector(selector);
      if (!(target instanceof HTMLButtonElement) || target.disabled) {
        problems.push(`${selector} is absent or disabled`);
        continue;
      }
      const box = target.getBoundingClientRect();
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      if (!hit || !target.contains(hit))
        problems.push(`${selector} is not reachable by engine hit testing`);
    }
    return problems;
  }, null);
}

/** Jump the element to the end WITHOUT playing, the way a learner scrubs past it. */
export async function seekToEnd(scope: ProofScope): Promise<void> {
  await scope.evaluate(async () => {
    const video = document.querySelector('video');
    if (!video) return;
    const target = Number.isFinite(video.duration) ? Math.max(0, video.duration - 0.05) : 0;
    await new Promise<void>((resolve) => {
      const done = () => {
        video.removeEventListener('seeked', done);
        resolve();
      };
      video.addEventListener('seeked', done);
      video.currentTime = target;
      setTimeout(done, 3000);
    });
  }, null);
}
