import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PLAYGROUND_FIXTURE_REVISION,
  PLAYGROUND_INSTALL_STATE_KEY,
  PLAYGROUND_SCENARIO_ID,
  createPlaygroundScenario,
  ensurePlaygroundScenario,
  keepPlaygroundCopyThroughLatest,
  playgroundPublicStrings,
  replacePlaygroundWithLatest,
} from './playgroundScenario';
import { getScenario, getScenarios, inspectImport, saveScenario } from './storage';
import { getNodeOutputs, type Scenario } from '@/types/scenario';
import {
  createLogicSampleScenario,
  createMarkupBakeoffScenario,
  createSampleScenario,
  createVendorEmailScenario,
} from './sampleScenario';
import { renderMarkup } from './markup/parser';
import type { EvalContext } from './logic/types';
import { scenarioContentFingerprint } from './learning/contentFingerprint';

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const FIXTURES = [
  ['sample', createSampleScenario],
  ['logic sample', createLogicSampleScenario],
  ['vendor email', createVendorEmailScenario],
  ['builder harness', createMarkupBakeoffScenario],
  ['playground', createPlaygroundScenario],
] as const;

const FIXTURE_VARS = {
  score: 87,
  grade: 'A',
  reported: true,
  enteredCreds: false,
  checkedSender: true,
  verified: true,
  wired: false,
  firstMove: 'the sender’s address',
  playerName: 'Riley',
  ratio: 0.8667,
  passed: true,
  alarm: false,
  severity: 'High',
  tags: ['triage', 'urgent'],
  breachConfirmed: true,
  xssPayload: '<img src=x onerror="alert(1)">',
};

function renderFixtureNode(engine: 'legacy' | 'markdoc', content: string, outputIds: string[]) {
  return renderMarkup(engine, content, { vars: FIXTURE_VARS } as EvalContext, new Set(outputIds));
}

function isDeliberateEngineDemo(title: string): boolean {
  return title.startsWith('D2:') || title.startsWith('D3:');
}

function otherScenario(): Scenario {
  return {
    id: 'other-scenario',
    version: '3.0',
    meta: {
      title: 'Other scenario',
      created: '2026-09-04T00:00:00.000Z',
      modified: '2026-09-04T00:00:00.000Z',
    },
    startNodeId: 'other-node',
    nodes: [
      {
        id: 'other-node',
        type: 'start',
        position: { x: 0, y: 0 },
        data: { title: 'Other', content: '', sceneMode: 'decision', outputs: [] },
      },
    ],
    edges: [],
  };
}

async function installOldTrackedCopy(edited = false): Promise<void> {
  const saved = saveScenario(createPlaygroundScenario());
  expect(saved.persisted).toBe(true);
  const fingerprint = await scenarioContentFingerprint(saved.scenario);
  localStorage.setItem(
    PLAYGROUND_INSTALL_STATE_KEY,
    JSON.stringify({
      v: 1,
      installedRevision: PLAYGROUND_FIXTURE_REVISION - 1,
      installedFingerprint: fingerprint,
    })
  );
  if (edited) {
    const current = getScenario(PLAYGROUND_SCENARIO_ID)!;
    expect(
      saveScenario({ ...current, meta: { ...current.meta, title: 'My edited playground' } })
        .persisted
    ).toBe(true);
  }
}

describe('shipped fixture markup conformance', () => {
  it('renders every fixture scene through Markdoc without refusal or stale legacy bindings', () => {
    for (const [fixtureName, createFixture] of FIXTURES) {
      const scenario = createFixture();
      for (const node of scenario.nodes) {
        const outputIds = getNodeOutputs(node).map((output) => output.id);
        const html = renderFixtureNode('markdoc', node.data.content ?? '', outputIds);
        const label = `${fixtureName}: ${node.data.title}`;

        expect(html, label).not.toContain('[content could not be rendered');
        if (!isDeliberateEngineDemo(node.data.title)) {
          expect(html, label).not.toContain('{{');
          expect(html, label).not.toContain('{% $');
        }
      }
    }
  });

  it('renders real fixture values for a score binding and an upper filter call', () => {
    const logicScore = createLogicSampleScenario().nodes.find((node) => node.id === 'n-sender')!;
    const scoreHtml = renderFixtureNode(
      'markdoc',
      logicScore.data.content ?? '',
      getNodeOutputs(logicScore).map((output) => output.id)
    );
    expect(scoreHtml).toContain('Score: 87');
    expect(scoreHtml).not.toContain('{% $score %}');

    const filterDemo = createMarkupBakeoffScenario().nodes.find((node) =>
      node.data.title.startsWith('D2:')
    )!;
    const filterHtml = renderFixtureNode(
      'markdoc',
      filterDemo.data.content ?? '',
      getNodeOutputs(filterDemo).map((output) => output.id)
    );
    expect(filterHtml).toContain('upper: RILEY → RILEY');
    expect(filterHtml).not.toContain('{% upper($playerName) %}');
  });
});

describe('Cynario Playground fixture', () => {
  it('presents all defined authored copy with public Playground vocabulary', () => {
    const scenario = createPlaygroundScenario();
    expect(scenario.id).toBe(PLAYGROUND_SCENARIO_ID);
    expect(scenario.meta.title).toBe('Cynario Playground');
    expect(scenario.meta.tags).toEqual([
      'playground',
      'modes',
      'presentation',
      'logic',
      'inputs',
      'markup',
    ]);

    const visitorCopy = playgroundPublicStrings(scenario)
      .join('\n')
      .replaceAll('Test this scene', '')
      .replaceAll('Launch test', '');
    expect(visitorCopy).not.toMatch(/\btest(s|ing)?\b|harness|bake[- ]off/i);
    const indexContent = scenario.nodes.find((node) => node.id === scenario.startNodeId)?.data
      .content;
    expect(indexContent).toContain('Use Test this scene, then Launch test');
    expect(indexContent).toContain('Manage saved runs from Scenario Home or Results');
    expect(
      scenario.nodes.filter((node) => /Settings|Presenter|AI edit|Runs/i.test(node.data.title))
    ).toHaveLength(0);
  });

  it('uses stable fixture topology and passes the strict import gate', async () => {
    const first = createPlaygroundScenario();
    const second = createPlaygroundScenario();
    expect(first.nodes.map((node) => node.id)).toEqual(second.nodes.map((node) => node.id));
    expect(first.edges.map((edge) => edge.id)).toEqual(second.edges.map((edge) => edge.id));
    expect(await scenarioContentFingerprint(first)).toBe(await scenarioContentFingerprint(second));

    const inspection = inspectImport(JSON.stringify({ scenario: first }), 'Playground fixture', {
      appOwnedScenarioId: PLAYGROUND_SCENARIO_ID,
    });
    expect(inspection.ok).toBe(true);
  });

  it('represents all six shipped Modes and the RC C presentation path', () => {
    const scenario = createPlaygroundScenario();
    expect(new Set(scenario.nodes.map((node) => node.data.sceneMode))).toEqual(
      new Set(['decision', 'slides', 'quiz', 'video', 'image', 'custom', undefined])
    );
    expect(scenario.settings?.presentation?.decision).toEqual({
      v: 1,
      width: 'comfortable',
      density: 'relaxed',
      placement: 'after-content',
    });

    const short = scenario.nodes.find((node) => node.data.title.startsWith('A1:'))!;
    const long = scenario.nodes.find((node) => node.data.title.startsWith('A2:'))!;
    const inherited = scenario.nodes.find((node) => node.data.title.startsWith('A3:'))!;
    const slides = scenario.nodes.find((node) => node.data.title.startsWith('A4:'))!;
    expect(short.data.presentation?.decision).toEqual({
      v: 1,
      width: 'narrow',
      density: 'compact',
      placement: 'docked',
    });
    expect(long.data.presentation?.decision).toEqual({
      v: 1,
      width: 'wide',
      density: 'relaxed',
      placement: 'docked',
    });
    expect(inherited.data.presentation).toBeUndefined();
    expect(inherited.data.content).toContain('(choice:o-a-inline)');
    expect(getNodeOutputs(inherited).map((output) => output.id)).toEqual([
      'o-a-inline',
      'o-a-unplaced',
    ]);
    for (const output of getNodeOutputs(inherited)) {
      expect(
        scenario.edges.some(
          (edge) =>
            edge.source === inherited.id &&
            edge.sourceHandle === output.id &&
            edge.target === slides.id
        )
      ).toBe(true);
    }
    for (const output of getNodeOutputs(short)) {
      expect(
        scenario.edges.some(
          (edge) =>
            edge.source === short.id && edge.sourceHandle === output.id && edge.target === long.id
        )
      ).toBe(true);
    }

    const modeScenes = scenario.nodes.filter((node) => /^A[1-8]:/.test(node.data.title));
    expect(modeScenes.map((node) => node.position)).toEqual(
      [360, 620, 880, 1140, 1400, 1660, 1920, 2180].map((x) => ({ x, y: 40 }))
    );
    expect(new Set(modeScenes.map((node) => `${node.position.x}:${node.position.y}`)).size).toBe(
      modeScenes.length
    );
  });

  it('keeps Image guidance truthful and retains logic, input, variable, and markup coverage', () => {
    const scenario = createPlaygroundScenario();
    const image = scenario.nodes.find((node) => node.data.sceneMode === 'image')!;
    expect(image.data.image).toBeUndefined();
    expect(image.data.content).toContain('Add a non-sensitive local image');
    expect(image.data.content).not.toMatch(/bundled|prebuilt|playback/i);
    expect(scenario.variables?.length).toBeGreaterThanOrEqual(7);
    expect(scenario.computed?.length).toBeGreaterThan(0);
    expect(
      scenario.nodes.some((node) => getNodeOutputs(node).some((output) => !!output.input))
    ).toBe(true);
    expect(scenario.nodes.some((node) => (node.data.content ?? '').includes('{% callout'))).toBe(
      true
    );
  });
});

describe('Cynario Playground installation receipt', () => {
  it('creates one inspected stable copy and records its baseline receipt', async () => {
    await expect(ensurePlaygroundScenario()).resolves.toEqual({
      ok: true,
      kind: 'open',
      scenarioId: PLAYGROUND_SCENARIO_ID,
      created: true,
    });
    const receipt = JSON.parse(localStorage.getItem(PLAYGROUND_INSTALL_STATE_KEY)!);
    expect(receipt).toMatchObject({ v: 1, installedRevision: PLAYGROUND_FIXTURE_REVISION });
    expect(receipt.installedFingerprint).toMatch(/^sha256-[0-9a-f]{64}$/);
  });

  it('fails closed without overwriting a corrupt stable-ID copy', async () => {
    const corruptBody = '{corrupt-json';
    localStorage.setItem('cynario_scenario_index', JSON.stringify([PLAYGROUND_SCENARIO_ID]));
    localStorage.setItem(`cynario_scenario_${PLAYGROUND_SCENARIO_ID}`, corruptBody);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    await expect(ensurePlaygroundScenario()).resolves.toEqual({
      ok: false,
      message: 'The saved playground copy could not be read. It was not replaced.',
    });
    expect(localStorage.getItem(`cynario_scenario_${PLAYGROUND_SCENARIO_ID}`)).toBe(corruptBody);
    expect(localStorage.getItem(PLAYGROUND_INSTALL_STATE_KEY)).toBeNull();
  });

  it('reopens a current-revision copy without resetting edits', async () => {
    await ensurePlaygroundScenario();
    const saved = getScenario(PLAYGROUND_SCENARIO_ID)!;
    saveScenario({ ...saved, meta: { ...saved.meta, title: 'My edited playground' } });

    await expect(ensurePlaygroundScenario()).resolves.toEqual({
      ok: true,
      kind: 'open',
      scenarioId: PLAYGROUND_SCENARIO_ID,
      created: false,
    });
    expect(getScenario(PLAYGROUND_SCENARIO_ID)?.meta.title).toBe('My edited playground');
  });

  it('offers a safe update for an untouched old baseline', async () => {
    await installOldTrackedCopy();
    await expect(ensurePlaygroundScenario()).resolves.toMatchObject({
      ok: true,
      kind: 'refresh-offer',
      copyState: 'untouched',
      latestRevision: PLAYGROUND_FIXTURE_REVISION,
    });
  });

  it('preserves edited and legacy copies behind an explicit replacement offer', async () => {
    await installOldTrackedCopy(true);
    await expect(ensurePlaygroundScenario()).resolves.toMatchObject({
      ok: true,
      kind: 'refresh-offer',
      copyState: 'edited-or-unknown',
    });
    expect(getScenario(PLAYGROUND_SCENARIO_ID)?.meta.title).toBe('My edited playground');

    localStorage.removeItem(PLAYGROUND_INSTALL_STATE_KEY);
    await expect(ensurePlaygroundScenario()).resolves.toMatchObject({
      ok: true,
      kind: 'refresh-offer',
      copyState: 'edited-or-unknown',
    });
  });

  it('records keep only as offer suppression and never as a trusted baseline', async () => {
    await installOldTrackedCopy(true);
    expect(keepPlaygroundCopyThroughLatest()).toBe(true);
    await expect(ensurePlaygroundScenario()).resolves.toMatchObject({
      ok: true,
      kind: 'open',
      created: false,
    });
    const receipt = JSON.parse(localStorage.getItem(PLAYGROUND_INSTALL_STATE_KEY)!);
    expect(receipt.keptThroughRevision).toBe(PLAYGROUND_FIXTURE_REVISION);
    expect(receipt.installedRevision).toBe(PLAYGROUND_FIXTURE_REVISION - 1);
  });

  it('explicitly replaces the same stable entry without deleting unrelated scenarios', async () => {
    expect(saveScenario(otherScenario()).persisted).toBe(true);
    await installOldTrackedCopy(true);
    await expect(replacePlaygroundWithLatest()).resolves.toEqual({
      ok: true,
      scenarioId: PLAYGROUND_SCENARIO_ID,
    });

    expect(getScenario(PLAYGROUND_SCENARIO_ID)?.meta.title).toBe('Cynario Playground');
    expect(getScenario('other-scenario')?.meta.title).toBe('Other scenario');
    expect(
      getScenarios().filter((scenario) => scenario.id === PLAYGROUND_SCENARIO_ID)
    ).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem(PLAYGROUND_INSTALL_STATE_KEY)!)).toMatchObject({
      v: 1,
      installedRevision: PLAYGROUND_FIXTURE_REVISION,
    });
  });

  it('leaves the existing copy and receipt unchanged when Scenario saving fails', async () => {
    await installOldTrackedCopy(true);
    const oldScenario = localStorage.getItem(`cynario_scenario_${PLAYGROUND_SCENARIO_ID}`);
    const oldReceipt = localStorage.getItem(PLAYGROUND_INSTALL_STATE_KEY);
    const originalSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation((key, value) => {
      if (key === `cynario_scenario_${PLAYGROUND_SCENARIO_ID}`) {
        throw new DOMException('quota exceeded', 'QuotaExceededError');
      }
      return originalSetItem.call(localStorage, key, value);
    });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    await expect(replacePlaygroundWithLatest()).resolves.toEqual({
      ok: false,
      message: 'This browser could not update the playground. The current copy is unchanged.',
    });
    expect(localStorage.getItem(`cynario_scenario_${PLAYGROUND_SCENARIO_ID}`)).toBe(oldScenario);
    expect(localStorage.getItem(PLAYGROUND_INSTALL_STATE_KEY)).toBe(oldReceipt);
  });

  it('restores the exact prior copy when the replacement receipt cannot be saved', async () => {
    await installOldTrackedCopy(true);
    const oldScenario = localStorage.getItem(`cynario_scenario_${PLAYGROUND_SCENARIO_ID}`);
    const oldIndex = localStorage.getItem('cynario_scenario_index');
    const oldReceipt = localStorage.getItem(PLAYGROUND_INSTALL_STATE_KEY);
    const originalSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation((key, value) => {
      if (key === PLAYGROUND_INSTALL_STATE_KEY) {
        throw new DOMException('quota exceeded', 'QuotaExceededError');
      }
      return originalSetItem.call(localStorage, key, value);
    });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    await expect(replacePlaygroundWithLatest()).resolves.toEqual({
      ok: false,
      message:
        'This browser could not finish the playground update. The current copy is unchanged.',
    });
    expect(localStorage.getItem(`cynario_scenario_${PLAYGROUND_SCENARIO_ID}`)).toBe(oldScenario);
    expect(localStorage.getItem('cynario_scenario_index')).toBe(oldIndex);
    expect(localStorage.getItem(PLAYGROUND_INSTALL_STATE_KEY)).toBe(oldReceipt);
  });

  it('fails closed for corrupt or unavailable receipts and never downgrades a newer receipt', async () => {
    expect(saveScenario(createPlaygroundScenario()).persisted).toBe(true);
    localStorage.setItem(PLAYGROUND_INSTALL_STATE_KEY, '{bad json');
    await expect(ensurePlaygroundScenario()).resolves.toMatchObject({
      kind: 'refresh-offer',
      copyState: 'edited-or-unknown',
    });

    const originalGetItem = Storage.prototype.getItem;
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation((key) => {
      if (key === PLAYGROUND_INSTALL_STATE_KEY) {
        throw new DOMException('storage blocked', 'SecurityError');
      }
      return originalGetItem.call(localStorage, key);
    });
    await expect(ensurePlaygroundScenario()).resolves.toMatchObject({
      kind: 'refresh-offer',
      copyState: 'edited-or-unknown',
    });
    getItem.mockRestore();

    localStorage.setItem(
      PLAYGROUND_INSTALL_STATE_KEY,
      JSON.stringify({ v: 1, installedRevision: PLAYGROUND_FIXTURE_REVISION + 1 })
    );
    await expect(ensurePlaygroundScenario()).resolves.toMatchObject({
      kind: 'open',
      created: false,
    });
    expect(JSON.parse(localStorage.getItem(PLAYGROUND_INSTALL_STATE_KEY)!).installedRevision).toBe(
      PLAYGROUND_FIXTURE_REVISION + 1
    );
  });

  it('fails closed and leaves no playground when browser persistence fails', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota exceeded', 'QuotaExceededError');
    });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    await expect(ensurePlaygroundScenario()).resolves.toEqual({
      ok: false,
      message: 'This browser could not save the playground locally. Nothing was opened.',
    });
    expect(getScenario(PLAYGROUND_SCENARIO_ID)).toBeUndefined();
  });
});
