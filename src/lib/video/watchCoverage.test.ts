import { describe, expect, it } from 'vitest';
import {
  WATCH_END_TOLERANCE_S,
  WATCH_MAX_SPANS_PER_NODE,
  applyWatchObservation,
  clipWatchSpans,
  coerceBackPolicy,
  coveredCs,
  decodeWatchCoverage,
  emptyWatchCoverage,
  encodeWatchCoverage,
  endObservationAllowed,
  endProvenancePlaybackObserved,
  endProvenanceSeekSettled,
  endProvenanceSeekStarted,
  fitWatchCoverage,
  initialEndProvenance,
  isWatchRequirement,
  mergeWatchSpans,
  resolveBackAllowed,
  resolveStoredWatchGate,
  satisfiesWatchRequirement,
  spansFromTimeRanges,
  trailingToleranceCs,
  uncoveredWatchGaps,
  unionWatchSpans,
  watchAttemptKey,
  watchEvidenceSupport,
  watchGateBlocks,
  watchRecordApplies,
  watchRequirementProblem,
  totalSpanCs,
  watchSourceKey,
  watchWindowCs,
  watchWindowEndOrigin,
  watchWindowWithOrigin,
  type TimeRangesLike,
  type WatchedCoverageV1,
} from './watchCoverage';

/** A browser-free TimeRanges stand-in. Ranges are given in seconds. */
function ranges(...pairs: [number, number][]): TimeRangesLike {
  return {
    length: pairs.length,
    start: (i) => pairs[i][0],
    end: (i) => pairs[i][1],
  };
}

const WINDOW_0_10 = { start: 0, end: 1000 };

describe('merge and union', () => {
  it('joins only overlapping or exactly contiguous intervals', () => {
    expect(
      mergeWatchSpans([
        [0, 100],
        [100, 200],
      ])
    ).toEqual([0, 200]);
    expect(
      mergeWatchSpans([
        [0, 100],
        [50, 150],
      ])
    ).toEqual([0, 150]);
    expect(
      mergeWatchSpans([
        [0, 100],
        [101, 200],
      ])
    ).toEqual([0, 100, 101, 200]);
  });

  it('never bridges a gap, however small — a one-centisecond hole survives', () => {
    // This is the case a 0.2 s "join tolerance" would silently fill.
    const merged = mergeWatchSpans([
      [0, 499],
      [500, 1000],
    ]);
    expect(merged).toEqual([0, 499, 500, 1000]);
    expect(satisfiesWatchRequirement(merged, WINDOW_0_10, true).satisfied).toBe(false);
    expect(satisfiesWatchRequirement(merged, WINDOW_0_10, true).shortfall).toBe('interior-gap');
  });

  it('rejects inverted, zero-length and non-integer intervals', () => {
    expect(mergeWatchSpans([[100, 100], [200, 150], [1.5, 9] as never])).toEqual([]);
  });

  it('union is idempotent, so re-reading played ranges cannot inflate coverage', () => {
    const once = unionWatchSpans([], [0, 500]);
    const twice = unionWatchSpans(once, [0, 500]);
    const thrice = unionWatchSpans(twice, [0, 500]);
    expect(once).toEqual([0, 500]);
    expect(thrice).toEqual([0, 500]);
  });

  it('union order does not matter', () => {
    expect(unionWatchSpans([600, 1000], [0, 300])).toEqual([0, 300, 600, 1000]);
  });
});

describe('window derivation', () => {
  it('rounds the start up and the end down, so the window never widens', () => {
    expect(watchWindowCs(1.234, 8.789, 20)).toEqual({ start: 124, end: 878 });
  });

  it('clamps the authored end to the real duration', () => {
    expect(watchWindowCs(0, 120, 30)).toEqual({ start: 0, end: 3000 });
  });

  it('is open when neither an authored end nor a duration is known', () => {
    expect(watchWindowCs(0, undefined, 0)).toEqual({ start: 0, end: null });
    expect(watchWindowCs(0, undefined, Number.NaN)).toEqual({ start: 0, end: null });
    expect(watchWindowCs(0, undefined, Number.POSITIVE_INFINITY)).toEqual({ start: 0, end: null });
  });

  it('absorbs float representation noise without expanding the window', () => {
    expect(watchWindowCs(0, 0.1 + 0.2, 10).end).toBe(30);
  });
});

describe('satisfaction is whole-window', () => {
  it('is satisfied by exact full coverage', () => {
    expect(satisfiesWatchRequirement([0, 1000], WINDOW_0_10, false).satisfied).toBe(true);
  });

  it('is not satisfied by 95% coverage — there is no fractional threshold', () => {
    // A 100-second window: 95% leaves 5 seconds unplayed, two orders of
    // magnitude beyond the fixed endpoint tolerance, which is the whole point
    // of refusing a percentage that grows with duration.
    const window = { start: 0, end: 10_000 };
    const result = satisfiesWatchRequirement([0, 9_500], window, true);
    expect(result.satisfied).toBe(false);
    expect(result.shortfall).toBe('trailing-gap');
    expect(result.covered / result.required).toBe(0.95);
  });

  it('rejects an interior gap outright, with no tolerance at all', () => {
    expect(satisfiesWatchRequirement([0, 400, 600, 1000], WINDOW_0_10, true).shortfall).toBe(
      'interior-gap'
    );
  });

  it('rejects a leading gap', () => {
    expect(satisfiesWatchRequirement([100, 1000], WINDOW_0_10, true).shortfall).toBe(
      'interior-gap'
    );
  });

  it('allows a trailing gap within the endpoint tolerance once the end was reached', () => {
    const tolerance = trailingToleranceCs(WINDOW_0_10);
    expect(tolerance).toBe(WATCH_END_TOLERANCE_S * 100);
    expect(satisfiesWatchRequirement([0, 1000 - tolerance], WINDOW_0_10, true).satisfied).toBe(
      true
    );
  });

  it('refuses the same trailing gap when the end was never reached', () => {
    const tolerance = trailingToleranceCs(WINDOW_0_10);
    expect(satisfiesWatchRequirement([0, 1000 - tolerance], WINDOW_0_10, false).satisfied).toBe(
      false
    );
  });

  it('refuses a trailing gap one centisecond over tolerance', () => {
    const tolerance = trailingToleranceCs(WINDOW_0_10);
    expect(satisfiesWatchRequirement([0, 1000 - tolerance - 1], WINDOW_0_10, true).shortfall).toBe(
      'trailing-gap'
    );
  });

  it('never satisfies an empty window: nothing played means nothing credited', () => {
    expect(satisfiesWatchRequirement([], WINDOW_0_10, true).shortfall).toBe('nothing-played');
    const short = { start: 0, end: 20 };
    expect(satisfiesWatchRequirement([], short, true).shortfall).toBe('nothing-played');
  });

  it('protects a short clip: the endpoint allowance shrinks with the window', () => {
    const short = { start: 0, end: 30 }; // 0.3 s
    expect(trailingToleranceCs(short)).toBe(3);
    // Barely touching the clip is not enough even with a reached-end observation.
    expect(satisfiesWatchRequirement([0, 1], short, true).satisfied).toBe(false);
    // Half the clip is NOT forgivable — a cap at half the window used to make it so.
    expect(satisfiesWatchRequirement([0, 15], short, true).satisfied).toBe(false);
    expect(satisfiesWatchRequirement([0, 27], short, true).satisfied).toBe(true);
    expect(satisfiesWatchRequirement([0, 27], short, false).satisfied).toBe(false);
  });

  it('a one-second window cannot be satisfied by playing half of it', () => {
    // REGRESSION (review F3): with the allowance capped at half the window, a
    // learner could play [0, 0.5], jump to the end, and be credited with the whole
    // clip. The allowance is now a tenth of a sub-5s window.
    const oneSecond = { start: 0, end: 100 };
    expect(trailingToleranceCs(oneSecond)).toBe(10);
    const halfPlayed = spansFromTimeRanges(ranges([0, 0.5]), oneSecond);
    expect(halfPlayed).toEqual([0, 50]);
    expect(satisfiesWatchRequirement(halfPlayed, oneSecond, true).shortfall).toBe('trailing-gap');
  });

  it('tolerance never grows with duration and holds the product constant above 5s', () => {
    expect(trailingToleranceCs({ start: 0, end: 500 })).toBe(50);
    expect(trailingToleranceCs({ start: 0, end: 1000 })).toBe(50);
    expect(trailingToleranceCs({ start: 0, end: 360_000 })).toBe(50);
  });

  it('seek-to-end then pause cannot satisfy the window', () => {
    // played reports only the last fraction of a second.
    const spans = spansFromTimeRanges(ranges([9.8, 10]), WINDOW_0_10);
    expect(spans).toEqual([980, 1000]);
    expect(satisfiesWatchRequirement(spans, WINDOW_0_10, true).shortfall).toBe('interior-gap');
  });

  it('reports an unknown window rather than passing it', () => {
    expect(satisfiesWatchRequirement([0, 1000], { start: 0, end: null }, true)).toEqual({
      satisfied: false,
      covered: 0,
      required: 0,
      shortfall: 'unknown-window',
    });
  });
});

describe('played-range reading', () => {
  it('rounds each reported range inward', () => {
    expect(spansFromTimeRanges(ranges([1.234, 5.678]), { start: 0, end: 1000 })).toEqual([
      124, 567,
    ]);
  });

  it('keeps a seek discontinuity as two ranges, exactly as the provider reports it', () => {
    const spans = spansFromTimeRanges(ranges([0, 2], [8, 10]), WINDOW_0_10);
    expect(spans).toEqual([0, 200, 800, 1000]);
    expect(satisfiesWatchRequirement(spans, WINDOW_0_10, true).shortfall).toBe('interior-gap');
  });

  it('repeated small forward seeks never accumulate into full coverage', () => {
    // Eight short plays with a jump after each: a per-sample step bound and a
    // wall-clock budget both admit this; played ranges do not.
    const pairs: [number, number][] = [];
    for (let i = 0; i < 8; i += 1) pairs.push([i * 1.25, i * 1.25 + 0.3]);
    const spans = spansFromTimeRanges(ranges(...pairs), WINDOW_0_10);
    expect(coveredCs(spans, WINDOW_0_10)).toBe(240);
    expect(satisfiesWatchRequirement(spans, WINDOW_0_10, true).satisfied).toBe(false);
  });

  it('ignores non-finite, inverted and throwing ranges', () => {
    const hostile: TimeRangesLike = {
      length: 4,
      start: (i) => [Number.NaN, 5, 2, 0][i],
      end: (i) => {
        if (i === 3) throw new Error('detached');
        return [1, 1, Number.POSITIVE_INFINITY, 1][i];
      },
    };
    expect(spansFromTimeRanges(hostile, WINDOW_0_10)).toEqual([]);
  });

  it('clips to the authored trim window and never outside it', () => {
    const window = { start: 200, end: 800 };
    expect(spansFromTimeRanges(ranges([0, 10]), window)).toEqual([200, 800]);
  });

  it('yields nothing while the window length is unknown', () => {
    expect(spansFromTimeRanges(ranges([0, 10]), { start: 0, end: null })).toEqual([]);
  });

  it('tolerates a missing or length-less ranges object', () => {
    expect(spansFromTimeRanges(null, WINDOW_0_10)).toEqual([]);
    expect(
      spansFromTimeRanges({ length: Number.NaN, start: () => 0, end: () => 1 }, WINDOW_0_10)
    ).toEqual([]);
  });
});

describe('gaps and clipping', () => {
  it('lists leading, interior and trailing gaps', () => {
    expect(uncoveredWatchGaps([200, 400, 600, 800], WINDOW_0_10)).toEqual([
      [0, 200],
      [400, 600],
      [800, 1000],
    ]);
  });

  it('clipping never extends an endpoint', () => {
    expect(clipWatchSpans([0, 2000], { start: 100, end: 900 })).toEqual([100, 900]);
  });
});

describe('provider support', () => {
  it('only native file playback can produce played-range evidence', () => {
    expect(watchEvidenceSupport('file')).toBe('native');
    expect(watchEvidenceSupport('youtube')).toBe('unsupported');
    expect(watchEvidenceSupport(null)).toBe('unsupported');
    expect(watchEvidenceSupport('vimeo')).toBe('unsupported');
  });

  it('every non-met gate state blocks, not just unmet', () => {
    expect(watchGateBlocks('unmet')).toBe(true);
    expect(watchGateBlocks('indeterminate')).toBe(true);
    expect(watchGateBlocks('unsupported')).toBe(true);
    expect(watchGateBlocks('invalid')).toBe(true);
    expect(watchGateBlocks('met')).toBe(false);
    expect(watchGateBlocks('absent')).toBe(false);
  });
});

describe('requirement shape', () => {
  it('accepts exactly { v: 1 } and nothing else', () => {
    expect(watchRequirementProblem({ v: 1 })).toBeNull();
    expect(isWatchRequirement({ v: 1 })).toBe(true);
    expect(watchRequirementProblem({ v: 2 })).toMatch(/v must be 1/);
    expect(watchRequirementProblem({ v: 1, minCoverage: 0.95 })).toMatch(/unknown key/);
    expect(watchRequirementProblem({ v: 1, onUnavailable: 'allow' })).toMatch(/unknown key/);
    expect(watchRequirementProblem([])).toMatch(/must be an object/);
    expect(watchRequirementProblem(undefined)).toBeNull();
  });
});

describe('source identity', () => {
  it('keys on the authored src, so an object URL swap keeps coverage', () => {
    const authored = 'asset:9f2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f809';
    expect(watchSourceKey(authored)).toBe(watchSourceKey(authored));
    expect(watchSourceKey(authored)).not.toBe(watchSourceKey(`${authored}x`));
  });

  it('distinguishes two different authored sources', () => {
    expect(watchSourceKey('/media/a.mp4')).not.toBe(watchSourceKey('/media/b.mp4'));
  });

  it('is stable for an empty or absent src', () => {
    expect(watchSourceKey(null)).toBe(watchSourceKey(''));
  });
});

describe('record applicability', () => {
  const record = { k: 'abcd1234', s: 0, e: 1000 };

  it('invalidates on a source change', () => {
    expect(watchRecordApplies(record, 'ffffffff', WINDOW_0_10)).toBe(false);
  });

  it('invalidates on a widened window — no phantom credit', () => {
    expect(watchRecordApplies(record, 'abcd1234', { start: 0, end: 1500 })).toBe(false);
  });

  it('survives a narrowed window', () => {
    expect(watchRecordApplies(record, 'abcd1234', { start: 0, end: 600 })).toBe(true);
  });

  it('invalidates on a moved start', () => {
    expect(watchRecordApplies(record, 'abcd1234', { start: 100, end: 1000 })).toBe(false);
  });
});

describe('observation folding', () => {
  const base = { nodeId: 'n1', sourceKey: watchSourceKey('/a.mp4'), window: WINDOW_0_10 };

  it('accrues and then becomes sticky met, collapsing the spans', () => {
    let coverage = emptyWatchCoverage('att');
    coverage = applyWatchObservation(coverage, {
      ...base,
      spans: [0, 400],
      reachedEnd: false,
    }).coverage;
    expect(coverage.n.n1.p).toEqual([0, 400]);

    const done = applyWatchObservation(coverage, { ...base, spans: [0, 1000], reachedEnd: true });
    expect(done.state).toBe('met');
    expect(done.coverage.n.n1).toBeUndefined();
    expect(done.coverage.m.n1).toEqual({ k: base.sourceKey, s: 0, e: 1000 });
  });

  it('once met it stays met within the attempt, even with no new evidence', () => {
    let coverage = emptyWatchCoverage('att');
    coverage = applyWatchObservation(coverage, {
      ...base,
      spans: [0, 1000],
      reachedEnd: true,
    }).coverage;
    const replay = applyWatchObservation(coverage, { ...base, spans: [], reachedEnd: false });
    expect(replay.state).toBe('met');
    expect(replay.changed).toBe(false);
  });

  it('a source replacement drops the sticky flag and re-gates', () => {
    let coverage = emptyWatchCoverage('att');
    coverage = applyWatchObservation(coverage, {
      ...base,
      spans: [0, 1000],
      reachedEnd: true,
    }).coverage;
    const swapped = applyWatchObservation(coverage, {
      ...base,
      sourceKey: watchSourceKey('/b.mp4'),
      spans: [],
      reachedEnd: false,
    });
    expect(swapped.state).toBe('unmet');
    expect(swapped.coverage.m.n1).toBeUndefined();
  });

  it('a widened trim window voids the sticky flag and keeps no phantom credit', () => {
    let coverage = emptyWatchCoverage('att');
    coverage = applyWatchObservation(coverage, {
      ...base,
      spans: [0, 1000],
      reachedEnd: true,
    }).coverage;
    const widened = applyWatchObservation(coverage, {
      ...base,
      window: { start: 0, end: 2000 },
      spans: [0, 1000],
      reachedEnd: true,
    });
    expect(widened.state).toBe('unmet');
    expect(widened.satisfaction.shortfall).toBe('trailing-gap');
  });

  it('a narrowed trim window is satisfied by the spans already played', () => {
    let coverage = emptyWatchCoverage('att');
    coverage = applyWatchObservation(coverage, {
      ...base,
      spans: [0, 600],
      reachedEnd: false,
    }).coverage;
    const narrowed = applyWatchObservation(coverage, {
      ...base,
      window: { start: 0, end: 600 },
      spans: [],
      reachedEnd: false,
    });
    expect(narrowed.state).toBe('met');
  });

  it('stores nothing while the window length is unknown and blocks', () => {
    const result = applyWatchObservation(emptyWatchCoverage('att'), {
      ...base,
      window: { start: 0, end: null },
      spans: [0, 500],
      reachedEnd: true,
    });
    expect(result.state).toBe('indeterminate');
    expect(result.coverage.n.n1).toBeUndefined();
    expect(result.changed).toBe(false);
  });
});

describe('window end provenance (repair B)', () => {
  it('calls an end AUTHORED only when it actually stops short of the file', () => {
    expect(watchWindowEndOrigin(1200, 60000)).toBe('authored');
    // A trim at or past the end of the file trims nothing, so the record it earns
    // is a genuine full-file completion and must keep resuming as one.
    expect(watchWindowEndOrigin(60000, 60000)).toBe('duration');
    expect(watchWindowEndOrigin(90000, 60000)).toBe('duration');
  });

  it('calls an absent end natural once a duration is known, ambiguous before', () => {
    expect(watchWindowEndOrigin(null, 60000)).toBe('duration');
    expect(watchWindowEndOrigin(null, null)).toBe('unknown');
    expect(watchWindowEndOrigin(0, 0)).toBe('unknown');
    expect(watchWindowEndOrigin(1200, null)).toBe('authored');
  });

  it('annotates the window without changing the window it already produced', () => {
    const plain = watchWindowCs(1.5, 12, 600);
    const annotated = watchWindowWithOrigin(1.5, 12, 600);
    expect(annotated.start).toBe(plain.start);
    expect(annotated.end).toBe(plain.end);
    expect(annotated.endOrigin).toBe('authored');
    expect(watchWindowWithOrigin(0, null, 600).endOrigin).toBe('duration');
  });

  it('records the provenance it was given, and records NOTHING when given none', () => {
    const sourceKey = watchSourceKey('/a.mp4');
    const observe = (window: ReturnType<typeof watchWindowCs>) =>
      applyWatchObservation(emptyWatchCoverage('att'), {
        nodeId: 'n1',
        sourceKey,
        window,
        spans: [0, 500],
        reachedEnd: false,
      }).coverage.n.n1;

    expect(observe(watchWindowWithOrigin(0, 10, 600)).t).toBe(true);
    expect(observe(watchWindowWithOrigin(0, null, 1000)).t).toBe(false);
    // Absent, not `false`: silence must never be read as "the whole file".
    expect(observe(watchWindowCs(0, 10, 600)).t).toBeUndefined();
  });

  it('stamps the met record with the same provenance when the requirement is satisfied', () => {
    const sourceKey = watchSourceKey('/a.mp4');
    const done = applyWatchObservation(emptyWatchCoverage('att'), {
      nodeId: 'n1',
      sourceKey,
      window: watchWindowWithOrigin(0, 10, 600),
      spans: [0, 1000],
      reachedEnd: true,
    });
    expect(done.state).toBe('met');
    expect(done.coverage.m.n1).toEqual({ k: sourceKey, s: 0, e: 1000, t: true });
  });
});

describe('end observation provenance (repair C)', () => {
  const playing = { seeking: false };

  it('allows an end observation on an untouched timeline', () => {
    expect(endObservationAllowed(initialEndProvenance(), playing)).toBe(true);
  });

  it('refuses while the element itself reports it is seeking', () => {
    expect(endObservationAllowed(initialEndProvenance(), { seeking: true })).toBe(false);
  });

  it('refuses after a seek until played ranges actually grow again', () => {
    // REGRESSION (receipt O1): `seeking -> seeked -> ended` is byte-for-byte the
    // event order of a genuine finish. Only the played range distinguishes them, so
    // the settle is held open until playback DEMONSTRABLY advances — not cleared by
    // the next generic timeupdate, and not by `play` firing on its own.
    let state = endProvenanceSeekStarted(initialEndProvenance());
    expect(endObservationAllowed(state, playing)).toBe(false);

    // The seeked handler's own accrual closes the pre-seek range; that is bookkeeping,
    // not progress, so the baseline is taken FROM it rather than clearing on it.
    state = endProvenanceSeekSettled(state, 900);
    expect(endObservationAllowed(state, playing)).toBe(false);

    // Re-reporting the same coverage is not progress either.
    state = endProvenancePlaybackObserved(state, 900, playing);
    expect(endObservationAllowed(state, playing)).toBe(false);

    // One centisecond of genuinely new played range is. That is the measurement
    // quantum, not a tolerance.
    state = endProvenancePlaybackObserved(state, 901, playing);
    expect(endObservationAllowed(state, playing)).toBe(true);
  });

  it('ignores progress reported while the element is still seeking', () => {
    let state = endProvenanceSeekSettled(endProvenanceSeekStarted(initialEndProvenance()), 100);
    state = endProvenancePlaybackObserved(state, 5000, { seeking: true });
    expect(endObservationAllowed(state, playing)).toBe(false);
  });

  it('never re-arms itself: a second seek blocks again', () => {
    let state = endProvenancePlaybackObserved(
      endProvenanceSeekSettled(endProvenanceSeekStarted(initialEndProvenance()), 100),
      200,
      playing
    );
    expect(endObservationAllowed(state, playing)).toBe(true);
    state = endProvenanceSeekStarted(state);
    expect(endObservationAllowed(state, playing)).toBe(false);
  });

  it('does not block a rewind-and-replay once the replay actually plays', () => {
    // Rewinding to 0 and watching the tail again is legitimate: the replay adds no
    // new coverage of ground already played, so the baseline is taken at the seek
    // and any advance past it releases the observation.
    let state = endProvenanceSeekStarted(initialEndProvenance());
    state = endProvenanceSeekSettled(state, 1000);
    state = endProvenancePlaybackObserved(state, 1000, playing);
    expect(endObservationAllowed(state, playing)).toBe(false);
    state = endProvenancePlaybackObserved(state, 1004, playing);
    expect(endObservationAllowed(state, playing)).toBe(true);
  });

  it('measures progress as total played centiseconds, gaps included', () => {
    expect(totalSpanCs([])).toBe(0);
    expect(totalSpanCs([0, 400])).toBe(400);
    expect(totalSpanCs([0, 400, 600, 1000])).toBe(800);
  });
});

describe('stored gate resolution without a live provider', () => {
  const key = watchSourceKey('/a.mp4');
  const met = (record: {
    k: string;
    s: number;
    e: number | null;
    t?: boolean;
  }): WatchedCoverageV1 => ({
    v: 1,
    a: 'att',
    n: {},
    m: { n1: record },
  });

  it('an applicable sticky flag resumes as met', () => {
    expect(resolveStoredWatchGate(met({ k: key, s: 0, e: 1000 }), 'n1', key, WINDOW_0_10)).toBe(
      'met'
    );
  });

  it('absent evidence is indeterminate, which blocks — never unlocked', () => {
    expect(resolveStoredWatchGate(null, 'n1', 'abcd1234', WINDOW_0_10)).toBe('indeterminate');
    expect(resolveStoredWatchGate(emptyWatchCoverage('att'), 'n1', 'abcd1234', WINDOW_0_10)).toBe(
      'indeterminate'
    );
  });

  it('unsatisfied spans alone do not resume as met', () => {
    const coverage: WatchedCoverageV1 = {
      v: 1,
      a: 'att',
      n: { n1: { k: key, s: 0, e: 1000, p: [0, 990], r: false } },
      m: {},
    };
    expect(resolveStoredWatchGate(coverage, 'n1', key, WINDOW_0_10)).toBe('indeterminate');
  });

  it('answers an UNTRIMMED Scene, whose window end is the unchanged source duration', () => {
    // REGRESSION (review F4/F2): before a provider reports, an untrimmed Scene has
    // no authored end at all. Refusing to answer there left the common case — a
    // whole uploaded MP4 — re-blocked on every revisit and permanently blocked when
    // the media failed to load, even though the requirement was already satisfied.
    //
    // RE-SPEC (repair B): the record must now SAY its end was the file's own length
    // (`t: false`). The number alone cannot: a trimmed end and a natural end are the
    // same integer. Every live observation states this, so the F4/F2 case is intact.
    const open = { start: 0, end: null };
    expect(resolveStoredWatchGate(met({ k: key, s: 0, e: 1200, t: false }), 'n1', key, open)).toBe(
      'met'
    );
  });

  it('refuses a TRIMMED record once the author removes the trim mid-attempt', () => {
    // REGRESSION (repair B / receipt O2): credit earned on a 12s window of a 10min
    // file must not silently become credit for the whole file the moment the author
    // deletes the trim. The record's end (1200) still "covers" an open window
    // numerically, which is precisely why the comparison cannot be numeric alone.
    const open = { start: 0, end: null };
    expect(resolveStoredWatchGate(met({ k: key, s: 0, e: 1200, t: true }), 'n1', key, open)).toBe(
      'indeterminate'
    );
  });

  it('refuses an ambiguous record against an open window, and says so explicitly', () => {
    // A record written before provenance existed is not evidence of a natural end.
    // This is the pre-metadata answer only: an in-flight attempt that was genuinely
    // complete is re-credited by the first live observation through the live path.
    const open = { start: 0, end: null };
    expect(resolveStoredWatchGate(met({ k: key, s: 0, e: 1200 }), 'n1', key, open)).toBe(
      'indeterminate'
    );
  });

  it('ignores provenance while a trim is still authored, in both directions', () => {
    // Provenance only decides the open-window question. With an authored end present
    // the upper-bound comparison is sound on its own, so a trimmed record still
    // resumes and still refuses a widened trim.
    expect(
      resolveStoredWatchGate(met({ k: key, s: 0, e: 1000, t: true }), 'n1', key, WINDOW_0_10)
    ).toBe('met');
    expect(
      resolveStoredWatchGate(met({ k: key, s: 0, e: 1000, t: true }), 'n1', key, {
        start: 0,
        end: 600,
      })
    ).toBe('met');
    expect(
      resolveStoredWatchGate(met({ k: key, s: 0, e: 1000, t: false }), 'n1', key, {
        start: 0,
        end: 1500,
      })
    ).toBe('indeterminate');
  });

  it('refuses a replaced source however the record states its end', () => {
    const open = { start: 0, end: null };
    expect(
      resolveStoredWatchGate(met({ k: key, s: 0, e: 1200, t: false }), 'n1', 'ffffffff', open)
    ).toBe('indeterminate');
  });

  it('refuses an authored end BEYOND what the record covers', () => {
    const widened = { start: 0, end: 1500 };
    expect(resolveStoredWatchGate(met({ k: key, s: 0, e: 1000 }), 'n1', key, widened)).toBe(
      'indeterminate'
    );
  });

  it('accepts a narrowed authored end, which needs no new playback', () => {
    expect(
      resolveStoredWatchGate(met({ k: key, s: 0, e: 1000 }), 'n1', key, { start: 0, end: 600 })
    ).toBe('met');
  });

  it('refuses a moved start, a replaced source, and a record with no end', () => {
    expect(
      resolveStoredWatchGate(met({ k: key, s: 0, e: 1000 }), 'n1', key, { start: 100, end: 1000 })
    ).toBe('indeterminate');
    expect(
      resolveStoredWatchGate(met({ k: key, s: 0, e: 1000 }), 'n1', 'ffffffff', WINDOW_0_10)
    ).toBe('indeterminate');
    expect(resolveStoredWatchGate(met({ k: key, s: 0, e: null }), 'n1', key, WINDOW_0_10)).toBe(
      'indeterminate'
    );
  });

  it('never answers for a different Scene', () => {
    expect(resolveStoredWatchGate(met({ k: key, s: 0, e: 1000 }), 'n2', key, WINDOW_0_10)).toBe(
      'indeterminate'
    );
  });
});

describe('attempt key', () => {
  it('is a consistency cross-check only — identical clock reads collide', () => {
    const created = '2026-10-06T00:00:00.000Z';
    expect(watchAttemptKey(created, 42)).toBe(watchAttemptKey(created, 42));
    expect(watchAttemptKey(created, 42)).not.toBe(watchAttemptKey(created, 43));
  });
});

// ── Codec ───────────────────────────────────────────────────────────────────

const NODE_IDS = ['start', 'video-a', 'video-b', 'end'];
const indexOf = (id: string) => NODE_IDS.indexOf(id);
const idAt = (index: number) => NODE_IDS[index] ?? null;

function sample(): WatchedCoverageV1 {
  return {
    v: 1,
    a: 'deadbeef',
    // Both provenance values appear so the round-trip exercises the trim bit set
    // AND clear, in a node record and in a met record (repair B).
    n: { 'video-b': { k: '0a1b2c3d', s: 0, e: 1200, p: [0, 300, 500, 900], r: false, t: true } },
    m: { 'video-a': { k: '1f2e3d4c', s: 0, e: 1000, t: false } },
  };
}

describe('compact codec', () => {
  it('round-trips a mixed coverage record', () => {
    const encoded = encodeWatchCoverage(sample(), indexOf);
    expect(encoded).not.toBeNull();
    const decoded = decodeWatchCoverage(encoded, idAt);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.dropped).toBe(0);
    expect(decoded.coverage).toEqual(sample());
  });

  it('normalizes an unstated provenance to the conservative value, never to "natural"', () => {
    // REGRESSION (repair B): the envelope has one bit, so "unknown" has to collapse
    // onto one of the two stated values on the way through SCORM suspend data. It
    // collapses onto TRIMMED, which blocks, rather than onto natural, which would
    // hand a trimmed record credit for the whole file after one save/restore cycle.
    const unstated: WatchedCoverageV1 = {
      v: 1,
      a: 'deadbeef',
      n: {},
      m: { 'video-a': { k: '1f2e3d4c', s: 0, e: 1000 } },
    };
    const decoded = decodeWatchCoverage(encodeWatchCoverage(unstated, indexOf), idAt);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.coverage.m['video-a'].t).toBe(true);
    expect(
      resolveStoredWatchGate(decoded.coverage, 'video-a', '1f2e3d4c', { start: 0, end: null })
    ).toBe('indeterminate');
  });

  it('reads the older envelope as stating nothing rather than as a natural end', () => {
    // `1~` predates provenance. Its records must come back ambiguous — not natural —
    // so a pre-upgrade attempt cannot be promoted into untrimmed credit on restore.
    const decoded = decodeWatchCoverage('1~deadbeef~1,0a1b2c3d,0,1000,1', idAt);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.coverage.m['video-a'].t).toBeUndefined();
    expect(
      resolveStoredWatchGate(decoded.coverage, 'video-a', '0a1b2c3d', { start: 0, end: null })
    ).toBe('indeterminate');
    // …and still resumes normally while the trim it was earned under is in force.
    expect(
      resolveStoredWatchGate(decoded.coverage, 'video-a', '0a1b2c3d', { start: 0, end: 1000 })
    ).toBe('met');
  });

  it('refuses the trim bit in the older envelope, which could not have set it', () => {
    const decoded = decodeWatchCoverage('1~deadbeef~1,0a1b2c3d,0,1000,5', idAt);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.dropped).toBe(1);
    expect(decoded.coverage.m).toEqual({});
  });

  it('carries provenance through the overflow ladder', () => {
    const decoded = decodeWatchCoverage(
      fitWatchCoverage(sample(), indexOf, 4096, 'video-b', () => 0).watch,
      idAt
    );
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.coverage.m['video-a'].t).toBe(false);
    expect(decoded.coverage.n['video-b'].t).toBe(true);
  });

  it('emits pure ASCII', () => {
    const encoded = encodeWatchCoverage(sample(), indexOf) ?? '';
    expect([...encoded].every((char) => char.charCodeAt(0) <= 0x7f)).toBe(true);
  });

  it('is null for empty coverage, so an unaffected scenario encodes nothing', () => {
    expect(encodeWatchCoverage(emptyWatchCoverage('x'), indexOf)).toBeNull();
    expect(encodeWatchCoverage(null, indexOf)).toBeNull();
  });

  it('skips a record that carries no evidence at all', () => {
    const coverage: WatchedCoverageV1 = {
      v: 1,
      a: 'abcd',
      n: { 'video-a': { k: '0a1b2c3d', s: 0, e: 1000, p: [], r: false } },
      m: {},
    };
    expect(encodeWatchCoverage(coverage, indexOf)).toBeNull();
  });

  it('drops an entry whose node is gone from the scenario', () => {
    const encoded = encodeWatchCoverage(sample(), (id) => (id === 'video-a' ? -1 : indexOf(id)));
    const decoded = decodeWatchCoverage(encoded, idAt);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.coverage.m).toEqual({});
    expect(Object.keys(decoded.coverage.n)).toEqual(['video-b']);
  });

  it('a stale node index out of bounds is discarded, not fatal', () => {
    const decoded = decodeWatchCoverage('1~deadbeef~99,0a1b2c3d,0,1000,1', idAt);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.dropped).toBe(1);
    expect(decoded.coverage.m).toEqual({});
  });

  it('discards a duplicate node entry', () => {
    const decoded = decodeWatchCoverage('1~deadbeef~1,0a1b2c3d,0,1000,1!1,0a1b2c3d,0,1000,1', idAt);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.dropped).toBe(1);
    expect(Object.keys(decoded.coverage.m)).toEqual(['video-a']);
  });

  it.each([
    ['', 'absent'],
    ['2~deadbeef~1,0a1b2c3d,0,1000,1', 'malformed'],
    ['1~~1,0a1b2c3d,0,1000,1', 'malformed'],
    ['1~ZZZZ~1,0a1b2c3d,0,1000,1', 'malformed'],
    ['1~deadbeef~', 'malformed'],
  ])('refuses a malformed envelope %j', (input, reason) => {
    const decoded = decodeWatchCoverage(input, idAt);
    expect(decoded.ok).toBe(false);
    if (decoded.ok) return;
    expect(decoded.reason).toBe(reason);
  });

  it.each([
    '1,0a1b2c3d,0,1000',
    '1,0a1b2c3d,0,1000,1,0-10',
    '1,ZZZZZZZZ,0,1000,0,0-10',
    '1,0a1b2c3d,-5,1000,0,0-10',
    '1,0a1b2c3d,1000,500,0,0-10',
    '1,0a1b2c3d,0,1000,9,0-10',
    '1,0a1b2c3d,0,1000,0,0-2000',
    '1,0a1b2c3d,0,1000,0,',
    '1,0a1b2c3d,0,1000,0,0-0',
    '1,0a1b2c3d,0,99999999999,0,0-10',
  ])('discards a hostile entry %j without failing the decode', (entry) => {
    const decoded = decodeWatchCoverage(`1~deadbeef~${entry}`, idAt);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.dropped).toBe(1);
    expect(decoded.coverage.n).toEqual({});
    expect(decoded.coverage.m).toEqual({});
  });

  it('refuses more spans than the per-node ceiling', () => {
    const pairs = Array.from({ length: WATCH_MAX_SPANS_PER_NODE + 1 }, () => '1-1').join('+');
    const decoded = decodeWatchCoverage(`1~deadbeef~1,0a1b2c3d,0,100000,0,${pairs}`, idAt);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.dropped).toBe(1);
  });

  it('a decoded record can never satisfy more than what it encodes', () => {
    const decoded = decodeWatchCoverage('1~deadbeef~1,0a1b2c3d,0,1000,2,0-400+200-400', idAt);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    const record = decoded.coverage.n['video-a'];
    expect(record.p).toEqual([0, 400, 600, 1000]);
    expect(satisfiesWatchRequirement(record.p, { start: 0, end: 1000 }, record.r).satisfied).toBe(
      false
    );
  });
});

describe('overflow ladder', () => {
  const distance = (id: string) => (id === 'video-b' ? 5 : 1);

  function big(): WatchedCoverageV1 {
    const spans: number[] = [];
    for (let i = 0; i < 40; i += 1) spans.push(i * 50, i * 50 + 20);
    return {
      v: 1,
      a: 'deadbeef',
      n: {
        'video-a': { k: '0a1b2c3d', s: 0, e: 4000, p: spans, r: false },
        'video-b': { k: '0a1b2c3e', s: 0, e: 4000, p: spans, r: false },
      },
      m: { end: { k: '0a1b2c3f', s: 0, e: 1000 } },
    };
  }

  it('passes the full string through when it fits', () => {
    const result = fitWatchCoverage(sample(), indexOf, 4096, 'video-b', distance);
    expect(result.step).toBe('none');
    expect(result.warnReplayMayBeNeeded).toBe(false);
  });

  it('drops the furthest unsatisfied Scene first and keeps the current one', () => {
    const result = fitWatchCoverage(big(), indexOf, 300, 'video-a', distance);
    expect(result.step).toBe('dropped-distant');
    expect(result.warnReplayMayBeNeeded).toBe(true);
    const decoded = decodeWatchCoverage(result.watch, idAt);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(Object.keys(decoded.coverage.n)).toEqual(['video-a']);
    expect(Object.keys(decoded.coverage.m)).toEqual(['end']);
  });

  it('keeps the sticky met flags to the last rung', () => {
    const result = fitWatchCoverage(big(), indexOf, 40, 'video-a', distance);
    expect(result.step).toBe('dropped-all');
    const decoded = decodeWatchCoverage(result.watch, idAt);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.coverage.n).toEqual({});
    expect(Object.keys(decoded.coverage.m)).toEqual(['end']);
  });

  it('gives up rather than invent coverage when even the flags do not fit', () => {
    const result = fitWatchCoverage(big(), indexOf, 5, 'video-a', distance);
    expect(result.watch).toBeNull();
    expect(result.warnReplayMayBeNeeded).toBe(true);
  });

  it('every rung is monotone: a surviving record is never widened or merged', () => {
    for (const budget of [4096, 400, 300, 200, 120, 60, 40, 20, 5]) {
      const result = fitWatchCoverage(big(), indexOf, budget, 'video-a', distance);
      if (!result.watch) continue;
      expect(result.watch.length).toBeLessThanOrEqual(budget);
      const decoded = decodeWatchCoverage(result.watch, idAt);
      expect(decoded.ok).toBe(true);
      if (!decoded.ok) continue;
      for (const [nodeId, record] of Object.entries(decoded.coverage.n)) {
        expect(record.p).toEqual(big().n[nodeId].p);
      }
      for (const nodeId of Object.keys(decoded.coverage.m)) {
        expect(big().m[nodeId]).toBeDefined();
      }
    }
  });
});

describe('back policy resolution', () => {
  it('defaults to allowed, so every pre-existing scenario is unchanged', () => {
    expect(resolveBackAllowed(undefined, undefined)).toBe(true);
    expect(resolveBackAllowed('inherit', undefined)).toBe(true);
  });

  it('a Scene policy beats the Scenario setting in both directions', () => {
    expect(resolveBackAllowed('allow', false)).toBe(true);
    expect(resolveBackAllowed('deny', true)).toBe(false);
  });

  it('inherits the Scenario denial', () => {
    expect(resolveBackAllowed('inherit', false)).toBe(false);
    expect(resolveBackAllowed(undefined, false)).toBe(false);
  });

  it('coerces an unrecognized literal to absent rather than to a denial', () => {
    expect(coerceBackPolicy('nope')).toBeUndefined();
    expect(coerceBackPolicy(null)).toBeUndefined();
    expect(coerceBackPolicy('deny')).toBe('deny');
  });
});
