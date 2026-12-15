/**
 * Mode registry + shared mode helpers — locked-vocabulary pins.
 *
 * Contract under test (dd-2026-06-26 substrate model; locked set 2026-06-27):
 *   • shared.ts is keyed to the locked Mode names (Decision, Slides, Quiz,
 *     Custom) — the old briefing/walkthrough/triage bridge is gone, so
 *     inference must land directly on locked keys;
 *   • the linear/one-path Scene infers Decision (Basic was retired — it's a
 *     Decision with one unlabeled path);
 *   • slides is single-sourced on `sceneMode` (isSlidesScene): a persisted Mode
 *     wins; `contentType` only speaks for Scenes that predate it;
 *   • no author-facing string (fit reasons, role badge) says "Page" or a
 *     retired Mode name.
 */
import { describe, it, expect } from 'vitest';
import type { Scenario, ScenarioNode, ScenarioEdge } from '@/types/scenario';
import { modeFit, inferMode, isSlidesScene, roleBadge } from '../shared';
import { MODE_REGISTRY, inferSceneMode } from './modes';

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

const RETIRED = /briefing|walkthrough|triage|basic|\bPage\b/i;

describe('inference lands on the locked Mode keys', () => {
  it("legacy contentType 'slides' (no persisted Mode) → 'slides'", () => {
    const n = node({ contentType: 'slides' });
    expect(inferMode(n)).toBe('slides');
    expect(inferSceneMode(n)).toBe('slides');
  });

  it("marked choices → 'quiz'", () => {
    const n = node({
      outputs: [
        { id: 'c1', type: 'button', label: 'Right', order: 0, metadata: { mark: 'correct' } },
      ],
    });
    expect(inferMode(n)).toBe('quiz');
  });

  it("branching choices → 'decision'", () => {
    const n = node({
      outputs: [
        { id: 'c1', type: 'button', label: 'A', order: 0 },
        { id: 'c2', type: 'button', label: 'B', order: 1 },
      ],
    });
    expect(inferMode(n)).toBe('decision');
  });

  it("the linear/one-path Scene → 'decision' (Basic retired — one unlabeled path)", () => {
    const n = node({ outputs: [{ id: 'c1', type: 'button', label: 'Continue', order: 0 }] });
    expect(inferMode(n)).toBe('decision');
    expect(inferSceneMode(n)).toBe('decision');
  });
});

describe('slides is single-sourced on sceneMode (isSlidesScene)', () => {
  it('a persisted Mode wins over contentType', () => {
    expect(isSlidesScene(node({ sceneMode: 'slides', contentType: 'markdown' }))).toBe(true);
    expect(isSlidesScene(node({ sceneMode: 'quiz', contentType: 'slides' }))).toBe(false);
  });

  it('contentType speaks only when no Mode is persisted', () => {
    expect(isSlidesScene(node({ contentType: 'slides' }))).toBe(true);
    expect(isSlidesScene(node({ contentType: 'markdown' }))).toBe(false);
  });
});

describe('mode fit sees current COMPOSE effect stacks', () => {
  it('blocks lossless Decision fit when current node or edge rules have effects', () => {
    const n = node({
      outputs: [{ id: 'c1', type: 'button', label: 'Go' }],
      logic: { enter: [{ id: 'enter', do: [{ type: 'setFlag', var: 'arrived' }] }] },
    });
    const scn = scenarioWith([n]);
    scn.edges = [
      {
        id: 'e1',
        source: n.id,
        target: n.id,
        sourceHandle: 'c1',
        data: { logic: { rules: [{ id: 'pick', do: [{ type: 'inc', var: 'score' }] }] } },
      },
    ];
    expect(modeFit('decision', n, scn).ok).toBe(false);
  });
});

describe('no retired vocabulary leaks to the author surface', () => {
  it('fit-gate reasons say Scene, never Page or a retired Mode name', () => {
    // an input element gates every non-Custom Mode with a reason
    const gated = node({
      outputs: [{ id: 'i1', type: 'text', label: 'Name', input: { var: 'v1' } }],
    });
    const scn = scenarioWith([gated]);
    for (const entry of MODE_REGISTRY) {
      const fit = entry.fitCheck(gated, scn);
      if (!fit.ok) expect(fit.reason).not.toMatch(RETIRED);
    }
    const shared = modeFit('decision', gated, scn);
    expect(shared.ok).toBe(false);
    expect(shared.reason).toContain('this Scene');
    expect(shared.reason).not.toMatch(RETIRED);
  });

  it('registry ids, Mode defs, and labels are the shipped set only (Video added 2026-07-07)', () => {
    // MODE_REGISTRY (airy/modes.ts) is the single author-facing Mode table —
    // the old duplicate `MODES`/`CUSTOM_MODE` in shared.ts was deleted (A0),
    // so these assertions migrated onto the registry (which also covers Custom).
    expect(MODE_REGISTRY.map((m) => m.id)).toEqual([
      'decision',
      'slides',
      'quiz',
      'video',
      'image',
      'custom',
    ]);
    for (const def of MODE_REGISTRY) {
      expect(def.id).not.toMatch(RETIRED);
      expect(def.label).not.toMatch(RETIRED);
    }
  });

  it('each Mode declares a sensible landing lens (defaultLens, L4)', () => {
    // dd-2026-07-07 §4: Decision/Quiz foreground routing → 'paths'; Slides &
    // Custom lead with lifecycle logic → 'rules'; Video lands on its own
    // contributed 'regions'. Every Mode names one (PerspectivePanel seeds it).
    const byId = Object.fromEntries(MODE_REGISTRY.map((m) => [m.id, m.defaultLens]));
    expect(byId).toEqual({
      decision: 'paths',
      slides: 'rules',
      quiz: 'paths',
      video: 'regions',
      image: 'regions',
      custom: 'rules',
    });
    // a Mode that contributes a lens must include its default in reach: Video's
    // 'regions' default is exactly the lens it contributes (never homeless).
    const video = MODE_REGISTRY.find((m) => m.id === 'video')!;
    expect(video.lenses).toContain(video.defaultLens);
  });

  it("the generic role badge reads 'Scene', not 'Page'", () => {
    const generic = node({ visualPreset: 'generic' }, 'n2');
    const scn = scenarioWith([node({}, 'n1'), generic]);
    expect(roleBadge(generic, scn).label).toBe('Scene');
    for (const n of scn.nodes) {
      expect(roleBadge(n, scn).label).not.toMatch(RETIRED);
    }
  });
});
