import { describe, expect, it, vi } from 'vitest';
import type { Scenario } from '../../types/scenario';
import {
  MIN_TAP_TARGET_COARSE_PX,
  MIN_TAP_TARGET_FINE_PX,
  authoredFitProblems,
  containedPaintedRect,
  readPresentationGeometry,
  describeZoomMechanism,
  expectedMediaChromePx,
  expectedPaneCapPx,
  geometryProblems,
  independenceProblems,
  minTapTargetPx,
  paneCapProblems,
  paneFixtureProblems,
  paneControlContainmentProblems,
  paneControlReachabilityProblems,
  compactPaneScenario,
  captureProofStorage,
  restoreProofStorage,
  installBoundedPaneHost,
  waitForBoundedPaneReady,
  paneResizeProblems,
  paneScrollProblems,
  pointerContextProblems,
  previewScrollGeometryProblems,
  previewScrollTargets,
  previewReachabilityProblems,
  scrollPreviewUntilSettled,
  type PreviewScrollStep,
  settlingProblems,
  scrollWindowUntilSettled,
  trailingGapProblems,
  unauthoredDefaultProblems,
  type PlayedEvidence,
  type PresentationGeometry,
  type ProofBox,
  type ProofScope,
} from './lmsPresentationProof';

/**
 * These cover the DECISION the browser proofs make and reader wiring against
 * stub rectangles/styles, not browser measurement. They exist so a reviewer can
 * see what the browser cases will accept and reject without running a browser —
 * and so a predicate that silently accepts anything fails here first. They prove
 * nothing about real geometry.
 */

function geometry(overrides: Partial<PresentationGeometry> = {}): PresentationGeometry {
  const media =
    overrides.media === undefined ? { x: 32, y: 80, width: 640, height: 360 } : overrides.media;
  return {
    label: 'case',
    viewport: { width: 1024, height: 768 },
    documentScrollWidth: 1024,
    documentClientWidth: 1024,
    track: { x: 0, y: 0, width: 1024, height: 700 },
    media,
    mediaContentBox: media,
    objectFit: 'contain',
    objectPosition: '50% 50%',
    mediaClips: [],
    intrinsic: { width: 1280, height: 720 },
    controls: { x: 32, y: 450, width: 640, height: 48 },
    targets: [{ name: 'Play video', box: { x: 40, y: 452, width: 44, height: 44 } }],
    scrollport: null,
    probe: { x: 0, y: 60, width: 1024, height: 0 },
    mediaMaxHeightPx: 500,
    readingWidthPx: 640,
    readingFontSizePx: 16,
    projection: { presentationMediaHeight: 'default' },
    // A desktop context by default: that is what the LMS-shaped frames are, and
    // the 36px control is the one the product renders there.
    pointer: 'fine',
    // 20 + 48 + 8 + 24 = 100px of non-media chrome.
    chrome: {
      stageOffsetPx: 20,
      controlsHeightPx: 48,
      controlsGapPx: 8,
      trackPaddingBottomPx: 24,
    },
    ...overrides,
  };
}

describe('presentation geometry acceptance', () => {
  it('accepts a measurement that fits with its controls', () => {
    expect(geometryProblems(geometry(), { bound: 'viewport', requireMedia: true })).toEqual([]);
  });

  it('rejects horizontal overflow', () => {
    const problems = geometryProblems(geometry({ documentScrollWidth: 1200 }), {
      bound: 'viewport',
    });
    expect(problems.join(' ')).toContain('horizontal overflow');
  });

  it('rejects media pushed below the fold once its chrome is counted', () => {
    // 80 + 680 = 760 fits a 768px viewport on its own; with 48px of controls it
    // does not, which is the whole point of reserving the allowance.
    const tall = geometry({ media: { x: 32, y: 80, width: 640, height: 680 } });
    expect(geometryProblems(tall, { bound: 'viewport' })).toEqual([]);
    expect(
      geometryProblems(tall, { bound: 'viewport', chromeAllowancePx: 48 }).join(' ')
    ).toContain('exceeds viewport height');
  });

  it('requires a bounded pane when the case says the Scene sits in one', () => {
    const problems = geometryProblems(geometry(), { bound: 'scrollport' });
    expect(problems.join(' ')).toContain('expected a bounded scrollport');
  });

  it('rejects media taller than the pane it sits in, and a cap that exceeds it', () => {
    const port = {
      x: 0,
      y: 60,
      width: 1024,
      height: 300,
      clientHeight: 300,
      scrollHeight: 2000,
      scrollTop: 0,
    };
    const problems = geometryProblems(
      geometry({ scrollport: port, media: { x: 32, y: 80, width: 640, height: 500 } }),
      { bound: 'scrollport' }
    );
    expect(problems.join(' ')).toContain('exceeds the pane bottom');
    expect(problems.join(' ')).toContain('taller than the pane it sits in');
  });

  it('rejects a control below the minimum target size', () => {
    const problems = geometryProblems(
      geometry({
        targets: [{ name: 'Play video', box: { x: 40, y: 452, width: 30, height: 30 } }],
      }),
      { bound: 'viewport' }
    );
    expect(problems.join(' ')).toContain(
      `below the ${MIN_TAP_TARGET_FINE_PX}px fine-pointer floor`
    );
  });

  it('rejects a non-contain media box whose ratio has collapsed away from the source', () => {
    const problems = geometryProblems(
      geometry({ objectFit: 'fill', media: { x: 32, y: 80, width: 640, height: 40 } }),
      { bound: 'viewport' }
    );
    expect(problems.join(' ')).toContain('far from the source ratio');
  });

  it('says so when the Scene was supposed to have media and has none', () => {
    expect(
      geometryProblems(geometry({ media: null }), { bound: 'viewport', requireMedia: true })
    ).toEqual(['[case] no media box was measured']);
  });
});

describe('contained painted content, not border-box ratio', () => {
  const check = (overrides: Partial<PresentationGeometry>) =>
    geometryProblems(geometry(overrides), { bound: 'viewport', requireMedia: true });

  it.each([
    {
      media: { x: 32, y: 80, width: 640, height: 40 },
      intrinsic: { width: 1280, height: 720 },
      width: 640 / 9,
      height: 40,
    },
    {
      media: { x: 32, y: 80, width: 40, height: 640 },
      intrinsic: { width: 720, height: 1280 },
      width: 40,
      height: 640 / 9,
    },
  ])(
    'accepts extreme letterboxing and preserves landscape/portrait aspect: $intrinsic',
    ({ media, intrinsic, width, height }) => {
      const painted = containedPaintedRect(media, intrinsic, '50% 50%')!;
      expect(painted.width).toBeCloseTo(width);
      expect(painted.height).toBeCloseTo(height);
      expect(painted.x).toBeCloseTo(media.x + (media.width - width) / 2);
      expect(painted.y).toBeCloseTo(media.y + (media.height - height) / 2);
      expect(check({ media, intrinsic })).toEqual([]);
    }
  );

  it('uses the actual content box and resolved object-position for painting', () => {
    const content = { x: 54, y: 92, width: 596, height: 200 };
    expect(containedPaintedRect(content, { width: 100, height: 100 }, '100% 0%')).toEqual({
      x: 450,
      y: 92,
      width: 200,
      height: 200,
    });
    expect(containedPaintedRect(content, { width: 100, height: 100 }, '20px 0px')).toEqual({
      x: 74,
      y: 92,
      width: 200,
      height: 200,
    });
    expect(
      check({
        intrinsic: { width: 100, height: 100 },
        mediaContentBox: content,
        objectPosition: '100% 0%',
      })
    ).toEqual([]);
  });

  it.each([
    { box: { x: 32, y: 80, width: 640, height: 20 }, clipX: false, clipY: true },
    { box: { x: 32, y: 80, width: 100, height: 40 }, clipX: true, clipY: false },
  ])('rejects a measured ancestor clipping actual painted content: $box', (clip) => {
    const problems = check({ media: { x: 32, y: 80, width: 640, height: 40 }, mediaClips: [clip] });
    expect(problems.join(' ')).toContain('painted frame is clipped by a measured ancestor');
  });

  it('does not call clipping only empty letterbox a cropped frame', () => {
    const media = { x: 32, y: 80, width: 640, height: 40 };
    const painted = containedPaintedRect(media, geometry().intrinsic, '50% 50%')!;
    expect(check({ media, mediaClips: [{ box: painted, clipX: true, clipY: true }] })).toEqual([]);
  });

  it('still rejects hidden-stage clipping on an uncapped default', () => {
    expect(
      geometryProblems(
        geometry({
          mediaMaxHeightPx: null,
          mediaClips: [
            { box: { x: 32, y: 80, width: 640, height: 100 }, clipX: true, clipY: true },
          ],
        }),
        { bound: 'viewport', uncappedDefault: true }
      ).join(' ')
    ).toContain('clipped by a measured ancestor');
  });

  it.each([
    { mediaContentBox: null },
    { mediaContentBox: { x: 32, y: 80, width: 0, height: 360 } },
    { intrinsic: null },
    { intrinsic: { width: 0, height: 720 } },
    { intrinsic: { width: 1280, height: Number.NaN } },
    { intrinsic: { width: Number.POSITIVE_INFINITY, height: 720 } },
    { objectPosition: null },
    { objectPosition: 'calc(50% + 1px) 50%' },
  ])('fails closed for invalid contain inputs: %j', (overrides) => {
    expect(check(overrides).join(' ')).toContain('contain requires finite positive');
  });

  it.each([
    { x: 32, y: 80, width: 0, height: 360 },
    { x: Number.NaN, y: 80, width: 640, height: 360 },
    { x: 32, y: 80, width: 640, height: Number.POSITIVE_INFINITY },
  ])('rejects nonpositive/nonfinite measured media geometry: %j', (media) => {
    expect(check({ media }).join(' ')).toContain('invalid geometry');
  });

  it('rejects content outside its measured border box and a displaced painted frame', () => {
    expect(
      check({ mediaContentBox: { x: 0, y: 80, width: 640, height: 360 } }).join(' ')
    ).toContain('content box exceeds its border box');
    expect(check({ objectPosition: '10px 0px' }).join(' ')).toContain(
      'clipped by the media content box'
    );
  });

  it('rejects invalid measured clipping geometry', () => {
    expect(
      check({
        mediaClips: [{ box: { x: 32, y: 80, width: 640, height: 0 }, clipX: true, clipY: true }],
      }).join(' ')
    ).toContain('clipping ancestor has invalid geometry');
  });

  it('rejects painted content outside the left viewport edge', () => {
    expect(check({ media: { x: -20, y: 80, width: 640, height: 360 } }).join(' ')).toContain(
      'painted frame exceeds viewport bounds'
    );
  });

  it('preserves legitimate scrolling above the viewport while retaining hidden-stage top clips', () => {
    const media = { x: 32, y: -60, width: 640, height: 360 };
    expect(check({ media })).toEqual([]);
    expect(
      check({
        media,
        mediaClips: [{ box: { x: 32, y: -20, width: 640, height: 360 }, clipX: true, clipY: true }],
      }).join(' ')
    ).toContain('clipped by a measured ancestor');
  });

  it('rejects painted content outside a pane even when it fits the viewport', () => {
    const port = {
      x: 100,
      y: 100,
      width: 800,
      height: 600,
      clientHeight: 600,
      scrollHeight: 1000,
      scrollTop: 0,
    };
    expect(
      geometryProblems(geometry({ scrollport: port }), { bound: 'scrollport' }).join(' ')
    ).toContain('painted frame exceeds pane bounds');
  });

  it.each(['cover', 'fill', 'none', 'scale-down', null])(
    'keeps the unchanged non-contain aspect rejection for %s',
    (objectFit) => {
      expect(
        check({ objectFit, media: { x: 32, y: 80, width: 640, height: 40 } }).join(' ')
      ).toContain('far from the source ratio');
      expect(
        check({
          objectFit,
          intrinsic: { width: 720, height: 1280 },
          media: { x: 32, y: 80, width: 40, height: 640 },
        }).join(' ')
      ).toContain('far from the source ratio');
    }
  );

  it.each(['cover', 'fill', 'none', 'scale-down'])(
    'keeps the non-contain aspect tolerance unchanged for %s',
    (objectFit) => {
      expect(check({ objectFit })).toEqual([]);
    }
  );

  it('requires the resolved fit, not an authored contain label', () => {
    expect(
      check({ objectFit: null, projection: { presentationMediaFit: 'contain' } }).join(' ')
    ).toContain('resolved object-fit was not measured');
  });

  it('exposes measured dimensions, fit, cap, probe and clips in failure diagnostics', () => {
    const problems = check({
      media: { x: 32, y: 80, width: 640, height: 40 },
      mediaClips: [{ box: { x: 32, y: 80, width: 640, height: 20 }, clipX: true, clipY: true }],
    }).join(' ');
    for (const fragment of [
      '"media":',
      '"content":',
      '"intrinsic":{"width":1280,"height":720}',
      '"objectFit":"contain"',
      '"painted":',
      '"cap":500',
      '"probe":',
      '"clips":',
      '"viewport":',
    ])
      expect(problems).toContain(fragment);
  });
});

describe('geometry reader evidence wiring (stub rectangles, not browser layout)', () => {
  it('reads resolved fit, inset content and hidden clips even without scroll overflow', async () => {
    const fixture = document.createElement('div');
    fixture.className = 'cy-presentation-track';
    fixture.dataset.presentationMediaFit = 'cover';
    const stage = document.createElement('div');
    stage.dataset.presentationMediaStage = '';
    stage.style.cssText = 'overflow-x:hidden;overflow-y:hidden;border:3px solid;padding:10px';
    const video = document.createElement('video');
    video.style.cssText =
      'object-fit:contain;object-position:50% 50%;border:2px solid;padding:10px 20px';
    stage.append(video);
    fixture.append(stage);
    document.body.append(fixture);
    const rectangle = ({ x, y, width, height }: ProofBox) => new DOMRect(x, y, width, height);
    vi.spyOn(video, 'getBoundingClientRect').mockReturnValue(
      rectangle({ x: 32, y: 80, width: 640, height: 360 })
    );
    vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue(
      rectangle({ x: 20, y: 60, width: 680, height: 420 })
    );
    Object.defineProperties(video, { videoWidth: { value: 1280 }, videoHeight: { value: 720 } });
    Object.defineProperties(stage, { clientHeight: { value: 414 }, scrollHeight: { value: 414 } });
    const scope: ProofScope = { evaluate: async (fn, arg) => fn(arg) };
    try {
      const measured = await readPresentationGeometry(scope, 'reader');
      expect(measured.objectFit).toBe('contain');
      expect(measured.objectPosition).toBe('50% 50%');
      expect(measured.projection.presentationMediaFit).toBe('cover');
      expect(measured.intrinsic).toEqual({ width: 1280, height: 720 });
      expect(measured.mediaContentBox).toEqual({ x: 54, y: 92, width: 596, height: 336 });
      expect(measured.mediaClips).toEqual([
        { box: { x: 23, y: 63, width: 674, height: 414 }, clipX: true, clipY: true },
      ]);
      expect(measured.scrollport).toBeNull();
      video.style.transform = 'scale(2)';
      const transformed = await readPresentationGeometry(scope, 'transformed');
      expect(transformed.mediaContentBox).toBeNull();
      expect(geometryProblems(transformed, { bound: 'viewport' }).join(' ')).toContain(
        'contain requires finite positive'
      );
    } finally {
      fixture.remove();
      vi.restoreAllMocks();
    }
  });
});

describe('identity transforms through reader → predicate (stub layout only)', () => {
  const identities = [
    'none',
    'scale(1)',
    'scale(1, 1)',
    'scale(+1.0, 1e0)',
    'scaleX(1)',
    'scaleY(1)',
    'scaleZ(1)',
    'scale3d(1, 1, 1)',
    'matrix(1, 0, 0, 1, 0, 0)',
    'matrix(1e0, -0, +0.0, 1.0, 0, 0)',
    'matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)',
  ];
  const unsafeTransforms = [
    'scale(2)',
    'scale(1, 0.5)',
    'scale(1.000001)',
    'scaleX(-1)',
    'scaleY(0)',
    'scaleZ(2)',
    'scale3d(1, 1, 2)',
    'rotate(1deg)',
    'skew(1deg)',
    'perspective(1000px)',
    'matrix(1, 0, 0, 1, 1, 0)',
    'matrix(1, 0.01, 0, 1, 0, 0)',
    'matrix(0, 1, -1, 0, 0, 0)',
    'matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, -0.001, 0, 0, 0, 1)',
    'matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 1, 1)',
    'scale()',
    'scale(1,)',
    'scale(1 1)',
    'scale(1, 1, 1)',
    'scaleX(1, 1)',
    'scale3d(1, 1)',
    'scale(1px)',
    'scale(1.)',
    'scale(0x1)',
    'scale(1e)',
    'matrix(1., 0, 0, 1, 0, 0)',
    'scale(NaN)',
    'scale(Infinity)',
    'scale(1e999)',
    'matrix(1, 0, 0, 1, 0)',
    'matrix(1, 0, 0, 1, 0, 0, 0)',
    'matrix(1, 0, 0, 1, , 0)',
    'matrix(1, 0, 0, 1, 0oops, 0)',
    'matrix3d(1, 0, 0, 1, 0, 0)',
    'scale(1) rotate(1deg)',
    'unknown(1)',
  ];
  const options = {
    bound: 'scrollport' as const,
    requireMedia: true,
    allowDocumentOverflow: true,
    skipTargets: true,
  };

  async function measure(
    transform: string,
    target: 'ancestor' | 'media',
    clipped = false
  ): Promise<PresentationGeometry> {
    const port = document.createElement('div');
    const surface = document.createElement('div');
    const track = document.createElement('div');
    track.className = 'cy-presentation-track';
    const stage = document.createElement('div');
    stage.dataset.presentationMediaStage = '';
    stage.style.cssText = 'overflow-x:hidden;overflow-y:hidden';
    const video = document.createElement('video');
    video.style.cssText = 'object-fit:contain;object-position:50% 50%';
    stage.append(video);
    track.append(stage);
    surface.append(track);
    port.append(surface);
    port.dataset.identityPreviewPort = '';
    document.body.append(port);
    const transformedElement = target === 'media' ? video : surface;
    transformedElement.style.transform = transform;
    // Stub the resolved value too: jsdom must not discard malformed inputs before
    // they reach the reader. This does not claim an engine resolves those inputs.
    const computedStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => {
      const style = computedStyle(element);
      if (element === transformedElement)
        Object.defineProperty(style, 'transform', { value: transform });
      return style;
    });
    const mediaBox = new DOMRect(32, 80, 640, 360);
    for (const element of [surface, track, video])
      vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(mediaBox);
    vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue(
      clipped ? new DOMRect(32, 90, 640, 350) : mediaBox
    );
    vi.spyOn(port, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 900, 700));
    Object.defineProperties(port, { clientHeight: { value: 700 }, scrollHeight: { value: 700 } });
    Object.defineProperties(video, { videoWidth: { value: 1280 }, videoHeight: { value: 720 } });
    const scope: ProofScope = { evaluate: async (fn, arg) => fn(arg) };
    try {
      return await readPresentationGeometry(scope, 'identity-preview', {
        paneSelector: '[data-identity-preview-port]',
      });
    } finally {
      port.remove();
      vi.restoreAllMocks();
    }
  }

  for (const target of ['ancestor', 'media'] as const) {
    it.each(identities)(`accepts resolved identity %s on ${target}`, async (transform) => {
      const measured = await measure(transform, target);
      expect(measured.mediaContentBox).toEqual({ x: 32, y: 80, width: 640, height: 360 });
      expect(geometryProblems(measured, options)).toEqual([]);
    });

    it.each(unsafeTransforms)(`fails closed for %s on ${target}`, async (transform) => {
      const measured = await measure(transform, target);
      expect(measured.mediaContentBox).toBeNull();
      expect(geometryProblems(measured, options).join(' ')).toContain(
        'contain requires finite positive'
      );
    });
  }

  it.each(identities)(
    'retains measured ancestor top-clipping rejection under %s',
    async (transform) => {
      const measured = await measure(transform, 'ancestor', true);
      expect(measured.mediaContentBox).not.toBeNull();
      expect(measured.mediaClips).toEqual([
        { box: { x: 32, y: 90, width: 640, height: 350 }, clipX: true, clipY: true },
      ]);
      expect(geometryProblems(measured, options).join(' ')).toContain(
        'clipped by a measured ancestor'
      );
    }
  );
});

describe('pointer-conditional target floor', () => {
  const target = (size: number) => [
    { name: 'Play video', box: { x: 40, y: 452, width: size, height: size } },
  ];
  const floorProblems = (pointer: 'coarse' | 'fine', size: number) =>
    geometryProblems(geometry({ pointer, targets: target(size) }), {
      bound: 'viewport',
    }).filter((problem) => problem.includes('floor'));

  it('names 44 for a coarse pointer and 36 for a fine one', () => {
    expect(minTapTargetPx('coarse')).toBe(44);
    expect(minTapTargetPx('fine')).toBe(36);
    expect(MIN_TAP_TARGET_COARSE_PX).toBe(44);
    expect(MIN_TAP_TARGET_FINE_PX).toBe(36);
  });

  it('FAILS a 36px control under a coarse pointer — the touch floor still bites', () => {
    // This is the assertion the repair must not lose. The product renders 36px on a
    // fine pointer deliberately; it must never render 36px to a thumb.
    expect(floorProblems('coarse', 36).join(' ')).toContain('below the 44px coarse-pointer floor');
  });

  it('PASSES a 44px control under a coarse pointer', () => {
    expect(floorProblems('coarse', 44)).toEqual([]);
  });

  it('FAILS a 35px control under a fine pointer — the floor is not simply removed', () => {
    expect(floorProblems('fine', 35).join(' ')).toContain('below the 36px fine-pointer floor');
  });

  it('PASSES a 36px control under a fine pointer, which is what the product renders', () => {
    expect(floorProblems('fine', 36)).toEqual([]);
  });

  it('refuses a case that meant to measure touch and got a desktop context', () => {
    // A narrow viewport is not a touch device. Without this, a "coarse" case run in
    // a fine context measures the 36px control and goes green having proved nothing.
    expect(pointerContextProblems(geometry({ pointer: 'fine' }), 'coarse').join(' ')).toContain(
      'the engine reports a fine pointer'
    );
    expect(pointerContextProblems(geometry({ pointer: 'coarse' }), 'coarse')).toEqual([]);
    expect(pointerContextProblems(geometry({ pointer: 'fine' }), 'fine')).toEqual([]);
  });
});

describe('non-media chrome reservation', () => {
  it('sums everything in the track that is not the stage', () => {
    // 20 above the stage + 48 of control bar + 8 of gap + 24 of track padding.
    expect(expectedMediaChromePx(geometry())).toBe(100);
  });

  it('reserves no gap when there is no bar for a gap to be between', () => {
    expect(
      expectedMediaChromePx(
        geometry({ chrome: { ...geometry().chrome, controlsHeightPx: 0, controlsGapPx: 8 } })
      )
    ).toBe(44);
  });

  it('cannot answer without a stage, and says so instead of guessing', () => {
    expect(
      expectedMediaChromePx(geometry({ chrome: { ...geometry().chrome, stageOffsetPx: null } }))
    ).toBeNull();
  });

  it('uses the measured reservation for the required pane cap unless told a constant', () => {
    const port = {
      x: 0,
      y: 40,
      width: 1024,
      height: 400,
      clientHeight: 400,
      scrollHeight: 2000,
      scrollTop: 0,
    };
    const measured = geometry({ scrollport: port });
    // bound 40 → 440, probe top 60 → top 60. 440 - 60 = 380, less the measured 100.
    expect(expectedPaneCapPx(measured)).toBe(280);
    // An explicit constant still means exactly that constant.
    expect(expectedPaneCapPx(measured, 48)).toBe(332);
  });

  it('rejects a pane cap computed from the old padding-only allowance', () => {
    const port = {
      x: 0,
      y: 40,
      width: 1024,
      height: 400,
      clientHeight: 400,
      scrollHeight: 2000,
      scrollTop: 0,
    };
    // 332 is what a 48px padding-only reservation would publish. Against the real
    // chrome it is 52px too tall, which is the control bar plus its gap.
    const problems = paneCapProblems(geometry({ scrollport: port, mediaMaxHeightPx: 332 }), {});
    expect(problems.join(' ')).toContain("is not the pane's own answer 280px");
    expect(paneCapProblems(geometry({ scrollport: port, mediaMaxHeightPx: 280 }), {})).toEqual([]);
  });
});

describe('authored fit acceptance', () => {
  const fill = (overrides: Partial<PresentationGeometry> = {}) =>
    geometry({
      projection: { presentationMediaHeight: 'fill' },
      // viewport 768, probe top 60, chrome 100 → the whole of 608px.
      mediaMaxHeightPx: 608,
      media: { x: 32, y: 80, width: 640, height: 608 },
      controls: { x: 32, y: 696, width: 640, height: 48 },
      ...overrides,
    });
  const expectation = { bound: 'viewport' as const, height: 'fill', share: 1 };

  it('accepts a fill stage that leaves its own controls on screen', () => {
    expect(authoredFitProblems(fill(), expectation)).toEqual([]);
  });

  it('REJECTS the pre-repair fill, whose cap reserved only the track padding', () => {
    // 768 - 60 - 48 = 660: the cap a padding-only allowance publishes. The stage then
    // ends 20px above the fold and the bar lands 68px below it.
    const problems = authoredFitProblems(
      fill({
        mediaMaxHeightPx: 660,
        media: { x: 32, y: 80, width: 640, height: 660 },
        controls: { x: 32, y: 748, width: 640, height: 48 },
      }),
      expectation
    );
    expect(problems.join(' ')).toContain('left the control bar at 796, below the viewport bottom');
    expect(problems.join(' ')).toContain('is not 1 of the space left after the real chrome');
  });

  it('refuses a case that authored nothing, so no cap was published', () => {
    const problems = authoredFitProblems(
      geometry({ mediaMaxHeightPx: null, projection: { presentationMediaHeight: 'default' } }),
      expectation
    );
    expect(problems.join(' ')).toContain('did not measure the authored "fill" projection');
    expect(problems.join(' ')).toContain('published no --cy-presentation-media-max-h');
  });

  it('refuses a fit case that quietly measured a SMALLER preset instead', () => {
    // The easiest dodge: swap `fill` for `short` and everything fits. The reported
    // projection and the share both have to be the ones the case claims.
    const problems = authoredFitProblems(
      fill({ projection: { presentationMediaHeight: 'short' }, mediaMaxHeightPx: 274 }),
      expectation
    );
    expect(problems.join(' ')).toContain('the track reports media height "short"');
  });

  it('refuses a fit case with no control bar to keep on screen', () => {
    const problems = authoredFitProblems(fill({ controls: null }), expectation);
    expect(problems.join(' ')).toContain('would pass vacuously');
  });

  it('rejects a control bar overlapping the media it sits below', () => {
    const problems = authoredFitProblems(
      fill({ controls: { x: 32, y: 600, width: 640, height: 48 } }),
      expectation
    );
    expect(problems.join(' ')).toContain('overlaps the media bottom');
  });

  it('waives only the VERTICAL fit for an uncapped default, and only when uncapped', () => {
    // The legacy default is genuinely taller than its frame: no cap, intrinsic
    // height, the page scrolls. A default case must not be asked to fit the fold —
    // and must not be able to use that waiver to hide an authored failure.
    const overflowing = geometry({
      mediaMaxHeightPx: null,
      projection: { presentationMediaHeight: 'default' },
      media: { x: 32, y: 80, width: 640, height: 900 },
      controls: { x: 32, y: 990, width: 640, height: 48 },
    });
    expect(
      geometryProblems(overflowing, { bound: 'viewport', requireMedia: true }).join(' '),
      'without the waiver the default is held to a promise it never made'
    ).toContain('exceeds viewport height');
    expect(
      geometryProblems(overflowing, {
        bound: 'viewport',
        requireMedia: true,
        uncappedDefault: true,
      })
    ).toEqual([]);

    // Self-policing: the same waiver on a measurement that DID publish a cap is
    // itself the failure, so it cannot be used to quiet the authored sweep.
    const capped = geometry({
      mediaMaxHeightPx: 660,
      media: { x: 32, y: 80, width: 640, height: 900 },
      controls: { x: 32, y: 990, width: 640, height: 48 },
    });
    expect(
      geometryProblems(capped, {
        bound: 'viewport',
        requireMedia: true,
        uncappedDefault: true,
      }).join(' ')
    ).toContain('an authored height owes the fit and must be asserted');
  });

  it('keeps the horizontal, ratio and target checks under the uncapped waiver', () => {
    const problems = geometryProblems(
      geometry({
        mediaMaxHeightPx: null,
        documentScrollWidth: 1200,
        targets: [{ name: 'Play video', box: { x: 40, y: 452, width: 24, height: 24 } }],
      }),
      { bound: 'viewport', requireMedia: true, uncappedDefault: true }
    );
    expect(problems.join(' ')).toContain('horizontal overflow');
    expect(problems.join(' ')).toContain(
      `below the ${MIN_TAP_TARGET_FINE_PX}px fine-pointer floor`
    );
  });

  it('holds the unauthored default to publishing no cap at all', () => {
    expect(unauthoredDefaultProblems(geometry({ mediaMaxHeightPx: null }))).toEqual([]);
    expect(unauthoredDefaultProblems(geometry()).join(' ')).toContain(
      'an unauthored Scene published a media cap'
    );
    expect(
      unauthoredDefaultProblems(
        geometry({ mediaMaxHeightPx: null, projection: { presentationMediaHeight: 'fill' } })
      ).join(' ')
    ).toContain('this case is about the unauthored default');
  });
});

describe('settling', () => {
  it('accepts identical samples', () => {
    expect(settlingProblems([geometry(), geometry(), geometry()])).toEqual([]);
  });

  it('catches a height that keeps moving — the feedback loop signature', () => {
    const shrinking = [360, 320, 280].map((height) =>
      geometry({ media: { x: 32, y: 80, width: 640, height } })
    );
    expect(settlingProblems(shrinking).join(' ')).toContain('did not settle');
  });

  it('catches a collapse even when it is stable', () => {
    const collapsed = [8, 8, 8].map((height) =>
      geometry({ media: { x: 32, y: 80, width: 640, height } })
    );
    expect(settlingProblems(collapsed).join(' ')).toContain('collapsed');
  });

  it('refuses to pass judgement on a single sample', () => {
    expect(settlingProblems([geometry()])).toHaveLength(1);
  });
});

describe('window scroll scheduling (deterministic frames, not browser geometry)', () => {
  interface Step {
    offset: number;
    height: number;
    cap?: number;
    probeY?: number;
    windowOffset?: number;
  }

  async function trace(
    stepAt: (index: number) => Step,
    options: {
      before?: number;
      maxOffset?: number;
      timeoutMs?: number;
      missingRoot?: boolean;
      frozenClock?: boolean;
    } = {}
  ) {
    const root = document.createElement('html');
    const descriptor = Object.getOwnPropertyDescriptor(document, 'scrollingElement');
    let index = -1;
    let frames = 0;
    let clock = 1000;
    const initial = options.before ?? 0;
    const step = () => (index < 0 ? { offset: initial, height: 56 } : stepAt(index));
    Object.defineProperties(root, {
      scrollTop: { get: () => step().offset },
      scrollHeight: { get: () => 420 + (options.maxOffset ?? 82) },
      clientHeight: { value: 420 },
    });
    Object.defineProperty(document, 'scrollingElement', {
      configurable: true,
      get: () => (options.missingRoot ? null : root),
    });
    vi.spyOn(window, 'scrollY', 'get').mockImplementation(
      () => step().windowOffset ?? step().offset
    );
    const requested = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    vi.spyOn(Date, 'now').mockImplementation(() => clock);
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      if (!options.frozenClock) clock += 8;
      if (++frames % 2 === 0) index++;
      callback(clock);
      return frames;
    });
    const scope: ProofScope = {
      evaluate: async (fn, arg) => {
        if (arg && typeof arg === 'object' && 'probeLabel' in arg) {
          const current = step();
          return geometry({
            label: 'scroll',
            media: { x: 32, y: 80 - current.offset, width: 640, height: current.height },
            controls: { x: 32, y: 88 - current.offset + current.height, width: 640, height: 48 },
            probe: { x: 0, y: current.probeY ?? 60 - current.offset, width: 1024, height: 0 },
            mediaMaxHeightPx: current.cap ?? current.height,
          }) as Awaited<ReturnType<typeof fn>>;
        }
        return fn(arg);
      },
    };
    try {
      const result = await scrollWindowUntilSettled(scope, 'scroll', 240, options.timeoutMs ?? 250);
      expect(requested).toHaveBeenCalledExactlyOnceWith(0, 240);
      return { result, observations: index + 1, elapsed: clock - 1000 };
    } finally {
      if (descriptor) Object.defineProperty(document, 'scrollingElement', descriptor);
      else Reflect.deleteProperty(document, 'scrollingElement');
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  }

  it('reproduces the immediate zero read and waits beyond the CI transient heights', async () => {
    const heights = [56, 106, 127, 130];
    const offsets = [0, 50, 71, 82];
    const { result, observations } = await trace((i) => ({
      offset: offsets[Math.min(i, 3)],
      height: heights[Math.min(i, 3)],
    }));
    expect(result.before.offset).toBe(0);
    expect(result.target).toBe(82);
    expect(result.after.offset).toBe(82);
    expect(observations).toBe(7);
    expect(result.samples.map((sample) => sample.media!.height)).toEqual([130, 130, 130, 130]);
    expect(result.problems).toEqual([]);
    expect(settlingProblems(result.samples)).toEqual([]);
    expect(
      settlingProblems(
        heights.map((height) => geometry({ media: { x: 32, y: 80, width: 640, height } }))
      )
    ).not.toEqual([]);
  });

  it('requires actual before/after movement, not an already nonzero scroll offset', async () => {
    const { result } = await trace(() => ({ offset: 40, height: 130 }), {
      before: 40,
      maxOffset: 122,
    });
    expect(result.target).toBe(122);
    expect(result.problems.join(' ')).toContain('did not move');
  });

  it('fails permanently stalled scrolling within the time bound despite stable geometry', async () => {
    const { result, elapsed } = await trace(() => ({ offset: 0, height: 130 }));
    expect(elapsed).toBeLessThanOrEqual(266);
    expect(result.problems.join(' ')).toContain('did not converge');
    expect(result.problems.join(' ')).toContain('did not move');
    expect(result.problems.join(' ')).toContain('target 82px was not reached');
  });

  it('rejects a partial scroll even when it clears the old 24px movement floor', async () => {
    const { result } = await trace(() => ({ offset: 30, height: 130 }));
    expect(result.problems.join(' ')).toContain('target 82px was not reached');
  });

  it('rejects a different scrolling target whose window offset never moves', async () => {
    const { result } = await trace(() => ({ offset: 82, windowOffset: 0, height: 130 }));
    expect(result.problems.join(' ')).toContain('was not reached by the window');
  });

  it('keeps permanent sizing oscillation a failure after the scroll target is reached', async () => {
    const { result } = await trace((i) => ({ offset: 82, height: i % 2 ? 106 : 130 }));
    expect(result.problems.join(' ')).toContain('did not converge');
    expect(settlingProblems(result.samples).join(' ')).toContain('did not settle');
  });

  it.each(['cap', 'probeY'] as const)(
    'does not confuse a constant media height with settled %s',
    async (field) => {
      const { result } = await trace((i) => ({
        offset: 82,
        height: 130,
        [field]: i % 2 ? 106 : 130,
      }));
      expect(result.problems.join(' ')).toContain('did not converge');
    }
  );

  it('retains the collapse floor even for converged movement', async () => {
    const { result } = await trace(() => ({ offset: 82, height: 8 }));
    expect(result.problems.join(' ')).toContain('did not converge');
    expect(settlingProblems(result.samples).join(' ')).toContain('collapsed');
  });

  it('does not silently waive a small but reachable scroll target', async () => {
    const { result } = await trace(() => ({ offset: 0, height: 130 }), { maxOffset: 20 });
    expect(result.target).toBe(20);
    expect(result.problems.join(' ')).toContain('target 20px was not reached');
  });

  it('fails a missing document scrolling root closed', async () => {
    const { result } = await trace(() => ({ offset: 0, height: 130 }), { missingRoot: true });
    expect(result.problems.join(' ')).toContain('did not converge');
    expect(result.problems.join(' ')).toContain('was not reached by the window');
  });

  it('has an observation cap even when the clock fails to advance', async () => {
    const { result, observations } = await trace(() => ({ offset: 0, height: 130 }), {
      frozenClock: true,
    });
    expect(observations).toBe(120);
    expect(result.problems.join(' ')).toContain('did not converge');
  });

  it('bounds a scheduler that never delivers a frame', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', () => 1);
    const root = { root: 'HTML', offset: 0, windowOffset: 0, maxOffset: 82 };
    const scope: ProofScope = {
      evaluate: async (fn, arg) =>
        arg === null
          ? (root as Awaited<ReturnType<typeof fn>>)
          : typeof arg === 'number' && arg === 240
            ? (undefined as Awaited<ReturnType<typeof fn>>)
            : fn(arg),
    };
    try {
      const pending = scrollWindowUntilSettled(scope, 'scroll', 240, 100);
      await vi.advanceTimersByTimeAsync(100);
      const result = await pending;
      expect(result.samples).toEqual([]);
      expect(result.problems.join(' ')).toContain('did not converge within 100ms');
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});

describe('preset independence', () => {
  it('catches a media preset that changed nothing', () => {
    expect(
      independenceProblems(geometry(), geometry(), { mediaHeightDiffers: true }).join(' ')
    ).toContain('media height did not change');
  });

  it('catches a media preset that dragged the prose with it', () => {
    const after = geometry({
      media: { x: 32, y: 80, width: 640, height: 500 },
      readingWidthPx: 520,
    });
    expect(
      independenceProblems(geometry(), after, { readingHoldsSteady: true }).join(' ')
    ).toContain('moved the prose');
  });

  it('accepts a media change that left the prose alone', () => {
    const after = geometry({ media: { x: 32, y: 80, width: 640, height: 500 } });
    expect(
      independenceProblems(geometry(), after, {
        mediaHeightDiffers: true,
        readingHoldsSteady: true,
      })
    ).toEqual([]);
  });
});

describe('zoom characterization', () => {
  it('labels a proxy as a proxy, in the receipt text itself', () => {
    expect(describeZoomMechanism('narrow-viewport-proxy')).toContain('PROXY ONLY');
    expect(describeZoomMechanism('root-font-size-proxy')).toContain('PROXY ONLY');
    expect(describeZoomMechanism('native-browser-zoom')).not.toContain('PROXY');
  });
});

// ── Nested bounded pane ─────────────────────────────────────────────────────
//
// These pin the DECISION the nested-pane browser case makes. The defect being
// guarded against is a browser case that passes whatever the Player publishes:
// a one-sided "the media fits the pane" assertion is satisfied by a cap taken
// from the viewport (whenever the pane is the taller of the two), by a cap frozen
// before the pane moved, and by a cap far too small. Each of those is a separate
// rejection below.

const CHROME = 48;

function pane(overrides: Partial<NonNullable<PresentationGeometry['scrollport']>> = {}) {
  return {
    x: 0,
    y: 0,
    width: 1280,
    height: 380,
    clientHeight: 380,
    scrollHeight: 900,
    scrollTop: 0,
    ...overrides,
  };
}

/** A measurement of the real Player inside a 380px pane in a 900px frame. */
function inPane(overrides: Partial<PresentationGeometry> = {}): PresentationGeometry {
  return geometry({
    label: 'pane',
    viewport: { width: 1280, height: 900 },
    documentScrollWidth: 1280,
    documentClientWidth: 1280,
    scrollport: pane(),
    probe: { x: 0, y: 120, width: 1280, height: 0 },
    media: { x: 32, y: 140, width: 640, height: 180 },
    mediaMaxHeightPx: 212,
    ...overrides,
  });
}

describe('bounded pane cap acceptance', () => {
  it('derives the pane answer, not the viewport answer, from media-independent inputs', () => {
    // The pane: [0, 380). The probe starts 120px into it. 380 - 120 - 48.
    expect(expectedPaneCapPx(inPane(), CHROME)).toBe(212);
    // The viewport answer for the same measurement is 900 - 120 - 48 = 732, which is
    // what a Player that ignores the pane publishes.
    expect(expectedPaneCapPx(inPane({ scrollport: null }), CHROME)).toBeNull();
    expect(expectedPaneCapPx(inPane({ probe: null }), CHROME)).toBeNull();
  });

  it('clamps a probe scrolled above the pane to the pane top', () => {
    const scrolled = inPane({
      probe: { x: 0, y: -80, width: 1280, height: 0 },
      scrollport: pane({ scrollTop: 200 }),
    });
    expect(expectedPaneCapPx(scrolled, CHROME)).toBe(380 - 0 - CHROME);
  });

  it('accepts the pane cap and nothing else', () => {
    expect(paneCapProblems(inPane(), { chromeAllowancePx: CHROME })).toEqual([]);
  });

  it('REJECTS an absent cap instead of treating it as not applicable', () => {
    // The preview pane deliberately publishes none, and the old nested case read
    // that `null` and skipped its own assertion. Here it is the failure.
    const problems = paneCapProblems(inPane({ mediaMaxHeightPx: null }), {
      chromeAllowancePx: CHROME,
    });
    expect(problems.join(' ')).toContain('published no --cy-presentation-media-max-h');
  });

  it('REJECTS a viewport-derived cap, naming the pane answer it should have been', () => {
    const viewportCap = inPane({ mediaMaxHeightPx: 900 - 120 - CHROME });
    // `geometryProblems` also catches THIS one, by its taller-than-the-pane check —
    // but only because a cap was published at all. What it cannot say is which value
    // was required, which is what the stale cases below turn on.
    expect(
      geometryProblems(viewportCap, { bound: 'scrollport', chromeAllowancePx: CHROME }).join(' ')
    ).toContain('taller than the pane');
    const problems = paneCapProblems(viewportCap, { chromeAllowancePx: CHROME });
    expect(problems.join(' ')).toContain("is not the pane's own answer");
    expect(problems.join(' ')).toContain('212px');
  });

  it('REJECTS a cap that is far too small, which every fits-assertion accepts', () => {
    const problems = paneCapProblems(inPane({ mediaMaxHeightPx: 80 }), {
      chromeAllowancePx: CHROME,
    });
    expect(problems.join(' ')).toContain("is not the pane's own answer");
  });

  it('rejects a collapsed cap and a pane that does not actually scroll', () => {
    expect(
      paneCapProblems(inPane({ mediaMaxHeightPx: 10 }), { chromeAllowancePx: CHROME }).join(' ')
    ).toContain('is a collapse');
    expect(
      paneCapProblems(inPane({ scrollport: pane({ scrollHeight: 380 }) }), {
        chromeAllowancePx: CHROME,
      }).join(' ')
    ).toContain('does not actually scroll');
  });
});

describe('bounded pane staleness', () => {
  /** Scrolled 200px down: the pane stays put, the probe rises, the cap saturates. */
  const scrolledAfter = (cap: number) =>
    inPane({
      label: 'pane-scrolled',
      probe: { x: 0, y: -80, width: 1280, height: 0 },
      scrollport: pane({ scrollTop: 200 }),
      media: { x: 32, y: -60, width: 640, height: 180 },
      mediaMaxHeightPx: cap,
    });

  it('accepts a cap that grew to the pane height after the pane scrolled', () => {
    expect(
      paneScrollProblems(inPane(), scrolledAfter(380 - CHROME), { chromeAllowancePx: CHROME })
    ).toEqual([]);
  });

  it('REJECTS the stale cap that a one-sided fits assertion lets through', () => {
    // 212px still fits, and the media bottom is now above the pane top, so every
    // "does it fit" check is silent. The cap is nevertheless the pre-scroll answer.
    const stale = scrolledAfter(212);
    expect(geometryProblems(stale, { bound: 'scrollport', chromeAllowancePx: CHROME })).toEqual([]);
    expect(paneScrollProblems(inPane(), stale, { chromeAllowancePx: CHROME }).join(' ')).toContain(
      "is not the pane's own answer"
    );
  });

  it('refuses to count a scroll that did not happen, or a window resize in disguise', () => {
    const unmoved = inPane({ label: 'pane-unmoved' });
    expect(
      paneScrollProblems(inPane(), unmoved, { chromeAllowancePx: CHROME }).join(' ')
    ).toContain('scroll offset moved 0px');
    const resized = scrolledAfter(380 - CHROME);
    resized.viewport = { width: 1280, height: 600 };
    expect(
      paneScrollProblems(inPane(), resized, { chromeAllowancePx: CHROME }).join(' ')
    ).toContain('window case, not a pane case');
  });

  it('accepts a cap that followed the pane being shortened by its host', () => {
    const shorter = inPane({
      label: 'pane-shortened',
      scrollport: pane({ height: 280, clientHeight: 280 }),
      mediaMaxHeightPx: 280 - 120 - CHROME,
    });
    expect(paneResizeProblems(inPane(), shorter, { chromeAllowancePx: CHROME })).toEqual([]);
  });

  it('REJECTS a cap frozen at the pane height the host has already taken away', () => {
    const shorter = inPane({
      label: 'pane-shortened',
      scrollport: pane({ height: 280, clientHeight: 280 }),
      mediaMaxHeightPx: 212,
    });
    const problems = paneResizeProblems(inPane(), shorter, { chromeAllowancePx: CHROME });
    expect(problems.join(' ')).toContain("is not the pane's own answer");
  });

  it('refuses a resize case that moved the width, or that stopped overflowing', () => {
    const wider = inPane({
      label: 'pane-wider',
      scrollport: pane({ width: 1000, height: 280, clientHeight: 280 }),
      mediaMaxHeightPx: 112,
    });
    expect(paneResizeProblems(inPane(), wider, { chromeAllowancePx: CHROME }).join(' ')).toContain(
      'must change the HEIGHT only'
    );
    const contentSized = inPane({
      label: 'pane-content-sized',
      scrollport: pane({ height: 280, clientHeight: 280, scrollHeight: 280 }),
      mediaMaxHeightPx: 112,
    });
    expect(
      paneResizeProblems(inPane(), contentSized, { chromeAllowancePx: CHROME }).join(' ')
    ).toContain('no longer overflows');
  });
});

describe('strict pane fixture feasibility (numbers, not browser geometry)', () => {
  function compact(height = 380): PresentationGeometry {
    const budget = height - 77 - 150;
    return inPane({
      probe: { x: 0, y: 77, width: 1280, height: 831 },
      scrollport: pane({ height, clientHeight: height }),
      chrome: {
        stageOffsetPx: 68,
        controlsHeightPx: 50,
        controlsGapPx: 8,
        trackPaddingBottomPx: 24,
      },
      media: { x: 232, y: 145, width: (budget * 16) / 9, height: budget },
      controls: { x: 232, y: 145 + budget + 8, width: 300, height: 50 },
      mediaMaxHeightPx: budget,
      projection: { presentationMediaHeight: 'fill' },
      targets: [
        {
          kind: 'cold-start',
          name: 'Play video',
          box: { x: 240, y: 145 + (budget - 44) / 2, width: 80, height: 44 },
        },
        {
          kind: 'playback',
          name: 'Play video',
          box: { x: 240, y: 145 + budget + 15, width: 36, height: 36 },
        },
      ],
    });
  }

  it('requires independently feasible 380 AND 280 budgets and actual controls', () => {
    expect(paneFixtureProblems(compact(), [380, 280])).toEqual([]);
    expect(expectedPaneCapPx(compact())).toBe(153);
    expect(expectedPaneCapPx(compact(280))).toBe(53);
    expect(paneControlContainmentProblems(compact())).toEqual([]);
    expect(paneControlContainmentProblems(compact(280))).toEqual([]);
    expect(paneResizeProblems(compact(), compact(280), {})).toEqual([]);
    expect(
      authoredFitProblems(compact(280), { bound: 'scrollport', height: 'fill', share: 1 })
    ).toEqual([]);
  });

  it('rejects the exact CI probe77/chrome290 fixture as 13px and zero, never a strict-fit pass', () => {
    const failed = compact();
    failed.chrome.stageOffsetPx = 208;
    failed.mediaMaxHeightPx = 13;
    expect(expectedPaneCapPx(failed)).toBe(13);
    expect(paneCapProblems(failed, {}).join(' ')).toContain('below the 24px floor');
    const problems = paneFixtureProblems(failed, [380, 280]).join(' ');
    expect(problems).toContain('380px pane has 13px');
    expect(problems).toContain('280px pane has 0px');
    expect(problems).toContain('infeasible strict-fit fixture');
    const exhausted = {
      ...failed,
      scrollport: pane({ height: 280, clientHeight: 280 }),
      mediaMaxHeightPx: null,
    };
    expect(expectedPaneCapPx(exhausted)).toBe(0);
    expect(paneCapProblems(exhausted, {}).join(' ')).toContain('published no');
    expect(
      authoredFitProblems(exhausted, { bound: 'scrollport', height: 'fill', share: 1 }).join(' ')
    ).toContain('published no');
  });

  it('rejects a budget above24 but below the actual cold-start height, and missing/coarse undersized targets', () => {
    expect(paneFixtureProblems(compact(), [380, 260]).join(' ')).toContain('260px pane has 33px');
    expect(paneFixtureProblems({ ...compact(), targets: [] }, [380, 280]).join(' ')).toContain(
      'actually measured cold-start'
    );
    expect(
      paneFixtureProblems({ ...compact(), pointer: 'coarse' }, [380, 280]).join(' ')
    ).toContain('44px pointer floor');
    expect(paneFixtureProblems({ ...compact(), controls: null }, [380, 280])).not.toEqual([]);
  });

  it('rejects hidden/partially clipped targets and a playback bar with nonzero but overflowing geometry', () => {
    const clipped = compact(280);
    clipped.targets[0].box.y = 140; // Stage begins145, target is partly clipped.
    expect(paneControlContainmentProblems(clipped).join(' ')).toContain('cold-start');
    const below = compact(280);
    below.controls!.y = 260;
    expect(paneControlContainmentProblems(below).join(' ')).toContain('playback bar');
  });

  it('rejects scroll/probe headroom and tiny resize deltas rather than proving stale caps vacuously', () => {
    const noScrollDelta = { ...compact(), probe: { x: 0, y: 10, width: 1280, height: 831 } };
    expect(paneFixtureProblems(noScrollDelta, [380, 280]).join(' ')).toContain('headroom');
    expect(paneFixtureProblems(compact(), [380, 370]).join(' ')).toContain('discriminate');
    const changed = compact(280);
    changed.chrome.controlsHeightPx++;
    expect(paneResizeProblems(compact(), changed, {}).join(' ')).toContain('chrome changed');
    const moved = compact(280);
    moved.scrollport!.scrollTop = 2;
    moved.probe!.y -= 2;
    expect(paneResizeProblems(compact(), moved, {}).join(' ')).toContain(
      'height-only resize moved'
    );
  });
});

describe('isolated pane lifecycle and storage (stub engine only)', () => {
  const scope: ProofScope = { evaluate: async (fn, arg) => fn(arg) };
  const original: Scenario = {
    id: 'original',
    version: '2.1',
    meta: { title: 'Harness', created: '2026-10-07', modified: '2026-10-07' },
    nodes: [
      {
        id: 'video',
        type: 'node',
        position: { x: 0, y: 0 },
        data: {
          title: 'Real title',
          sceneMode: 'video',
          content: '# Original prose\n\n[Video](video:stage)',
          video: { src: '/test-assets/video-mode-smoke.webm' },
          outputs: [],
        },
      },
    ],
    edges: [],
  };

  it('clones only content/Fill/id, preserving the original source/title and deep independence', () => {
    const before = JSON.stringify(original);
    const clone = compactPaneScenario(original, 'video', 'proof-only');
    expect(clone.id).toBe('proof-only');
    expect(clone.nodes[0].data.title).toBe(original.nodes[0].data.title);
    expect(clone.nodes[0].data.video).toEqual(original.nodes[0].data.video);
    expect(clone.nodes[0].data.content).not.toContain('video:stage');
    expect(clone.nodes[0].data.presentation?.media).toEqual({ v: 1, height: 'fill' });
    clone.nodes[0].data.video!.src = 'changed';
    expect(JSON.stringify(original)).toBe(before);
    expect(() => compactPaneScenario(original, 'video', 'original')).toThrow('isolated id');
    expect(() => compactPaneScenario(original, 'missing', 'proof')).toThrow('real source');
    const missingSource = structuredClone(original);
    missingSource.nodes[0].data.video = undefined;
    expect(() => compactPaneScenario(missingSource, 'video', 'proof')).toThrow('real source');
  });

  it('restores ALL local/session keys exactly, removing clone tickets/logs after a thrown proof', async () => {
    const initial = await captureProofStorage(scope);
    try {
      localStorage.setItem('cynario_scenario_original', JSON.stringify(original));
      localStorage.setItem('cynario_scenario_index', '["original"]');
      sessionStorage.setItem('existing-ticket', 'preserve');
      const snapshot = await captureProofStorage(scope);
      try {
        localStorage.setItem(
          'cynario_scenario_proof',
          JSON.stringify(compactPaneScenario(original, 'video', 'proof'))
        );
        localStorage.setItem('clone-run-log', 'new');
        localStorage.setItem('cynario_scenario_original', 'changed');
        sessionStorage.clear();
        sessionStorage.setItem('clone-ticket', 'new');
        throw new Error('nested proof failed');
      } catch (error) {
        expect((error as Error).message).toBe('nested proof failed');
      } finally {
        await restoreProofStorage(scope, snapshot);
      }
      expect(await captureProofStorage(scope)).toEqual(snapshot);
      expect(localStorage.getItem('cynario_scenario_proof')).toBeNull();
      expect(sessionStorage.getItem('clone-ticket')).toBeNull();
    } finally {
      await restoreProofStorage(scope, initial);
    }
  });

  it('issues exactly one supported resize on insertion and none on height-only380→280', async () => {
    const root = document.createElement('div');
    root.innerHTML = '<div class="cy-presentation-probe"></div>';
    document.body.appendChild(root);
    const resize = vi.fn();
    const scroll = vi.fn();
    window.addEventListener('resize', resize);
    window.addEventListener('scroll', scroll);
    try {
      expect(await installBoundedPaneHost(scope, 380)).toBe(true);
      expect(resize).toHaveBeenCalledTimes(1);
      const host = root.parentElement!;
      expect(host.dataset.lmsProofPane).toBe('');
      expect(await installBoundedPaneHost(scope, 280)).toBe(true);
      expect(root.parentElement).toBe(host);
      expect(host.style.height).toBe('280px');
      expect(host.style.overflowY).toBe('auto');
      expect(resize).toHaveBeenCalledTimes(1);
      expect(scroll).not.toHaveBeenCalled();
    } finally {
      root.parentElement?.remove();
      window.removeEventListener('resize', resize);
      window.removeEventListener('scroll', scroll);
    }
  });

  it('uses engine hit testing and rejects occluded/disabled cold-start or playback controls', async () => {
    const root = document.createElement('div');
    root.innerHTML =
      '<button data-video-start-button>Play</button><button data-video-playback-toggle>Play</button>';
    document.body.appendChild(root);
    const descriptor = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
    const cold = root.children[0] as HTMLButtonElement;
    const bar = root.children[1] as HTMLButtonElement;
    vi.spyOn(cold, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      width: 80,
      height: 44,
    } as DOMRect);
    vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 100,
      width: 36,
      height: 36,
    } as DOMRect);
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: (_x: number, y: number) => (y < 100 ? cold : bar),
    });
    try {
      expect(await paneControlReachabilityProblems(scope)).toEqual([]);
      Object.defineProperty(document, 'elementFromPoint', {
        configurable: true,
        value: () => root,
      });
      expect((await paneControlReachabilityProblems(scope)).join(' ')).toContain('not reachable');
      cold.disabled = true;
      expect((await paneControlReachabilityProblems(scope)).join(' ')).toContain('disabled');
    } finally {
      root.remove();
      if (descriptor) Object.defineProperty(document, 'elementFromPoint', descriptor);
      else Reflect.deleteProperty(document, 'elementFromPoint');
      vi.restoreAllMocks();
    }
  });
});

describe('bounded pane state readiness (stub observations, not browser proof)', () => {
  async function trace(
    values: PresentationGeometry[],
    height: number,
    offset = 0,
    frozenClock = false
  ) {
    let clock = 0;
    let reads = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => clock);
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      if (!frozenClock) clock += 10;
      callback(clock);
      return 1;
    });
    const scope: ProofScope = {
      evaluate: async (fn, arg) => {
        if (arg && typeof arg === 'object' && 'probeLabel' in arg) {
          return values[Math.min(reads++, values.length - 1)] as Awaited<ReturnType<typeof fn>>;
        }
        return fn(arg);
      },
    };
    try {
      return { result: await waitForBoundedPaneReady(scope, 'pane-ready', height, offset), reads };
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  }
  const ready = () => inPane({ mediaMaxHeightPx: 160 }); // Real measured chrome100:380-120-100.
  it('waits for pane adoption and exact cap, then four genuinely stable samples', async () => {
    const stale = inPane({ mediaMaxHeightPx: 680 });
    const { result, reads } = await trace([stale, stale, ready()], 380);
    expect(result.problems).toEqual([]);
    expect(result.samples).toHaveLength(4);
    expect(reads).toBeGreaterThanOrEqual(6);
  });
  it.each([null, 680, 10])(
    'fails permanently absent/stale/undersized cap%s without retries-to-green',
    async (cap) => {
      const { result } = await trace([inPane({ mediaMaxHeightPx: cap })], 380);
      expect(result.problems.join(' ')).toContain('did not become ready');
      expect(paneCapProblems(result.last, {})).not.toEqual([]);
    }
  );
  it('observes actual scroll/reset and refuses a no-op assignment despite an exact cap', async () => {
    const { result } = await trace([ready()], 380, 200);
    expect(result.problems.join(' ')).toContain('actual scroll offset');
    const notReset = inPane({ scrollport: pane({ scrollTop: 200 }), mediaMaxHeightPx: 160 });
    expect((await trace([notReset], 380)).result.problems.join(' ')).toContain(
      'actual scroll offset'
    );
  });
  it('rejects continued cap/media oscillation and has an observation bound even with a frozen clock', async () => {
    const alternating = [ready(), ready()];
    alternating[1].media!.height++;
    // Use >1px divergence to distinguish boxes, not rounding noise.
    alternating[1].media!.height += 2;
    let reads = 0;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    });
    vi.spyOn(Date, 'now').mockReturnValue(0);
    const scope: ProofScope = {
      evaluate: async (fn, arg) =>
        arg && typeof arg === 'object' && 'probeLabel' in arg
          ? (alternating[reads++ % 2] as Awaited<ReturnType<typeof fn>>)
          : fn(arg),
    };
    try {
      const result = await waitForBoundedPaneReady(scope, 'oscillation', 380);
      expect(result.problems.join(' ')).toContain('did not become ready');
      expect(reads).toBe(121);
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  });
});

describe('explicit uncapped preview reader → reachability (stub layout, not browser proof)', () => {
  async function fixture(
    run: (context: {
      read: (offset?: number) => Promise<PresentationGeometry>;
      scope: ProofScope;
      port: HTMLElement;
      stage: HTMLElement;
      surface: HTMLElement;
      shell: HTMLElement;
      video: HTMLVideoElement;
      control: HTMLButtonElement;
      setOffset: (value: number) => void;
    }) => Promise<void>
  ) {
    const shell = document.createElement('div');
    shell.style.cssText = 'overflow-x:hidden;overflow-y:hidden';
    const port = document.createElement('div');
    port.dataset.previewScrollport = '';
    port.style.cssText = 'overflow-x:auto;overflow-y:auto';
    const surface = document.createElement('div');
    surface.style.transform = 'scale(1)';
    const track = document.createElement('div');
    track.className = 'cy-presentation-track';
    track.dataset.presentationMediaHeight = 'default';
    const stage = document.createElement('div');
    stage.dataset.videoAuthoringStage = '';
    stage.style.cssText = 'overflow-x:hidden;overflow-y:hidden';
    const video = document.createElement('video');
    video.controls = true;
    video.style.cssText = 'object-fit:contain;object-position:50% 50%';
    const control = document.createElement('button');
    control.dataset.stageTool = 'browse';
    control.textContent = 'Browse';
    const zoom = document.createElement('output');
    zoom.dataset.previewZoomPercent = '';
    zoom.textContent = '100%';
    stage.append(video);
    track.append(stage, control);
    surface.append(track);
    port.append(surface);
    shell.append(zoom, port);
    document.body.append(shell);
    let offset = 0;
    const rect = (x: number, y: number, width: number, height: number) =>
      new DOMRect(x, y, width, height);
    vi.spyOn(shell, 'getBoundingClientRect').mockReturnValue(rect(100, 50, 600, 250));
    vi.spyOn(port, 'getBoundingClientRect').mockReturnValue(rect(100, 100, 600, 200));
    for (const element of [surface, track])
      vi.spyOn(element, 'getBoundingClientRect').mockImplementation(() =>
        rect(100, 100 - offset, 600, 800)
      );
    for (const element of [stage, video])
      vi.spyOn(element, 'getBoundingClientRect').mockImplementation(() =>
        rect(120, 290 - offset, 560, 315)
      );
    vi.spyOn(control, 'getBoundingClientRect').mockImplementation(() =>
      rect(120, 660 - offset, 100, 44)
    );
    Object.defineProperties(port, {
      clientWidth: { value: 600, configurable: true },
      scrollWidth: { value: 600, configurable: true },
      clientHeight: { value: 200 },
      scrollHeight: { value: 800, configurable: true },
      scrollTop: { get: () => offset },
    });
    Object.defineProperties(video, { videoWidth: { value: 320 }, videoHeight: { value: 180 } });
    const style = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => style(element));
    const originalHit = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: (x: number, y: number) => {
        if (x < 100 || x > 700 || y < 100 || y > 300) return shell;
        for (const element of [control, video]) {
          const box = element.getBoundingClientRect();
          if (x >= box.x && x <= box.right && y >= box.y && y <= box.bottom) return element;
        }
        return port;
      },
    });
    const scope: ProofScope = { evaluate: async (fn, arg) => fn(arg) };
    const read = async (value = offset) => {
      offset = value;
      return readPresentationGeometry(scope, 'preview-pane', {
        paneSelector: '[data-preview-scrollport]',
        previewScroll: true,
      });
    };
    try {
      await run({
        read,
        scope,
        port,
        stage,
        surface,
        shell,
        video,
        control,
        setOffset: (value) => {
          offset = value;
        },
      });
    } finally {
      shell.remove();
      if (originalHit) Object.defineProperty(document, 'elementFromPoint', originalHit);
      else Reflect.deleteProperty(document, 'elementFromPoint');
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  }

  const playback = { focused: true, beforePaused: true, afterPaused: false, timeAdvanced: true };
  async function stepsFor(
    read: (offset?: number) => Promise<PresentationGeometry>,
    targets: number[]
  ): Promise<PreviewScrollStep[]> {
    const steps: PreviewScrollStep[] = [];
    let before = await read(0);
    for (const target of targets) {
      const after = await read(target);
      steps.push({ before, target, samples: [after, after, after, after], problems: [] });
      before = after;
    }
    return steps;
  }

  it('admits tall uncapped painting only with observed overlapping upper/lower slices and real playback', async () =>
    fixture(async ({ read }) => {
      const initial = await read();
      expect(initial.previewScroll!.localClips).toHaveLength(1);
      expect(initial.previewScroll!.outerClips).toHaveLength(1);
      expect(initial.previewScroll!.owner).toMatchObject({
        overflowY: 'auto',
        clientWidth: 600,
        scrollWidth: 600,
      });
      expect(previewScrollGeometryProblems(initial)).toEqual([]);
      // The generic fit predicate stays strict: this case's preview-only path is explicit.
      expect(geometryProblems(initial, { bound: 'scrollport' }).join(' ')).toContain(
        'exceeds the pane bottom'
      );
      const targets = previewScrollTargets(initial);
      expect(targets).toEqual([190, 305, 404]);
      expect(previewReachabilityProblems(initial, await stepsFor(read, targets), playback)).toEqual(
        []
      );
    }));

  it('rejects offset-zero/scrollHeight-only claims, incomplete coverage and blocked hit tests', async () =>
    fixture(async ({ read }) => {
      const initial = await read();
      expect(previewReachabilityProblems(initial, [], playback).join(' ')).toContain(
        'no actual scrolling'
      );
      const incomplete = await stepsFor(read, [305, 404]);
      expect(previewReachabilityProblems(initial, incomplete, playback).join(' ')).toContain(
        'continuous upper/lower'
      );
      const complete = await stepsFor(read, previewScrollTargets(initial));
      complete.forEach((step) =>
        step.samples.forEach((sample) => {
          sample.previewScroll!.visibleMediaHit = false;
        })
      );
      expect(previewReachabilityProblems(initial, complete, playback).join(' ')).toContain(
        'continuous upper/lower'
      );
    }));

  it('rejects no-op/wrong-target and scrollTop-only evidence with no document displacement', async () =>
    fixture(async ({ read }) => {
      const initial = await read();
      const after = await read(0);
      const step = {
        before: initial,
        target: 190,
        samples: [after, after, after, after],
        problems: [],
      };
      expect(previewReachabilityProblems(initial, [step], playback).join(' ')).toContain(
        'wrong-target/no-op'
      );
      after.previewScroll!.owner.scrollTop = 190;
      expect(previewReachabilityProblems(initial, [step], playback).join(' ')).toContain(
        'did not displace'
      );
    }));

  it('rejects local hidden-stage crop, while outer shell clips are treated as aperture bounds', async () =>
    fixture(async ({ read, stage, shell }) => {
      vi.mocked(stage.getBoundingClientRect).mockReturnValue(new DOMRect(120, 300, 560, 305));
      expect(previewScrollGeometryProblems(await read()).join(' ')).toContain(
        'clipped by a measured ancestor'
      );
      vi.mocked(stage.getBoundingClientRect).mockReturnValue(new DOMRect(120, 290, 560, 315));
      vi.mocked(shell.getBoundingClientRect).mockReturnValue(new DOMRect(100, 50, 600, 40));
      expect(previewScrollGeometryProblems(await read()).join(' ')).toContain(
        'no usable visible aperture'
      );
    }));

  it('rejects outer horizontal crop, narrow native-control aperture and invisible control destinations', async () =>
    fixture(async ({ read, shell }) => {
      vi.mocked(shell.getBoundingClientRect).mockReturnValue(new DOMRect(100, 50, 550, 250));
      expect(previewScrollGeometryProblems(await read()).join(' ')).toContain(
        'destination unreachable'
      );
      vi.mocked(shell.getBoundingClientRect).mockReturnValue(new DOMRect(100, 100, 600, 30));
      expect(previewScrollGeometryProblems(await read()).join(' ')).toContain(
        'native controls destination unreachable'
      );
      vi.mocked(shell.getBoundingClientRect).mockReturnValue(new DOMRect(100, 50, 600, 250));
      const initial = await read(0);
      const complete = await stepsFor(read, previewScrollTargets(initial));
      for (const step of complete)
        for (const sample of step.samples) {
          sample.previewScroll!.nativeDestination!.hit = false;
          sample.previewScroll!.authoringDestinations.forEach((destination) => {
            destination.hit = false;
          });
        }
      const problems = previewReachabilityProblems(initial, complete, playback).join(' ');
      expect(problems).toContain('native controls were not visibly reachable');
      expect(problems).toContain('Browse never became reachable');
      complete[0].samples = complete[0].samples.slice(0, 1);
      expect(previewReachabilityProblems(initial, complete, playback).join(' ')).toContain(
        'insufficient settled'
      );
    }));

  it('rejects insufficient range, inaccessible control destinations, horizontal overflow and hidden-only owner', async () =>
    fixture(async ({ read, port, control }) => {
      Object.defineProperty(port, 'scrollHeight', { value: 400, configurable: true });
      expect(previewScrollGeometryProblems(await read()).join(' ')).toContain(
        'destination unreachable'
      );
      Object.defineProperty(port, 'scrollHeight', { value: 800, configurable: true });
      vi.mocked(control.getBoundingClientRect).mockReturnValue(new DOMRect(120, 1000, 100, 44));
      expect(previewScrollGeometryProblems(await read()).join(' ')).toContain(
        'Browse destination unreachable'
      );
      Object.defineProperty(port, 'scrollWidth', { value: 620, configurable: true });
      expect(previewScrollGeometryProblems(await read()).join(' ')).toContain(
        'horizontal overflow'
      );
      port.style.overflowY = 'hidden';
      expect(previewScrollGeometryProblems(await read()).join(' ')).toContain(
        'interactive auto/scroll owner'
      );
    }));

  it.each(['scale(2)', 'matrix(1, 0, 0, 1, 1, 0)', 'scale(1,)'])(
    'rejects unsafe or malformed transform %s',
    async (transform) =>
      fixture(async ({ read, surface }) => {
        vi.mocked(window.getComputedStyle).mockRestore();
        const style = window.getComputedStyle.bind(window);
        vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => {
          const computed = style(element);
          if (element === surface)
            Object.defineProperty(computed, 'transform', { value: transform });
          return computed;
        });
        expect(previewScrollGeometryProblems(await read()).join(' ')).toContain(
          'nonidentity/unsupported transform'
        );
      })
  );

  it('rejects unknown ancestry, capped-media waiver, wrong projection/stage/zoom, and hidden controls', async () =>
    fixture(async ({ read, video }) => {
      const initial = await read();
      const mutated = { ...initial, mediaMaxHeightPx: 200 };
      expect(previewScrollGeometryProblems(mutated).join(' ')).toContain(
        'authored height owes the fit'
      );
      initial.previewScroll!.ancestryKnown = false;
      initial.previewScroll!.authoringStage = false;
      initial.previewScroll!.zoomPercent = '125%';
      initial.projection.presentationMediaHeight = 'fill';
      const problems = previewScrollGeometryProblems(initial).join(' ');
      expect(problems).toContain('unknown preview ancestry');
      expect(problems).toContain('edit stage at 100%');
      expect(problems).toContain('unauthored default');
      video.controls = false;
      expect(previewScrollGeometryProblems(await read()).join(' ')).toContain(
        'controls are hidden'
      );
      const complete = await stepsFor(read, [190, 305, 404]);
      expect(
        previewReachabilityProblems(await read(0), complete, { ...playback, focused: false }).join(
          ' '
        )
      ).toContain('genuine focused playback');
    }));

  it('reserves occluded docked chrome from frame coverage without exempting control reachability', async () =>
    fixture(async ({ read }) => {
      const initial = await read();
      initial.previewScroll!.mediaOccluders = [{ x: 100, y: 240, width: 600, height: 60 }];
      expect(previewScrollGeometryProblems(initial)).toEqual([]);
      expect(previewScrollTargets(initial)).toEqual([190, 295, 365, 404]);
      initial.previewScroll!.mediaOccluders = [{ x: 100, y: 160, width: 600, height: 60 }];
      expect(previewScrollGeometryProblems(initial).join(' ')).toContain(
        'no usable visible aperture'
      );
    }));

  it.each(['settled', 'no-op', 'wrong-target', 'oscillating', 'frozen-clock'] as const)(
    'bounded trusted-input scheduling handles %s',
    async (mode) =>
      fixture(async ({ scope, read, setOffset }) => {
        let clock = 1000;
        let frames = 0;
        let request = false;
        vi.spyOn(Date, 'now').mockImplementation(() => clock);
        vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
          frames++;
          if (mode !== 'frozen-clock') clock += 8;
          if (request)
            setOffset(
              mode === 'no-op' || mode === 'frozen-clock'
                ? 0
                : mode === 'wrong-target'
                  ? 180
                  : mode === 'oscillating'
                    ? frames % 4 < 2
                      ? 190
                      : 160
                    : 190
            );
          callback(clock);
          return frames;
        });
        await read(0);
        const input = vi.fn(async () => {
          request = true;
        });
        const result = await scrollPreviewUntilSettled(scope, 'preview-pane', 190, input, 200);
        expect(input).toHaveBeenCalledTimes(1);
        expect(frames).toBeLessThanOrEqual(240);
        if (mode === 'settled') {
          expect(result.problems).toEqual([]);
          expect(result.samples).toHaveLength(4);
          expect(result.samples.at(-1)!.previewScroll!.owner.scrollTop).toBe(190);
        } else expect(result.problems.join(' ')).toContain('did not converge');
      })
  );
});

// ── Seek-to-end endpoint provenance precondition ────────────────────────────
//
// The gate withholds the trailing endpoint allowance unless the element's own
// played set grew after the last seek settled. A browser case can only exercise
// that if the clip is in a very specific state first: interior covered, a strictly
// positive trailing gap, and that gap inside the allowance. Reached by real
// playback against a wall clock, so the state has to be asserted, not assumed.

function evidence(overrides: Partial<PlayedEvidence> = {}): PlayedEvidence {
  return {
    totalPlayedSeconds: 3.75,
    ranges: [[0, 3.75]],
    duration: 4,
    currentTime: 3.75,
    ended: false,
    nativePlayed: true,
    ...overrides,
  };
}

describe('trailing gap precondition', () => {
  it('accepts a genuinely played interior with a small positive trailing gap', () => {
    expect(trailingGapProblems(evidence(), 'near-end', { toleranceSeconds: 0.4 })).toEqual([]);
  });

  it('REJECTS the overshoot that would silently turn the case green', () => {
    // Played to the very end: the gate then releases on a natural end, so a
    // "the gate stayed shut" assertion would be testing nothing at all.
    const problems = trailingGapProblems(
      evidence({ ranges: [[0, 4]], totalPlayedSeconds: 4, currentTime: 4 }),
      'near-end',
      { toleranceSeconds: 0.4 }
    );
    expect(problems.join(' ')).toContain('effectively played');
  });

  it('rejects an element that already reported its natural end', () => {
    expect(
      trailingGapProblems(evidence({ ended: true }), 'near-end', { toleranceSeconds: 0.4 }).join(
        ' '
      )
    ).toContain('`ended`');
  });

  it('rejects a gap wider than the endpoint allowance, which shuts the gate anyway', () => {
    expect(
      trailingGapProblems(evidence({ ranges: [[0, 3.2]], totalPlayedSeconds: 3.2 }), 'near-end', {
        toleranceSeconds: 0.4,
      }).join(' ')
    ).toContain('beyond the 0.4s endpoint allowance');
  });

  it('rejects an interior gap, a late start, and a stubbed played set', () => {
    expect(
      trailingGapProblems(
        evidence({
          ranges: [
            [0, 1],
            [2, 3.75],
          ],
          totalPlayedSeconds: 2.75,
        }),
        'near-end',
        { toleranceSeconds: 0.4 }
      ).join(' ')
    ).toContain('exactly one contiguous range');
    expect(
      trailingGapProblems(evidence({ ranges: [[1, 3.75]], totalPlayedSeconds: 2.75 }), 'near-end', {
        toleranceSeconds: 0.4,
      }).join(' ')
    ).toContain('starts at 1s');
    expect(
      trailingGapProblems(evidence({ nativePlayed: false }), 'near-end', {
        toleranceSeconds: 0.4,
      }).join(' ')
    ).toContain('no native played set');
    expect(trailingGapProblems(null, 'near-end', { toleranceSeconds: 0.4 }).join(' ')).toContain(
      'no media element'
    );
  });
});
