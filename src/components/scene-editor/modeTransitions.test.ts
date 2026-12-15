/**
 * Mode-transition conversion engine — the "what converts to what" oracle+layer.
 *
 * Contract under test (dd owner intent 2026-07-08, modeTransitions.ts header):
 *   • transitionFor resolution order: explicit TRANSITIONS entry → else
 *     fit ⇒ 'lossless' → else 'blocked' with the fit oracle's honest reason;
 *   • video→decision is a data-PRESERVING 'convert' with an honest describe
 *     (the B2 asymmetry fix: area hotspots aren't inputs — they degrade to
 *     buttons, nothing deleted);
 *   • a truly unfittable pair falls through to 'blocked' carrying modeFit's
 *     reason (the engine never weakens the oracle);
 *   • the video→decision→video round-trip preserves every output + region
 *     (reversibility beats cleverness — the whole point of a `{}` convert).
 */
import { describe, it, expect } from 'vitest';
import type { Scenario, ScenarioNode, ScenarioEdge, Output } from '@/types/scenario';
import { getNodeOutputs } from '@/types/scenario';
import { regionsFor } from '@/lib/video/videoScene';
import { transitionFor } from './modeTransitions';

function node(data: Partial<ScenarioNode['data']> = {}, id = 'n1'): ScenarioNode {
  return {
    id,
    type: 'node',
    position: { x: 0, y: 0 },
    data: { title: 'Scene', content: '', ...data },
  };
}

function scenarioWith(nodes: ScenarioNode[], edges: ScenarioEdge[] = []): Scenario {
  return {
    id: 'scn',
    version: '2',
    meta: { title: 'T', created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z' },
    startNodeId: nodes[0]?.id,
    nodes,
    edges,
  };
}

/** An `area` output carrying a valid region (a video hotspot). */
function regionOutput(id: string, order: number): Output {
  return {
    id,
    type: 'area',
    label: `Region ${order + 1}`,
    order,
    presentations: {
      video: {
        v: 1,
        geometry: { kind: 'rect', x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
        start: 1,
        end: 5,
      },
    },
  };
}

/** A guard edge from `src` — a per-path filter condition. */
function guardEdge(id: string, source: string): ScenarioEdge {
  return {
    id,
    source,
    target: 't',
    data: { logic: { guard: { type: 'lit', value: true } as never } },
  } as ScenarioEdge;
}

describe('Image transitions', () => {
  const imageOutput = {
    id: 'image-region',
    type: 'button' as const,
    label: 'Inspect',
    presentations: {
      image: {
        v: 2 as const,
        geometry: { kind: 'rect' as const, x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
      },
    },
  };

  it('preserves Image geometry as ordinary choices outside Image mode', () => {
    const n = node({ sceneMode: 'image', outputs: [imageOutput] });
    const scn = scenarioWith([n]);
    const t = transitionFor('image', 'decision', n, scn);
    expect(t.kind).toBe('convert');
    expect(t.convert?.(n, scn)).toEqual({});
    expect(t.describe(n, scn)).toContain('1 image region');
  });

  it('gives explicit Image↔Video incompatibility notices without converting geometry', () => {
    const n = node({
      sceneMode: 'image',
      image: {
        v: 1,
        src: `asset:sha256-${'a'.repeat(64)}`,
        accessibility: { kind: 'decorative' },
      },
      outputs: [imageOutput],
    });
    const scn = scenarioWith([n]);
    const intoVideo = transitionFor('image', 'video', n, scn);
    expect(intoVideo.kind).toBe('convert');
    expect(intoVideo.describe(n, scn)).toMatch(/incompatible spatial and temporal/i);
    expect(intoVideo.convert?.(n, scn)).toEqual({});
    const videoModeNode: ScenarioNode = {
      ...n,
      data: { ...n.data, ...intoVideo.convert?.(n, scn), sceneMode: 'video' },
    };
    expect(videoModeNode.data.image).toEqual(n.data.image);
    expect(getNodeOutputs(videoModeNode)).toEqual([imageOutput]);
    expect(regionsFor(videoModeNode).size).toBe(0);

    const videoOutput = regionOutput('v', 0);
    const videoNode = node({
      sceneMode: 'video',
      video: { src: 'https://youtu.be/aaaaaaaaaaa' },
      outputs: [videoOutput],
    });
    const videoScenario = scenarioWith([videoNode]);
    const intoImage = transitionFor('video', 'image', videoNode, videoScenario);
    expect(intoImage.kind).toBe('convert');
    expect(intoImage.describe(videoNode, videoScenario)).toMatch(
      /incompatible spatial and temporal/i
    );
    expect(intoImage.convert?.(videoNode, videoScenario)).toEqual({});
    const imageModeNode: ScenarioNode = {
      ...videoNode,
      data: {
        ...videoNode.data,
        ...intoImage.convert?.(videoNode, videoScenario),
        sceneMode: 'image',
      },
    };
    expect(imageModeNode.data.video).toEqual(videoNode.data.video);
    expect(getNodeOutputs(imageModeNode)).toEqual([videoOutput]);
    expect(imageModeNode.data.outputs?.[0].presentations?.image).toBeUndefined();
  });

  it('round-trips Image through Decision without changing inactive config, presentations, or wiring', () => {
    const n = node({
      sceneMode: 'image',
      image: {
        v: 1,
        src: `asset:sha256-${'b'.repeat(64)}`,
        accessibility: { kind: 'described', description: 'A rack' },
      },
      outputs: [imageOutput],
    });
    const edges = [
      { id: 'image-edge', source: n.id, sourceHandle: imageOutput.id, target: 'target' },
    ];
    const scn = scenarioWith([n, node({}, 'target')], edges);
    const forward = transitionFor('image', 'decision', n, scn);
    const decisionNode: ScenarioNode = {
      ...n,
      data: { ...n.data, ...forward.convert?.(n, scn), sceneMode: 'decision' },
    };
    expect(decisionNode.data.image).toEqual(n.data.image);
    expect(getNodeOutputs(decisionNode)).toEqual([imageOutput]);
    expect(scn.edges).toEqual(edges);

    const back = transitionFor(
      'decision',
      'image',
      decisionNode,
      scenarioWith([decisionNode], edges)
    );
    expect(back.kind).toBe('lossless');
    const restored: ScenarioNode = {
      ...decisionNode,
      data: { ...decisionNode.data, sceneMode: 'image' },
    };
    expect(restored.data.image).toEqual(n.data.image);
    expect(getNodeOutputs(restored)).toEqual([imageOutput]);
  });
});

describe('transitionFor — resolution order', () => {
  it('an explicit TRANSITIONS entry overrides the fit-based default (video→decision)', () => {
    // Decision would normally REJECT area outputs (mislabels them "input"); the
    // explicit entry wins and yields a convert.
    const n = node({
      video: { src: 'https://youtu.be/aaaaaaaaaaa' },
      outputs: [regionOutput('r1', 0)],
    });
    const scn = scenarioWith([n]);
    expect(transitionFor('video', 'decision', n, scn).kind).toBe('convert');
  });

  it('no entry + a fitting target ⇒ lossless (decision→custom, and decision→video)', () => {
    const n = node({ outputs: [{ id: 'c1', type: 'button', label: 'Go', order: 0 }] });
    const scn = scenarioWith([n]);
    expect(transitionFor('decision', 'custom', n, scn).kind).toBe('lossless');
    // Video tolerates plain button route affordances → fits → lossless.
    expect(transitionFor('decision', 'video', n, scn).kind).toBe('lossless');
  });

  it('no entry + an unfittable target ⇒ blocked with the fit oracle’s reason', () => {
    // A captured-input output makes Slides unfittable; no table entry rescues it.
    const n = node({ outputs: [{ id: 'i1', type: 'text', label: 'Name', order: 0 }] });
    const scn = scenarioWith([n]);
    const t = transitionFor('custom', 'slides', n, scn);
    expect(t.kind).toBe('blocked');
    // The reason is the oracle's honest, Scene-vocab text — not empty.
    expect(t.describe(n, scn).toLowerCase()).toContain('input');
  });
});

describe('video→decision — a data-preserving convert with an honest describe', () => {
  it('describe names the region count and promises nothing is deleted / restorable', () => {
    const n = node({
      video: { src: 'https://youtu.be/aaaaaaaaaaa' },
      outputs: [regionOutput('r1', 0), regionOutput('r2', 1)],
    });
    const scn = scenarioWith([n]);
    const t = transitionFor('video', 'decision', n, scn);
    expect(t.kind).toBe('convert');
    const text = t.describe(n, scn);
    expect(text).toContain('2 video regions');
    expect(text.toLowerCase()).toContain('ordinary choices');
    expect(text.toLowerCase()).toContain('nothing is deleted');
    expect(text.toLowerCase()).toContain('switching back');
  });

  it('exposes a structured diff colocated with the conversion behavior', () => {
    const n = node({
      video: { src: 'https://youtu.be/aaaaaaaaaaa' },
      outputs: [regionOutput('r1', 0), regionOutput('r2', 1)],
    });
    const scn = scenarioWith([n]);
    const t = transitionFor('video', 'decision', n, scn);
    expect(t.kind).toBe('convert');
    if (t.kind !== 'convert') throw new Error('expected conversion');
    const diff = t.diff(n, scn);
    expect(diff.keeps.join(' ').toLowerCase()).toContain('2 video regions');
    expect(diff.keeps.join(' ').toLowerCase()).toContain('wiring');
    expect(diff.hides.join(' ').toLowerCase()).toContain('video playback');
    expect(diff.hides.join(' ').toLowerCase()).toContain('ordinary choices');
    // The video data is stored and restored on switching back: nothing is removed.
    expect(diff.removes).toEqual([]);
    expect(t.describe(n, scn)).toContain('Hides (restored if you switch back):');
    expect(t.describe(n, scn)).not.toContain('Removes:');
  });

  it('the convert patch is empty — a pure mode switch, no data mutation', () => {
    const n = node({
      video: { src: 'https://youtu.be/aaaaaaaaaaa' },
      outputs: [regionOutput('r1', 0)],
    });
    const scn = scenarioWith([n]);
    const t = transitionFor('video', 'decision', n, scn);
    expect(t.convert?.(n, scn)).toEqual({});
  });

  it('singular copy for exactly one region', () => {
    const n = node({
      video: { src: 'https://youtu.be/aaaaaaaaaaa' },
      outputs: [regionOutput('r1', 0)],
    });
    const scn = scenarioWith([n]);
    expect(transitionFor('video', 'decision', n, scn).describe(n, scn)).toContain('1 video region');
  });
});

describe('video→decision→video round-trip preserves all outputs + regions', () => {
  it('applying the convert patch + sceneMode leaves every output and region intact', () => {
    const outputs = [regionOutput('r1', 0), regionOutput('r2', 1)];
    const n = node({ video: { src: 'https://youtu.be/aaaaaaaaaaa' }, outputs });
    const scn = scenarioWith([n]);

    // Forward: video → decision. The engine's convert patch + the mode write.
    const fwd = transitionFor('video', 'decision', n, scn);
    const patch = fwd.convert!(n, scn);
    const decisionNode: ScenarioNode = {
      ...n,
      data: { ...n.data, ...patch, sceneMode: 'decision' },
    };

    // Nothing deleted: outputs identical, regions still parse, video retained.
    expect(getNodeOutputs(decisionNode)).toEqual(outputs);
    expect([...regionsFor(decisionNode).keys()]).toEqual(['r1', 'r2']);
    expect(decisionNode.data.video).toEqual(n.data.video);

    // Back: decision → video is lossless (video tolerates area affordances).
    const back = transitionFor('decision', 'video', decisionNode, scenarioWith([decisionNode]));
    expect(back.kind).toBe('lossless');
    const videoNode: ScenarioNode = {
      ...decisionNode,
      data: { ...decisionNode.data, sceneMode: 'video' },
    };
    expect(getNodeOutputs(videoNode)).toEqual(outputs);
    expect([...regionsFor(videoNode).keys()]).toEqual(['r1', 'r2']);
  });
});

describe('custom→decision — relax the guard-ONLY block', () => {
  it('guards are the sole blocker ⇒ convert that keeps the filter conditions', () => {
    const n = node({ outputs: [{ id: 'c1', type: 'button', label: 'Go', order: 0 }] });
    const scn = scenarioWith([n], [guardEdge('e1', 'n1')]);
    const t = transitionFor('custom', 'decision', n, scn);
    expect(t.kind).toBe('convert');
    expect(t.describe(n, scn).toLowerCase()).toContain('filter condition');
    expect(t.convert?.(n, scn)).toEqual({});
  });

  it('an input output (not just a guard) blocks — the engine defers, no false convert', () => {
    const n = node({ outputs: [{ id: 'i1', type: 'text', label: 'Name', order: 0 }] });
    const scn = scenarioWith([n], [guardEdge('e1', 'n1')]);
    expect(transitionFor('custom', 'decision', n, scn).kind).toBe('blocked');
  });

  it('current COMPOSE lifecycle and edge rules are treated as effects', () => {
    const n = node({
      outputs: [{ id: 'c1', type: 'button', label: 'Go', order: 0 }],
      logic: {
        enter: [{ id: 'enter', do: [{ type: 'inc', var: 'score', value: 1 } as never] }],
      },
    });
    const scn = scenarioWith(
      [n],
      [
        {
          id: 'e1',
          source: 'n1',
          target: 't',
          sourceHandle: 'c1',
          data: {
            logic: {
              rules: [{ id: 'choice', do: [{ type: 'setFlag', var: 'picked' }] }],
            },
          },
        } as ScenarioEdge,
      ]
    );
    expect(transitionFor('custom', 'decision', n, scn).kind).toBe('convert');
  });

  it('no guard at all ⇒ it already fits ⇒ lossless (not a spurious convert)', () => {
    const n = node({ outputs: [{ id: 'c1', type: 'button', label: 'Go', order: 0 }] });
    const scn = scenarioWith([n]);
    expect(transitionFor('custom', 'decision', n, scn).kind).toBe('lossless');
  });

  it('a lifecycle effect (not a guard) is now a convert-safe blocker for Decision', () => {
    // custom->decision broadened: rules run mode-agnostically + stay editable in
    // the universal Rules lens, so an effects-only Scene converts (was blocked).
    const n = node({
      outputs: [{ id: 'c1', type: 'button', label: 'Go', order: 0 }],
      logic: { onEnter: [{ type: 'inc', var: 'score', value: 1 } as never] },
    });
    const scn = scenarioWith([n]);
    const t = transitionFor('custom', 'decision', n, scn);
    expect(t.kind).toBe('convert');
    expect(t.describe(n, scn).toLowerCase()).toContain('scene rules');
    expect(t.convert?.(n, scn)).toEqual({});
  });
});

// A choice output carrying a quiz mark (correct/wrong) — still a plain button.
function markOutput(id: string, mark: 'correct' | 'wrong', order: number): Output {
  return { id, type: 'button', label: `A${order + 1}`, order, metadata: { mark } };
}
// A per-choice score effect on an edge (a lifecycle effect blocking Decision).
function scoreEdge(id: string, source: string): ScenarioEdge {
  return {
    id,
    source,
    target: 't',
    data: { logic: { onChoice: [{ type: 'inc', var: 'score', value: 1 }] } },
  } as ScenarioEdge;
}

describe('quiz→decision — marks are inert, score wiring is kept & keeps running', () => {
  it('score-wired quiz ⇒ convert that promises marks + score kept, restorable', () => {
    const outputs = [markOutput('a1', 'correct', 0), markOutput('a2', 'wrong', 1)];
    const n = node({ sceneMode: 'quiz', outputs });
    const scn = scenarioWith([n], [scoreEdge('e1', 'n1')]);
    const t = transitionFor('quiz', 'decision', n, scn);
    expect(t.kind).toBe('convert');
    const text = t.describe(n, scn).toLowerCase();
    expect(text).toContain('mark');
    expect(text).toContain('switch back');
    expect(t.convert?.(n, scn)).toEqual({});
  });

  it('round-trip: quiz→decision→quiz preserves every mark + the score wiring', () => {
    const outputs = [markOutput('a1', 'correct', 0), markOutput('a2', 'wrong', 1)];
    const edges = [scoreEdge('e1', 'n1')];
    const n = node({ sceneMode: 'quiz', outputs });
    const scn = scenarioWith([n], edges);

    const fwd = transitionFor('quiz', 'decision', n, scn);
    const decisionNode: ScenarioNode = {
      ...n,
      data: { ...n.data, ...fwd.convert!(n, scn), sceneMode: 'decision' },
    };
    // Marks intact (still shown in the Paths lens), score wiring untouched.
    expect(
      getNodeOutputs(decisionNode).map((o) => (o.metadata as { mark?: string })?.mark)
    ).toEqual(['correct', 'wrong']);
    expect(scn.edges[0].data?.logic?.onChoice).toHaveLength(1);

    // Back: decision→quiz. Quiz fit tolerates marks + effects → lossless.
    const back = transitionFor(
      'decision',
      'quiz',
      decisionNode,
      scenarioWith([decisionNode], edges)
    );
    expect(back.kind).toBe('lossless');
  });

  it('marks-only quiz (no score/guard) already fits Decision ⇒ lossless, not noise', () => {
    const n = node({ sceneMode: 'quiz', outputs: [markOutput('a1', 'correct', 0)] });
    const scn = scenarioWith([n]);
    expect(transitionFor('quiz', 'decision', n, scn).kind).toBe('lossless');
  });
});

describe('custom→quiz / custom→slides — a guard is the sole convert-safe blocker', () => {
  it('guarded button Scene ⇒ convert into Quiz, keeping the filter condition', () => {
    const n = node({ outputs: [{ id: 'c1', type: 'button', label: 'Go', order: 0 }] });
    const scn = scenarioWith([n], [guardEdge('e1', 'n1')]);
    const t = transitionFor('custom', 'quiz', n, scn);
    expect(t.kind).toBe('convert');
    expect(t.describe(n, scn).toLowerCase()).toContain('filter condition');
    expect(t.convert?.(n, scn)).toEqual({});
  });

  it('guarded button Scene ⇒ convert into Slides, keeping the filter condition', () => {
    const n = node({ outputs: [{ id: 'c1', type: 'button', label: 'Go', order: 0 }] });
    const scn = scenarioWith([n], [guardEdge('e1', 'n1')]);
    const t = transitionFor('custom', 'slides', n, scn);
    expect(t.kind).toBe('convert');
    expect(t.describe(n, scn).toLowerCase()).toContain('filter condition');
  });

  it('round-trip: custom→quiz preserves the outputs and the guard edge', () => {
    const outputs = [{ id: 'c1', type: 'button' as const, label: 'Go', order: 0 }];
    const edges = [guardEdge('e1', 'n1')];
    const n = node({ outputs });
    const scn = scenarioWith([n], edges);
    const t = transitionFor('custom', 'quiz', n, scn);
    const quizNode: ScenarioNode = {
      ...n,
      data: { ...n.data, ...t.convert!(n, scn), sceneMode: 'quiz' },
    };
    expect(getNodeOutputs(quizNode)).toEqual(outputs);
    expect(scn.edges[0].data?.logic?.guard).toBeDefined();
  });

  it('an input (not just a guard) ⇒ defer → blocked (inputs are Custom-only)', () => {
    const n = node({ outputs: [{ id: 'i1', type: 'text', label: 'Name', order: 0 }] });
    const scn = scenarioWith([n], [guardEdge('e1', 'n1')]);
    expect(transitionFor('custom', 'quiz', n, scn).kind).toBe('blocked');
    expect(transitionFor('custom', 'slides', n, scn).kind).toBe('blocked');
  });

  it('effects but NO guard ⇒ Quiz/Slides already fit (they tolerate effects) ⇒ lossless', () => {
    const n = node({
      outputs: [{ id: 'c1', type: 'button', label: 'Go', order: 0 }],
      logic: { onEnter: [{ type: 'inc', var: 'score', value: 1 } as never] },
    });
    const scn = scenarioWith([n]);
    expect(transitionFor('custom', 'quiz', n, scn).kind).toBe('lossless');
    expect(transitionFor('custom', 'slides', n, scn).kind).toBe('lossless');
  });
});

describe('decision→quiz / decision→slides — the B2 guard-conversion gap closed', () => {
  it('guarded Decision Scene ⇒ convert into Quiz (was blocked); marks-grading copy', () => {
    const n = node({
      sceneMode: 'decision',
      outputs: [{ id: 'c1', type: 'button', label: 'Go', order: 0 }],
    });
    const scn = scenarioWith([n], [guardEdge('e1', 'n1')]);
    const t = transitionFor('decision', 'quiz', n, scn);
    expect(t.kind).toBe('convert');
    const text = t.describe(n, scn).toLowerCase();
    expect(text).toContain('filter condition');
    expect(text).toContain('mark answers');
    expect(t.convert?.(n, scn)).toEqual({});
  });

  it('guarded Decision Scene ⇒ convert into Slides (was blocked); deck reframe copy', () => {
    const n = node({
      sceneMode: 'decision',
      outputs: [{ id: 'c1', type: 'button', label: 'Go', order: 0 }],
    });
    const scn = scenarioWith([n], [guardEdge('e1', 'n1')]);
    const t = transitionFor('decision', 'slides', n, scn);
    expect(t.kind).toBe('convert');
    const text = t.describe(n, scn).toLowerCase();
    expect(text).toContain('filter condition');
    expect(text).toContain('deck');
    expect(t.convert?.(n, scn)).toEqual({});
  });

  it('round-trip: decision→quiz→decision preserves the outputs + the guard', () => {
    const outputs = [{ id: 'c1', type: 'button' as const, label: 'Go', order: 0 }];
    const edges = [guardEdge('e1', 'n1')];
    const n = node({ sceneMode: 'decision', outputs });
    const scn = scenarioWith([n], edges);
    const fwd = transitionFor('decision', 'quiz', n, scn);
    const quizNode: ScenarioNode = {
      ...n,
      data: { ...n.data, ...fwd.convert!(n, scn), sceneMode: 'quiz' },
    };
    expect(getNodeOutputs(quizNode)).toEqual(outputs);
    expect(scn.edges[0].data?.logic?.guard).toBeDefined();
    // Back: quiz→decision is a convert (guard is the blocker) — still data-safe.
    expect(transitionFor('quiz', 'decision', quizNode, scenarioWith([quizNode], edges)).kind).toBe(
      'convert'
    );
  });

  it('effects-only (no guard) Decision→Quiz/Slides already fits ⇒ lossless, not noise', () => {
    const n = node({
      sceneMode: 'decision',
      outputs: [{ id: 'c1', type: 'button', label: 'Go', order: 0 }],
      logic: { onEnter: [{ type: 'inc', var: 'score', value: 1 } as never] },
    });
    const scn = scenarioWith([n]);
    expect(transitionFor('decision', 'quiz', n, scn).kind).toBe('lossless');
    expect(transitionFor('decision', 'slides', n, scn).kind).toBe('lossless');
  });

  it('an input in the Decision Scene ⇒ defer → blocked (inputs are Custom-only)', () => {
    const n = node({
      sceneMode: 'decision',
      outputs: [{ id: 'i1', type: 'text', label: 'Name', order: 0 }],
    });
    const scn = scenarioWith([n], [guardEdge('e1', 'n1')]);
    expect(transitionFor('decision', 'quiz', n, scn).kind).toBe('blocked');
    expect(transitionFor('decision', 'slides', n, scn).kind).toBe('blocked');
  });
});

describe('quiz↔slides — the guarded asymmetric hole closed both ways', () => {
  it('slides→quiz: guarded Slides Scene ⇒ convert keeping the filter condition', () => {
    const n = node({
      sceneMode: 'slides',
      outputs: [{ id: 'c1', type: 'button', label: 'Go', order: 0 }],
    });
    const scn = scenarioWith([n], [guardEdge('e1', 'n1')]);
    const t = transitionFor('slides', 'quiz', n, scn);
    expect(t.kind).toBe('convert');
    expect(t.describe(n, scn).toLowerCase()).toContain('filter condition');
    expect(t.convert?.(n, scn)).toEqual({});
  });

  it('quiz→slides: guarded Quiz Scene ⇒ convert; marks + condition kept, restorable', () => {
    const outputs = [markOutput('a1', 'correct', 0), markOutput('a2', 'wrong', 1)];
    const edges = [guardEdge('e1', 'n1')];
    const n = node({ sceneMode: 'quiz', outputs });
    const scn = scenarioWith([n], edges);
    const t = transitionFor('quiz', 'slides', n, scn);
    expect(t.kind).toBe('convert');
    const text = t.describe(n, scn).toLowerCase();
    expect(text).toContain('filter condition');
    expect(text).toContain('mark');
    expect(text).toContain('switch back');
    expect(t.convert?.(n, scn)).toEqual({});

    // Round-trip: quiz→slides→quiz preserves every mark + the guard.
    const slidesNode: ScenarioNode = {
      ...n,
      data: { ...n.data, ...t.convert!(n, scn), sceneMode: 'slides' },
    };
    expect(getNodeOutputs(slidesNode).map((o) => (o.metadata as { mark?: string })?.mark)).toEqual([
      'correct',
      'wrong',
    ]);
    expect(scn.edges[0].data?.logic?.guard).toBeDefined();
    expect(
      transitionFor('slides', 'quiz', slidesNode, scenarioWith([slidesNode], edges)).kind
    ).toBe('convert');
  });

  it('no guard ⇒ quiz↔slides already fit (both tolerate marks/effects) ⇒ lossless', () => {
    const n = node({ sceneMode: 'quiz', outputs: [markOutput('a1', 'correct', 0)] });
    const scn = scenarioWith([n]);
    expect(transitionFor('quiz', 'slides', n, scn).kind).toBe('lossless');
    const s = node({
      sceneMode: 'slides',
      outputs: [{ id: 'c1', type: 'button', label: 'Go', order: 0 }],
    });
    expect(transitionFor('slides', 'quiz', s, scenarioWith([s])).kind).toBe('lossless');
  });
});

describe('video→quiz / video→slides — region hotspots degrade to buttons', () => {
  it('video→quiz ⇒ convert; regions become choices, video kept, restorable', () => {
    const n = node({
      video: { src: 'https://youtu.be/aaaaaaaaaaa' },
      outputs: [regionOutput('r1', 0), regionOutput('r2', 1)],
    });
    const scn = scenarioWith([n]);
    const t = transitionFor('video', 'quiz', n, scn);
    expect(t.kind).toBe('convert');
    const text = t.describe(n, scn);
    expect(text).toContain('2 video regions');
    expect(text.toLowerCase()).toContain('quiz mode');
    expect(t.convert?.(n, scn)).toEqual({});
  });

  it('round-trip: video→slides→video preserves every output + region + the video', () => {
    const outputs = [regionOutput('r1', 0), regionOutput('r2', 1)];
    // NON-EMPTY content + full NodeData identity (adversarial finding
    // 2026-08-10): the old empty-content fixture let a hostile
    // `convert: () => ({ content: '' })` pass 36/36 while the notice still
    // claimed "Nothing is deleted" — the copy could drift from the behaviour.
    const n = node({
      video: { src: 'https://youtu.be/aaaaaaaaaaa' },
      outputs,
      content: '# Briefing\n\nWatch, then act. {% if $alerted %}Hurry.{% /if %}',
    });
    const scn = scenarioWith([n]);
    const fwd = transitionFor('video', 'slides', n, scn);
    expect(fwd.kind).toBe('convert');
    const slidesNode: ScenarioNode = {
      ...n,
      data: { ...n.data, ...fwd.convert!(n, scn), sceneMode: 'slides' },
    };
    // Complete NodeData identity except the mode discriminant — the advertised
    // pure conversion must not touch ANY authored field.
    const { sceneMode: _mode, ...after } = slidesNode.data;
    const { sceneMode: _origMode, ...before } = n.data;
    expect(after).toEqual(before);
    expect(getNodeOutputs(slidesNode)).toEqual(outputs);
    expect([...regionsFor(slidesNode).keys()]).toEqual(['r1', 'r2']);
    expect(slidesNode.data.video).toEqual(n.data.video);
    // Back: slides→video is lossless (Video tolerates area affordances).
    expect(transitionFor('slides', 'video', slidesNode, scenarioWith([slidesNode])).kind).toBe(
      'lossless'
    );
  });
});

describe('keeps / hides / removes — every shipped conversion only hides', () => {
  // Every shipped conversion patches `{}` (a pure sceneMode write), so whatever
  // the target Mode cannot show stays stored and returns on switching back.
  const buttons = [{ id: 'c1', type: 'button' as const, label: 'Go', order: 0 }];
  const cases: Array<[string, string, ScenarioNode, ScenarioEdge[]]> = [
    ['custom', 'decision', node({ outputs: buttons }), [guardEdge('e1', 'n1')]],
    [
      'slides',
      'decision',
      node({ sceneMode: 'slides', outputs: buttons }),
      [guardEdge('e1', 'n1')],
    ],
    [
      'quiz',
      'decision',
      node({ sceneMode: 'quiz', outputs: [markOutput('a1', 'correct', 0)] }),
      [scoreEdge('e1', 'n1')],
    ],
    [
      'decision',
      'quiz',
      node({ sceneMode: 'decision', outputs: buttons }),
      [guardEdge('e1', 'n1')],
    ],
    ['slides', 'quiz', node({ sceneMode: 'slides', outputs: buttons }), [guardEdge('e1', 'n1')]],
    ['custom', 'quiz', node({ outputs: buttons }), [guardEdge('e1', 'n1')]],
    [
      'decision',
      'slides',
      node({ sceneMode: 'decision', outputs: buttons }),
      [guardEdge('e1', 'n1')],
    ],
    [
      'quiz',
      'slides',
      node({ sceneMode: 'quiz', outputs: [markOutput('a1', 'correct', 0)] }),
      [guardEdge('e1', 'n1')],
    ],
    ['custom', 'slides', node({ outputs: buttons }), [guardEdge('e1', 'n1')]],
    [
      'video',
      'slides',
      node({ video: { src: 'https://youtu.be/aaaaaaaaaaa' }, outputs: [regionOutput('r1', 0)] }),
      [],
    ],
  ];

  it.each(cases)(
    '%s→%s moves presentation into hides and removes nothing',
    (from, to, n, edges) => {
      const scn = scenarioWith([n], edges);
      const t = transitionFor(from as never, to as never, n, scn);
      expect(t.kind).toBe('convert');
      const diff = t.diff(n, scn);
      expect(diff.keeps.length).toBeGreaterThan(0);
      expect(diff.hides.length).toBeGreaterThan(0);
      expect(diff.removes).toEqual([]);
      // Verified against the conversion itself: the patch deletes nothing.
      expect(t.convert?.(n, scn)).toEqual({});
      expect(t.describe(n, scn)).not.toMatch(/Loses:|Removes:/);
    }
  );

  it('lossless and blocked transitions have neither hides nor removes', () => {
    const n = node({ outputs: buttons });
    const scn = scenarioWith([n]);
    const lossless = transitionFor('decision', 'custom', n, scn).diff(n, scn);
    expect(lossless.hides).toEqual([]);
    expect(lossless.removes).toEqual([]);
  });
});
