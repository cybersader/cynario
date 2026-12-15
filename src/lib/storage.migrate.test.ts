/**
 * Migration ladder + version gate through the real import path.
 *
 * migrateScenario now walks a versioned MIGRATIONS map (major n → n+1) instead
 * of a hardcoded v1 branch, and validateScenario refuses any major newer than
 * CURRENT_SCHEMA_MAJOR before migration is even attempted (fail closed).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  inspectImport,
  getScenarios,
  getScenario,
  saveScenario,
  downloadScenario,
  SCHEMA_VERSION,
} from './storage';
import { CURRENT_SCHEMA_MAJOR, MAX_SCENARIO_BYTES, validateScenario } from './validateScenario';

const v1Scenario = {
  id: 'legacy',
  version: '1.0',
  meta: { title: 'Legacy', created: '2025-01-01', modified: '2025-01-01' },
  nodes: [
    {
      id: 'n1',
      type: 'start',
      position: { x: 0, y: 0 },
      data: {
        title: 'Start',
        content: 'hello',
        choices: [
          { id: 'c1', label: 'Go left' },
          { id: 'c2', label: 'Go right' },
        ],
      },
    },
  ],
  edges: [],
};

describe('version gate at the import seam', () => {
  it(`refuses a scenario from a future major (> ${CURRENT_SCHEMA_MAJOR}) — fail closed, nothing loads`, () => {
    const hostile = { ...v1Scenario, version: `${CURRENT_SCHEMA_MAJOR + 1}.0` };
    const r = inspectImport(JSON.stringify(hostile), 'test');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.detail).toContain('newer than this app supports');
      expect(r.detail).toContain(`"${CURRENT_SCHEMA_MAJOR + 1}.0"`);
    }
  });

  it('refuses a wrapped .cynario file carrying a future-major scenario too', () => {
    const wrapped = {
      cynario: '2.0',
      exported: '2026-01-01',
      scenario: { ...v1Scenario, version: '9' },
    };
    const r = inspectImport(JSON.stringify(wrapped), 'test');
    expect(r.ok).toBe(false);
  });
});

describe('migration ladder (v1 → v2)', () => {
  it('climbs a v1 scenario to the current version: choices → outputs, startNodeId set, version stamped', () => {
    const r = inspectImport(JSON.stringify(v1Scenario), 'test');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.scenario.version).toBe(SCHEMA_VERSION);
      expect(r.scenario.startNodeId).toBe('n1');
      expect(r.scenario.nodes[0].data.outputs?.map((o) => o.label)).toEqual([
        'Go left',
        'Go right',
      ]);
    }
  });

  it('strips the legacy `choices` field once it has been converted to outputs (P11)', () => {
    // Post-v2, `outputs` is the sole source of truth. A retained `choices` array
    // resurrects as zombie buttons the moment `outputs` is emptied — so the
    // migration must drop it, not keep it "for backward compat".
    const r = inspectImport(JSON.stringify(v1Scenario), 'test');
    expect(r.ok).toBe(true);
    if (r.ok) {
      const data = r.scenario.nodes[0].data;
      expect(data.outputs?.map((o) => o.label)).toEqual(['Go left', 'Go right']);
      expect('choices' in data).toBe(false); // legacy field shed, not duplicated
    }
  });

  it('sheds a lingering `choices` even when the node already has real outputs', () => {
    const withBoth = {
      ...v1Scenario,
      nodes: [
        {
          ...v1Scenario.nodes[0],
          data: {
            title: 'Start',
            content: '',
            outputs: [{ id: 'o1', type: 'button', label: 'Go' }],
            choices: [{ id: 'c-old', label: 'Stale' }],
          },
        },
      ],
    };
    const r = inspectImport(JSON.stringify(withBoth), 'test');
    expect(r.ok).toBe(true);
    if (r.ok) {
      const data = r.scenario.nodes[0].data;
      expect(data.outputs?.map((o) => o.id)).toEqual(['o1']); // existing outputs kept
      expect('choices' in data).toBe(false); // stray legacy field dropped
    }
  });

  it("an absent version is treated as legacy and migrated (today's behavior preserved)", () => {
    const { version: _drop, ...unversioned } = v1Scenario;
    const r = inspectImport(JSON.stringify(unversioned), 'test');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.scenario.version).toBe(SCHEMA_VERSION);
      expect(r.scenario.nodes[0].data.outputs?.length).toBe(2);
    }
  });

  it("a current-major scenario ('2' or '2.0') passes through with the canonical stamp", () => {
    for (const v of ['2', '2.0']) {
      const current = {
        ...v1Scenario,
        version: v,
        nodes: [
          {
            id: 'n1',
            type: 'node',
            position: { x: 0, y: 0 },
            data: { title: 'Start', content: '', outputs: [] },
          },
        ],
        startNodeId: 'n1',
      };
      const r = inspectImport(JSON.stringify(current), 'test');
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.scenario.version).toBe(SCHEMA_VERSION);
    }
  });
});

describe('Scenario 2.1 spatial migration (v2 → v3)', () => {
  function spatialScenario(videoRegion: unknown) {
    return {
      id: 'spatial-v2',
      version: '2.1',
      startNodeId: 'image',
      meta: { title: 'Spatial legacy', created: '2025-01-01', modified: '2025-01-01' },
      nodes: [
        {
          id: 'image',
          type: 'start',
          position: { x: 0, y: 0 },
          data: {
            title: 'Image',
            content: '',
            sceneMode: 'image',
            outputs: [
              {
                id: 'image-region',
                type: 'button',
                label: 'Cabinet',
                presentations: {
                  image: {
                    v: 1,
                    geometry: { kind: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
                  },
                },
              },
            ],
          },
        },
        {
          id: 'video',
          type: 'node',
          position: { x: 100, y: 0 },
          data: {
            title: 'Video',
            content: '',
            sceneMode: 'video',
            video: { src: '/fixture.mp4' },
            outputs: [
              {
                id: 'video-region',
                type: 'area',
                label: 'Console',
                metadata: { source: 'legacy-fixture', region: videoRegion },
              },
            ],
          },
        },
        {
          id: 'done',
          type: 'outcome',
          position: { x: 200, y: 0 },
          data: { title: 'Done', content: '', outputs: [] },
        },
      ],
      edges: [
        { id: 'image-path', source: 'image', sourceHandle: 'image-region', target: 'video' },
        {
          id: 'video-path',
          source: 'video',
          sourceHandle: 'video-region',
          target: 'done',
          data: { logic: { onChoice: [{ type: 'inc', var: 'score', value: 1 }] } },
        },
      ],
    };
  }

  it('migrates Image rect and Video polygon into normalized presentations without behavior drift', () => {
    const legacy = spatialScenario({
      x: 10,
      y: 20,
      w: 30,
      h: 25,
      start: 4,
      end: 12,
      pause: true,
      color: 2,
      reveal: 'hover',
      shape: 'polygon',
      points: [
        [10, 20],
        [40, 20],
        [40, 45],
        [10, 45],
      ],
    });
    const result = inspectImport(JSON.stringify(legacy), 'test');
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.scenario.version).toBe(SCHEMA_VERSION);
    const image = result.scenario.nodes[0].data.outputs?.[0];
    expect(image?.presentations?.image).toEqual({
      v: 2,
      geometry: { kind: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
    });
    const video = result.scenario.nodes[1].data.outputs?.[0];
    expect(video?.presentations?.video).toEqual({
      v: 1,
      geometry: {
        kind: 'polygon',
        points: [
          { x: 0.1, y: 0.2 },
          { x: 0.4, y: 0.2 },
          { x: 0.4, y: 0.45 },
          { x: 0.1, y: 0.45 },
        ],
      },
      start: 4,
      end: 12,
      pause: true,
      color: 2,
      reveal: 'hover',
    });
    expect(video?.metadata).toEqual({ source: 'legacy-fixture' });
    expect(result.scenario.edges).toEqual(legacy.edges);
  });

  it('preserves the old invalid-polygon rectangle fallback and degrades a broken region to an ordinary Output', () => {
    const fallback = inspectImport(
      JSON.stringify(
        spatialScenario({
          x: 10,
          y: 20,
          w: 30,
          h: 25,
          start: 4,
          shape: 'polygon',
          points: [[10, 20]],
        })
      ),
      'test'
    );
    expect(fallback.ok).toBe(true);
    if (fallback.ok) {
      expect(fallback.scenario.nodes[1].data.outputs?.[0].presentations?.video?.geometry).toEqual({
        kind: 'rect',
        x: 0.1,
        y: 0.2,
        width: 0.3,
        height: 0.25,
      });
    }

    const broken = inspectImport(
      JSON.stringify(spatialScenario({ x: 10, y: 20, w: 0, h: 25, start: 4 })),
      'test'
    );
    expect(broken.ok).toBe(true);
    if (broken.ok) {
      const output = broken.scenario.nodes[1].data.outputs?.[0];
      expect(output?.presentations?.video).toBeUndefined();
      expect(output?.metadata).toEqual({ source: 'legacy-fixture' });
      expect(output?.id).toBe('video-region');
      expect(broken.scenario.edges[1].sourceHandle).toBe('video-region');
    }
  });

  it('keeps an already-current 3.0 scenario current and refuses future major 4', () => {
    const current = {
      ...spatialScenario(null),
      version: SCHEMA_VERSION,
    } as unknown as import('@/types/scenario').Scenario;
    current.nodes[0].data.outputs![0].presentations = {
      image: {
        v: 2,
        geometry: { kind: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
      },
    } as never;
    current.nodes[1].data.outputs![0] = {
      id: 'video-region',
      type: 'area',
      label: 'Console',
      presentations: {
        video: {
          v: 1,
          geometry: { kind: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.25 },
          start: 4,
          end: null,
        },
      },
      metadata: { source: 'current-fixture' },
    } as never;
    const accepted = inspectImport(JSON.stringify(current), 'test');
    expect(accepted.ok).toBe(true);
    if (accepted.ok) expect(accepted.scenario.version).toBe(SCHEMA_VERSION);

    expect(inspectImport(JSON.stringify({ ...current, version: '4.0' }), 'test').ok).toBe(false);
  });
});

// ── revalidate-after-migrate: what we SAVE must pass the same gate as what
// arrived. The ladder can change shape/size (v1→v2 keeps `choices` alongside
// the new `outputs`), so the gate re-runs validateScenario on the migrated
// output and refuses (fail closed) if it no longer passes.

describe('revalidate after migration (fail closed)', () => {
  it('every migration-ladder fixture revalidates clean after migration', () => {
    const { version: _drop, ...unversioned } = v1Scenario;
    for (const fixture of [v1Scenario, unversioned]) {
      const r = inspectImport(JSON.stringify(fixture), 'test');
      expect(r.ok).toBe(true);
      if (r.ok) expect(validateScenario(r.scenario).ok).toBe(true);
    }
  });

  it('refuses a v1 file that migration GROWS past the byte cap (per-entry outputs overhead)', () => {
    // Choices are now STRIPPED (not duplicated), so a few large-label choices no
    // longer double the file. But each `choice` → `output` rewrite adds a fixed
    // per-entry overhead (`,"type":"button",…,"order":N` ≈ 26 bytes). A file
    // dense with MANY tiny choices arrives under the cap yet migrates past it on
    // that overhead alone — so the revalidate-after-migrate net still fires.
    const choices = Array.from({ length: 48000 }, (_, i) => ({ id: `c${i}`, label: 'x' }));
    const grown = {
      ...v1Scenario,
      nodes: [{ ...v1Scenario.nodes[0], data: { title: 'Start', content: '', choices } }],
    };
    const json = JSON.stringify(grown);
    expect(json.length).toBeLessThan(MAX_SCENARIO_BYTES); // arrives under the cap
    expect(validateScenario(grown).ok).toBe(true); // and passes the receipt gate
    const r = inspectImport(json, 'test');
    expect(r.ok).toBe(false); // …but the migrated output exceeds it — refused
    if (!r.ok) {
      expect(r.detail).toContain('after migration:');
      expect(r.checks.find((c) => c.key === 'size')?.status).toBe('fail');
    }
  });

  it('the OLD duplication vector is gone: a few large-label choices migrate clean now', () => {
    // The pre-P11 fixture (large labels kept ALONGSIDE the new outputs) used to
    // double past the cap. With choices stripped it stays under — proving the
    // strip removed the byte-doubling attack surface, not just the zombie one.
    const label = 'x'.repeat(1000);
    const choices = Array.from({ length: 1700 }, (_, i) => ({ id: `c${i}`, label }));
    const kept = {
      ...v1Scenario,
      nodes: [{ ...v1Scenario.nodes[0], data: { title: 'Start', content: '', choices } }],
    };
    const r = inspectImport(JSON.stringify(kept), 'test');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.scenario.nodes[0].data.outputs?.length).toBe(1700);
      expect('choices' in r.scenario.nodes[0].data).toBe(false);
    }
  });
});

// ── coerce-on-load: retired enums + slides single-sourcing ────────────────────
// `sceneMode` is the single source of truth for slides; `contentType:'slides'`
// is derived from it on load (the editor no longer dual-writes the pair).

describe('coerce-on-load (retired enums + slides single-sourcing)', () => {
  /** A current-major scenario whose one node carries the given data extras. */
  function loadWith(data: Record<string, unknown>) {
    const scenario = {
      id: 'coerce',
      version: '2.0',
      meta: { title: 'Coerce', created: '2025-01-01', modified: '2025-01-01' },
      startNodeId: 'n1',
      nodes: [
        {
          id: 'n1',
          type: 'node',
          position: { x: 0, y: 0 },
          data: { title: 'Start', content: '', outputs: [], ...data },
        },
      ],
      edges: [],
    };
    const r = inspectImport(JSON.stringify(scenario), 'test');
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error('unreachable');
    return r.scenario.nodes[0].data;
  }

  it("retired sceneMode 'basic' → 'decision' and contentType 'mdx' → 'markdown'", () => {
    const data = loadWith({ sceneMode: 'basic', contentType: 'mdx' });
    expect(data.sceneMode).toBe('decision');
    expect(data.contentType).toBe('markdown');
  });

  it("a persisted 'slides' Mode pulls contentType to 'slides' (no dual-write needed)", () => {
    const data = loadWith({ sceneMode: 'slides', contentType: 'markdown' });
    expect(data.contentType).toBe('slides');
  });

  it("a non-slides Mode pushes a stray contentType:'slides' back to 'markdown' — the contradictory state can't load", () => {
    const data = loadWith({ sceneMode: 'quiz', contentType: 'slides' });
    expect(data.sceneMode).toBe('quiz');
    expect(data.contentType).toBe('markdown');
  });

  it('no persisted Mode: valid video then Image config seed before Slides', () => {
    const video = loadWith({
      video: { src: 'https://example.com/video.mp4' },
      image: {
        v: 1,
        src: `asset:sha256-${'a'.repeat(64)}`,
        accessibility: { kind: 'decorative' },
      },
      contentType: 'slides',
    });
    expect(video.sceneMode).toBe('video');
    expect(video.contentType).toBe('markdown');

    const image = loadWith({
      image: {
        v: 1,
        src: `asset:sha256-${'a'.repeat(64)}`,
        accessibility: { kind: 'decorative' },
      },
      contentType: 'slides',
    });
    expect(image.sceneMode).toBe('image');
    expect(image.contentType).toBe('markdown');
  });

  it("no persisted Mode: legacy contentType 'slides' seeds sceneMode 'slides'", () => {
    const data = loadWith({ contentType: 'slides' });
    expect(data.sceneMode).toBe('slides');
    expect(data.contentType).toBe('slides');
  });

  it('an agreeing pair passes through untouched', () => {
    const data = loadWith({ sceneMode: 'slides', contentType: 'slides' });
    expect(data.sceneMode).toBe('slides');
    expect(data.contentType).toBe('slides');
  });
});

// ── download normalizes on the way OUT (external readers don't self-heal) ─────
// In-app loads coerce Mode↔contentType, but a file exported right after a Mode
// switch could carry a stale contentType that an external reader takes at face
// value. downloadScenario runs the same coercion before serializing.

describe('downloadScenario — the exported .cynario is self-consistent', () => {
  it('coerces a stale contentType:slides on a non-slides Mode before writing the blob', async () => {
    // Capture the Blob handed to the download without a real navigation.
    let blob: Blob | undefined;
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b: Blob | MediaSource) => {
      blob = b as Blob;
      return 'blob:mock';
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    await downloadScenario({
      id: 'dl',
      version: '2.0',
      startNodeId: 'n1',
      meta: { title: 'Download Me', created: '2025-01-01', modified: '2025-01-01' },
      // Contradictory export-after-mode-switch state: Quiz Mode, stale slides type.
      nodes: [
        {
          id: 'n1',
          type: 'node',
          position: { x: 0, y: 0 },
          data: { title: 'S', content: '', outputs: [], sceneMode: 'quiz', contentType: 'slides' },
        },
      ],
      edges: [],
    } as never);

    expect(blob).toBeDefined();
    const parsed = JSON.parse(await blob!.text());
    expect(parsed.scenario.nodes[0].data.contentType).toBe('markdown');
    expect(parsed.scenario.nodes[0].data.sceneMode).toBe('quiz');
  });
});

// ── legacy monolithic-array → per-scenario-key migration ─────────────────────
// The library used to live as one JSON array under `cynario_scenarios`. On any
// read, that blob is split into per-scenario keys + an ordered index, then the
// legacy key is removed. Must be idempotent, loss-proof, and fail-safe.

const LEGACY_KEY = 'cynario_scenarios';
const INDEX_KEY = 'cynario_scenario_index';

/** A minimal current-major scenario the migration will keep verbatim. */
function legacyScenario(id: string, title: string) {
  return {
    id,
    version: '2.0',
    meta: { title, created: '2025-01-01', modified: '2025-01-01' },
    startNodeId: 'n1',
    nodes: [
      {
        id: 'n1',
        type: 'node',
        position: { x: 0, y: 0 },
        data: { title, content: '', outputs: [] },
      },
    ],
    edges: [],
  };
}

describe('legacy-array → per-scenario migration', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('splits the legacy array into per-scenario keys + an ordered index, then removes the legacy key', () => {
    const arr = [legacyScenario('a', 'A'), legacyScenario('b', 'B'), legacyScenario('c', 'C')];
    localStorage.setItem(LEGACY_KEY, JSON.stringify(arr));

    expect(getScenarios().map((s) => s.id)).toEqual(['a', 'b', 'c']); // order preserved
    // Legacy blob retired; per-scenario keys + index now hold the library.
    expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
    expect(JSON.parse(localStorage.getItem(INDEX_KEY)!)).toEqual(['a', 'b', 'c']);
    expect(localStorage.getItem('cynario_scenario_a')).not.toBeNull();
    expect(getScenario('b')?.meta.title).toBe('B');
  });

  it('is idempotent — running twice neither loses nor duplicates scenarios', () => {
    localStorage.setItem(
      LEGACY_KEY,
      JSON.stringify([legacyScenario('a', 'A'), legacyScenario('b', 'B')])
    );
    getScenarios(); // first pass migrates
    const afterFirst = getScenarios().map((s) => s.id);
    const afterSecond = getScenarios().map((s) => s.id); // legacy key already gone
    expect(afterFirst).toEqual(['a', 'b']);
    expect(afterSecond).toEqual(['a', 'b']);
    expect(JSON.parse(localStorage.getItem(INDEX_KEY)!)).toEqual(['a', 'b']);
  });

  it('merges into an already-migrated store without clobbering a newer per-scenario save', () => {
    // Simulate a partially-migrated state: `a` already saved per-scenario with a
    // NEWER title, while the legacy blob still carries the OLD `a` + a fresh `b`.
    saveScenario(legacyScenario('a', 'A (new)') as never);
    localStorage.setItem(
      LEGACY_KEY,
      JSON.stringify([legacyScenario('a', 'A (old)'), legacyScenario('b', 'B')])
    );

    const ids = getScenarios().map((s) => s.id);
    expect(ids).toEqual(['a', 'b']); // no duplicate `a`
    expect(getScenario('a')?.meta.title).toBe('A (new)'); // newer save preserved, not clobbered
    expect(getScenario('b')?.meta.title).toBe('B'); // legacy-only entry folded in
    expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
  });

  it('a corrupt legacy blob (non-JSON) is preserved for recovery without crashing', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    localStorage.setItem(LEGACY_KEY, '{not json');
    expect(getScenarios()).toEqual([]);
    expect(localStorage.getItem(LEGACY_KEY)).toBe('{not json');
  });

  it('a corrupt legacy blob (not an array) is preserved for recovery without crashing', () => {
    const raw = JSON.stringify({ id: 'lone-object' });
    localStorage.setItem(LEGACY_KEY, raw);
    expect(getScenarios()).toEqual([]);
    expect(localStorage.getItem(LEGACY_KEY)).toBe(raw);
  });

  it('a corrupt single entry is skipped, never fatal to the rest of the library', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    localStorage.setItem(
      LEGACY_KEY,
      JSON.stringify([
        { id: 'bad', version: '2.0', nodes: 'not-an-array', edges: [] },
        legacyScenario('good', 'Good'),
      ])
    );
    const ids = getScenarios().map((s) => s.id);
    expect(ids).toEqual(['good']); // the good one survives; the bad one is quarantined
  });

  it('loss-proof: a quota-failed migration keeps the legacy blob for retry', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    localStorage.setItem(LEGACY_KEY, JSON.stringify([legacyScenario('a', 'A')]));
    // First read attempts the split but every write fails (full disk).
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('exceeded the quota', 'QuotaExceededError');
    });
    getScenarios();
    expect(localStorage.getItem(LEGACY_KEY)).not.toBeNull(); // NOT removed — data safe

    // Disk frees up; the retry completes the migration and retires the blob.
    setItem.mockRestore();
    expect(getScenarios().map((s) => s.id)).toEqual(['a']);
    expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
  });
});
