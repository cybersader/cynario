/**
 * Acceptance check for schemas/cynario-v3.schema.json: the bundled sample
 * scenarios, wrapped exactly as exportScenario writes them, must validate
 * against the generated schema. The schema is generated from the TypeScript
 * types (scripts/gen-schema.mjs), so a failure here means the schema is wrong
 * (regenerate / fix the types) — never that a legitimate sample is wrong.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import Ajv2020 from 'ajv/dist/2020';
import { exportScenario } from '@/lib/storage';
import { validateScenario } from '@/lib/validateScenario';
import { validateCurrentScenarioContract } from '@/lib/scenarioChanges/validation';
import { FACILITATION_SUPPORT_DOCUMENT_AGGREGATE_MAX_LENGTH } from '@/types/scenario';
import {
  createSampleScenario,
  createLogicSampleScenario,
  createMarkupBakeoffScenario,
} from '@/lib/sampleScenario';

// Repo-relative (vitest runs from the repo root — same idiom as import-gate.test.ts).
const schema = JSON.parse(readFileSync('schemas/cynario-v3.schema.json', 'utf8'));

const ajv = new Ajv2020({ allErrors: true, strict: false });
const validate = ajv.compile(schema);

const samples: Record<string, () => import('@/types/scenario').Scenario> = {
  createSampleScenario,
  createLogicSampleScenario,
  createMarkupBakeoffScenario,
};

describe('cynario-v3.schema.json', () => {
  for (const [name, make] of Object.entries(samples)) {
    it(`accepts the exported ${name} output`, () => {
      // exportScenario produces the real CynarioFile wrapper the schema types.
      const file = JSON.parse(exportScenario(make()));
      const ok = validate(file);
      if (!ok) throw new Error(ajv.errorsText(validate.errors, { separator: '\n' }));
      expect(ok).toBe(true);
    });
  }

  it('accepts the strict versioned markup declaration and rejects corrupt stamps', () => {
    const file = JSON.parse(exportScenario(createSampleScenario()));
    file.scenario.settings = {
      ...file.scenario.settings,
      markup: { v: 1, engine: 'markdoc' },
    };
    expect(validate(file)).toBe(true);

    file.scenario.settings.markup.v = 2;
    expect(validate(file)).toBe(false);

    file.scenario.settings.markup = { v: 1, engine: 'liquid' };
    expect(validate(file)).toBe(false);

    file.scenario.settings.markup = { v: 1, engine: 'markdoc', execute: true };
    expect(validate(file)).toBe(false);
  });

  it('accepts the additive Scenario cover shape and rejects unknown cover keys', () => {
    const file = JSON.parse(exportScenario(createSampleScenario()));
    file.scenario.meta.cover = {
      image: `asset:sha256-${'a'.repeat(64)}`,
      focalPoint: { x: 0.25, y: 0.75 },
    };
    expect(validate(file)).toBe(true);

    file.scenario.meta.cover.href = 'https://example.com/cover.png';
    expect(validate(file)).toBe(false);

    delete file.scenario.meta.cover.href;
    file.scenario.meta.cover.image = 'https://example.com/cover.png';
    expect(validate(file)).toBe(false);
  });

  it('accepts the additive Image Scene contract and rejects invalid geometry', () => {
    const file = JSON.parse(exportScenario(createSampleScenario()));
    const node = file.scenario.nodes[0];
    node.data.sceneMode = 'image';
    node.data.image = {
      v: 1,
      src: `asset:sha256-${'b'.repeat(64)}`,
      accessibility: { kind: 'described', description: 'A server rack' },
    };
    node.data.outputs = [
      {
        id: 'hotspot',
        type: 'button',
        label: 'Inspect',
        presentations: {
          image: {
            v: 2,
            geometry: { kind: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
          },
        },
      },
    ];
    expect(validate(file)).toBe(true);

    node.data.image.accessibility.description = 'First rack row\nSecond rack row';
    expect(validate(file)).toBe(true);

    node.data.outputs[0].presentations.image.geometry.width = 0;
    expect(validate(file)).toBe(false);

    node.data.outputs[0].presentations.image.geometry.width = 0.3;
    node.data.image.accessibility.description = '   ';
    expect(validate(file)).toBe(false);
  });

  it('accepts canonical Image/Video polygons and rejects legacy or malformed current shapes', () => {
    const file = JSON.parse(exportScenario(createSampleScenario()));
    const node = file.scenario.nodes[0];
    node.data.outputs = [
      {
        id: 'image-polygon',
        type: 'button',
        label: 'Inspect',
        presentations: {
          image: {
            v: 2,
            geometry: {
              kind: 'polygon',
              points: [
                { x: 0.1, y: 0.1 },
                { x: 0.8, y: 0.1 },
                { x: 0.4, y: 0.8 },
              ],
            },
          },
        },
      },
      {
        id: 'video-polygon',
        type: 'area',
        label: 'Console',
        presentations: {
          video: {
            v: 1,
            geometry: {
              kind: 'polygon',
              points: [
                { x: 0.2, y: 0.2 },
                { x: 0.7, y: 0.2 },
                { x: 0.7, y: 0.7 },
                { x: 0.2, y: 0.7 },
              ],
            },
            start: 2,
            end: null,
          },
        },
      },
    ];
    expect(validate(file)).toBe(true);

    node.data.outputs[0].presentations.image.geometry.points[0] = [0.1, 0.1];
    expect(validate(file)).toBe(false);
    node.data.outputs[0].presentations.image.geometry.points[0] = { x: 0.1, y: 0.1 };
    node.data.outputs[1].presentations.video.v = 2;
    expect(validate(file)).toBe(false);
  });

  it('pins both wrapper and Scenario version to the current 3.0 contract', () => {
    const file = JSON.parse(exportScenario(createSampleScenario()));
    expect(validate(file)).toBe(true);
    file.cynario = '2.1';
    expect(validate(file)).toBe(false);
    file.cynario = '3.0';
    file.scenario.version = '2.1';
    expect(validate(file)).toBe(false);
  });

  it('round-trips scenario-level ending statuses and their per-ending references', () => {
    const scenario = createSampleScenario();
    scenario.statuses = [
      {
        id: 'contained',
        name: 'Contained',
        semanticType: 'success',
        colour: '#0d9488',
      },
    ];
    scenario.nodes[scenario.nodes.length - 1].data.outcome = {
      type: 'success',
      statusId: 'contained',
    };

    const file = JSON.parse(exportScenario(scenario));
    expect(validate(file)).toBe(true);
    expect(file.scenario.statuses).toEqual(scenario.statuses);
    expect(file.scenario.nodes.at(-1).data.outcome.statusId).toBe('contained');

    file.scenario.statuses[0].colour = 'javascript:alert(1)';
    expect(validate(file)).toBe(false);
  });

  it('matches runtime validation for astral Unicode facilitation lengths', () => {
    const file = JSON.parse(exportScenario(createSampleScenario()));
    file.scenario.nodes[0].data.perspectiveContext = '😀'.repeat(9_000);
    file.scenario.facilitation = {
      v: 1,
      supportDocuments: [
        {
          id: '00000000-0000-4000-8000-000000000001',
          title: 'Unicode reference',
          content: '😀'.repeat(40_000),
        },
      ],
    };

    expect(validate(file)).toBe(true);
    expect(validateScenario(file.scenario).ok).toBe(true);
  });

  it('accepts strict Decision presentation defaults/overrides and rejects contract expansion', () => {
    const file = JSON.parse(exportScenario(createSampleScenario()));
    file.scenario.settings = {
      ...file.scenario.settings,
      presentation: {
        decision: { v: 1, width: 'wide', density: 'compact', placement: 'docked' },
      },
    };
    file.scenario.nodes[0].data.presentation = {
      decision: { v: 1, width: 'narrow', placement: 'after-content' },
    };
    expect(validate(file)).toBe(true);

    file.scenario.settings.presentation.decision.choiceStyle = 'cards';
    expect(validate(file)).toBe(false);
    delete file.scenario.settings.presentation.decision.choiceStyle;
    file.scenario.nodes[0].data.presentation.slides = { v: 1, width: 'wide' };
    expect(validate(file)).toBe(false);
    delete file.scenario.nodes[0].data.presentation.slides;
    file.scenario.nodes[0].data.presentation.decision.v = 2;
    expect(validate(file)).toBe(false);
  });

  it('round-trips Reading and Media presentation at both levels', () => {
    const file = JSON.parse(exportScenario(createSampleScenario()));
    file.scenario.settings = {
      ...file.scenario.settings,
      presentation: {
        reading: { v: 1, width: 'full', textSize: 'x-large', spacing: 'loose' },
        media: { v: 1, fit: 'cover', aspect: '16:9', height: 'tall' },
      },
    };
    file.scenario.nodes[0].data.presentation = {
      reading: { v: 1, textSize: 'compact' },
      media: { v: 1, height: 'short' },
    };
    expect(validate(file)).toBe(true);
    expect(validateScenario(file.scenario).ok).toBe(true);

    for (const bad of [
      () => (file.scenario.settings.presentation.reading.width = 'enormous'),
      () => (file.scenario.settings.presentation.media.aspect = '16:10'),
      () => (file.scenario.settings.presentation.reading.lineHeight = 1.9),
      () => (file.scenario.nodes[0].data.presentation.media.v = 2),
    ]) {
      const snapshot = structuredClone(file.scenario.settings.presentation);
      const nodeSnapshot = structuredClone(file.scenario.nodes[0].data.presentation);
      bad();
      expect(validate(file)).toBe(false);
      file.scenario.settings.presentation = snapshot;
      file.scenario.nodes[0].data.presentation = nodeSnapshot;
    }
  });

  it('round-trips the watch gate and the Back policy, and rejects a weakened gate', () => {
    const file = JSON.parse(exportScenario(createSampleScenario()));
    file.scenario.settings = { ...file.scenario.settings, allowBackNavigation: false };
    file.scenario.nodes[0].data.sceneMode = 'video';
    file.scenario.nodes[0].data.video = {
      src: 'https://example.invalid/clip.mp4',
      startAt: 2,
      endAt: 40,
      requireWatch: { v: 1 },
    };
    file.scenario.nodes[0].data.backPolicy = 'deny';
    expect(validate(file)).toBe(true);
    expect(validateScenario(file.scenario).ok).toBe(true);

    // The requirement carries NO threshold and NO fail-open switch, so there is
    // no authored shortcut for an importer to introduce.
    file.scenario.nodes[0].data.video.requireWatch.minCoverage = 0.5;
    expect(validate(file)).toBe(false);
    delete file.scenario.nodes[0].data.video.requireWatch.minCoverage;
    file.scenario.nodes[0].data.video.requireWatch.onUnavailable = 'allow';
    expect(validate(file)).toBe(false);
    delete file.scenario.nodes[0].data.video.requireWatch.onUnavailable;
    file.scenario.nodes[0].data.backPolicy = 'sometimes';
    expect(validate(file)).toBe(false);
  });

  it('accepts Presenter Slice 1 fields and rejects canonical nulls or unknown keys', () => {
    const file = JSON.parse(exportScenario(createSampleScenario()));
    file.scenario.nodes[0].data.perspectiveContext = 'Participant view';
    file.scenario.nodes[0].data.presenterNotes = 'Pause before revealing the next scene.';
    file.scenario.nodes[0].data.aiGuidance = 'Watch for premature escalation.';
    file.scenario.facilitation = {
      v: 1,
      runtimeSharingDefault: 'participant-visible',
      supportDocuments: [
        {
          id: '00000000-0000-4000-8000-000000000001',
          title: 'Runbook',
          content: 'Reference material',
        },
      ],
    };
    expect(validate(file)).toBe(true);

    file.scenario.nodes[0].data.presenterNotes = null;
    expect(validate(file)).toBe(false);
    file.scenario.nodes[0].data.presenterNotes = 'Notes';

    file.scenario.facilitation.supportDocuments[0].unexpected = true;
    expect(validate(file)).toBe(false);
    delete file.scenario.facilitation.supportDocuments[0].unexpected;

    file.scenario.facilitation.runtimeSharingDefault = null;
    expect(validate(file)).toBe(false);
  });

  it('allows one support document to use the entire shared budget in both schema projections', () => {
    const file = JSON.parse(exportScenario(createSampleScenario()));
    const body = 'x'.repeat(FACILITATION_SUPPORT_DOCUMENT_AGGREGATE_MAX_LENGTH - 1) + '🌐';
    const document = { id: '00000000-0000-4000-8000-000000000001', title: 'Guide', content: body };
    file.scenario.facilitation = { v: 1, supportDocuments: [document] };
    expect(validate(file)).toBe(true);
    expect(validateCurrentScenarioContract(file.scenario).ok).toBe(true);
    document.content += 'x';
    expect(validate(file)).toBe(false);
    expect(validateCurrentScenarioContract(file.scenario).ok).toBe(false);
  });
});
