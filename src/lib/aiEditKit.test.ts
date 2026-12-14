import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020';
import { unzipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildAiContextPack, createAiContextExample } from './aiContextPack';
import { scenarioChangeTargetFingerprint } from './scenarioChanges/targetFingerprint';
import {
  AI_EDIT_KIT_FORMAT,
  AI_EDIT_KIT_PROFILE,
  AI_EDIT_KIT_SCENE_UPDATE_FIELDS,
  AI_EDIT_KIT_SCOPE,
  aiEditKitFilename,
  aiEditKitZip,
  assertAiEditKitFingerprint,
  buildAiEditKit,
} from './aiEditKit';
import {
  SCENE_MODE_VISUALS_GUIDANCE,
  UNCHANGED_SCENE_GUIDANCE,
  SLIDE_COLOR_GUIDANCE,
  SLIDE_FIT_GUIDANCE,
} from './scenarioChanges/authoringContext';
import type { Scenario } from '@/types/scenario';
import { SUPPORTED_SCENARIO_CHANGE_OPERATIONS } from '@/types/scenarioChange';

const decoder = new TextDecoder();
const schemaText = readFileSync('schemas/cynario-v3.schema.json', 'utf8');
const changeSchemaText = readFileSync('schemas/cynario-scenario-change-v1.schema.json', 'utf8');
const scenarioSchema = JSON.parse(schemaText);
const changeSchema = JSON.parse(changeSchemaText);

function ownedScenario(): Scenario {
  const scenario = structuredClone(createAiContextExample().scenario);
  scenario.id = '90000000-0000-4000-8000-000000000001';
  scenario.meta.title = 'Owned response drill';
  scenario.meta.created = '2026-08-25T10:00:00.000Z';
  scenario.meta.modified = '2026-08-25T10:05:00.000Z';
  scenario.nodes[0].data.perspectiveContext = 'PERSPECTIVE-CONTEXT-MARKER';
  scenario.nodes[0].data.presenterNotes = 'PRESENTER-NOTES-MARKER';
  scenario.nodes[0].data.aiGuidance = 'AI-GUIDANCE-MARKER';
  scenario.facilitation = {
    v: 1,
    runtimeSharingDefault: 'full',
    supportDocuments: [
      {
        id: '90000000-0000-4000-8000-000000000002',
        title: 'SUPPORT-DOCUMENT-TITLE-MARKER',
        content: 'SUPPORT-DOCUMENT-CONTENT-MARKER',
      },
    ],
  };
  return scenario;
}

afterEach(() => vi.restoreAllMocks());

describe('AI edit kit', () => {
  it('builds the exact deterministic file tree and manifest contract', async () => {
    const scenario = ownedScenario();
    const kit = await buildAiEditKit(scenario);

    expect(kit.format).toBe(AI_EDIT_KIT_FORMAT);
    expect(kit.format).toBe('cynario-ai-edit-kit/1');
    expect(kit.profile).toBe(AI_EDIT_KIT_PROFILE);
    expect(kit.profile).toBe('edit-scenario/1');
    expect(kit.filename).toBe('owned-response-drill-ai-edit-kit.zip');
    expect(kit.files.map((file) => file.path)).toEqual([
      'README.md',
      'instructions.md',
      'COPY-PASTE.txt',
      'target.json',
      'scenario/current-scenario.json',
      'scenario/entity-index.json',
      'contract/cynario-v3.schema.json',
      'contract/cynario-scenario-change-v1.schema.json',
      'examples/minimal-follow-up.cynario-change',
      'manifest.json',
    ]);
    expect(kit.manifest).toMatchObject({
      format: 'cynario-ai-edit-kit/1',
      profile: 'edit-scenario/1',
      contractVersion: '3.0',
      entrypoint: 'README.md',
      clipboardPayload: 'COPY-PASTE.txt',
      scenario: 'scenario/current-scenario.json',
      entityIndex: 'scenario/entity-index.json',
      returnContract: {
        format: 'cynario-scenario-change/1',
        transport: 'loose-cynario-change-files-selected-together',
        extension: '.cynario-change',
        cardinality: 'one-or-many',
        unsupportedTransport: '.cynario-changes.zip',
      },
    });
    expect(kit.manifest.files).toHaveLength(9);
    expect(kit.manifest.files.map((file) => file.path)).not.toContain('manifest.json');
    expect(kit.manifest.payloadFingerprint).toMatch(/^sha256-[a-f0-9]{64}$/);
    expect(kit.summary).toMatchObject({ scenes: 3, outputs: 2, paths: 2 });
    expect(kit.summary.payloadBytes).toBe(
      kit.manifest.files.reduce((total, file) => total + file.bytes, 0)
    );
  });

  it('explains every canvas preset from the current schema in both full authoring packs', async () => {
    const [kit, pack] = await Promise.all([buildAiEditKit(ownedScenario()), buildAiContextPack()]);
    const heading = '## Builder canvas appearance';
    for (const [artifact, path] of [
      [kit, 'instructions.md'],
      [pack, 'change-set-instructions.md'],
    ] as const) {
      const instructions = artifact.files.find((file) => file.path === path)?.text;
      expect(instructions).toContain(heading);
      expect(artifact.copyText).toContain(heading);
      const canvasBlock = instructions?.split(heading)[1]?.split('\n\n')[1];
      for (const preset of scenarioSchema.$defs.VisualPreset.enum as string[]) {
        expect(canvasBlock).toContain(`\`${preset}\`:`);
      }
      expect(canvasBlock).toContain('"op":"scene.update"');
      expect(canvasBlock).toContain('"set":{"visualPreset":"success"}');
    }
  });

  it('tells both AI packs to author Markdoc and never the legacy binding syntax', async () => {
    // Owner report 2026-11-30: an AI-made Scenario looked like "legacy markup".
    const [kit, pack] = await Promise.all([buildAiEditKit(ownedScenario()), buildAiContextPack()]);
    const create = pack.files.find((file) => file.path === 'instructions.md')?.text ?? '';
    expect(create).toContain('`{ "v": 1, "engine": "markdoc" }`');
    expect(create).toContain('Never use `{{ name }}` bindings');
    expect(createAiContextExample().scenario.settings?.markup).toEqual({ v: 1, engine: 'markdoc' });
    const edit = kit.files.find((file) => file.path === 'instructions.md')?.text ?? '';
    expect(edit).toContain('Change sets cannot change the engine.');
    expect(kit.copyText).toContain('never `{{ name }}`');
  });

  it('uses one canonical Scenario 3 snapshot for identity, fingerprint, index, and bytes', async () => {
    const scenario = ownedScenario();
    const build = buildAiEditKit(scenario);
    scenario.id = 'mutated-after-call';
    scenario.meta.title = 'Mutated after call';
    scenario.nodes[0].data.content = 'Mutated after the first await boundary.';
    const kit = await build;
    const currentText = kit.files.find(
      (file) => file.path === 'scenario/current-scenario.json'
    )?.text;

    expect(kit.scenario.id).toBe('90000000-0000-4000-8000-000000000001');
    expect(kit.scenario.version).toBe('3.0');
    expect(kit.target.scenarioId).toBe(kit.scenario.id);
    expect(kit.target.schemaVersion).toBe('3.0');
    expect(kit.target.baseFingerprint).toBe(await scenarioChangeTargetFingerprint(kit.scenario));
    expect(kit.entityIndex.target).toEqual({
      scenarioId: kit.target.scenarioId,
      schemaVersion: kit.target.schemaVersion,
      baseFingerprint: kit.target.baseFingerprint,
    });
    expect(JSON.parse(currentText ?? '{}')).toEqual(kit.scenario);
    expect(currentText).not.toContain('Mutated after');
    expect(JSON.parse(currentText ?? '{}')).not.toHaveProperty('scenario');
    expect(currentText?.indexOf('"edges"')).toBeLessThan(currentText?.indexOf('"id"') ?? -1);
  });

  it('canonicalizes legacy output and entry shapes while preserving the app root ID', async () => {
    const legacy = ownedScenario();
    legacy.version = '1.0';
    delete legacy.startNodeId;
    legacy.nodes[0].data.choices = [
      { id: 'legacy-output-1', label: 'Legacy first choice' },
      { id: 'legacy-output-2', label: 'Legacy second choice' },
    ];
    delete legacy.nodes[0].data.outputs;
    legacy.edges[0].sourceHandle = 'legacy-output-1';
    legacy.edges[1].sourceHandle = 'legacy-output-2';

    const kit = await buildAiEditKit(legacy);

    expect(kit.scenario.id).toBe('90000000-0000-4000-8000-000000000001');
    expect(kit.scenario.version).toBe('3.0');
    expect(kit.scenario.startNodeId).toBe(legacy.nodes[0].id);
    expect(kit.scenario.nodes[0].data.outputs?.map((output) => output.id)).toEqual([
      'legacy-output-1',
      'legacy-output-2',
    ]);
    expect(kit.scenario.nodes[0].data).not.toHaveProperty('choices');
    expect(kit.entityIndex.outputs.slice(0, 2).map((output) => output.id)).toEqual([
      'legacy-output-1',
      'legacy-output-2',
    ]);
  });

  it('ships exact authoritative schemas and a standalone schema-valid example', async () => {
    const kit = await buildAiEditKit(ownedScenario());
    const byPath = Object.fromEntries(kit.files.map((file) => [file.path, file.text]));
    const standaloneChangeSchema = JSON.parse(
      byPath['contract/cynario-scenario-change-v1.schema.json']
    );
    const validateScenario = new Ajv2020({ allErrors: true, strict: false }).compile(
      scenarioSchema
    );
    const validateStandaloneChange = new Ajv2020({ allErrors: true, strict: false }).compile(
      standaloneChangeSchema
    );
    const currentScenario = JSON.parse(byPath['scenario/current-scenario.json']);
    const example = JSON.parse(byPath['examples/minimal-follow-up.cynario-change']);

    expect(byPath['contract/cynario-v3.schema.json']).toBe(schemaText);
    expect(
      validateScenario({
        cynario: '3.0',
        exported: currentScenario.meta.modified,
        scenario: currentScenario,
      }),
      JSON.stringify(validateScenario.errors)
    ).toBe(true);
    expect(standaloneChangeSchema.$id).toBe(changeSchema.$id);
    expect(standaloneChangeSchema.$defs).toHaveProperty('ScenarioNode');
    expect(byPath['contract/cynario-scenario-change-v1.schema.json']).not.toContain(
      'https://cynar.io/schemas/cynario-v3.schema.json#/$defs/'
    );
    expect(validateStandaloneChange(example), JSON.stringify(validateStandaloneChange.errors)).toBe(
      true
    );
    expect(example.operations.map((operation: { op: string }) => operation.op).sort()).toEqual(
      ['scene.add', 'scene.update', 'output.add', 'path.connect'].sort()
    );
  });

  it('orders the complete clipboard payload and enforces the edit-only boundary', async () => {
    const kit = await buildAiEditKit(ownedScenario());
    const sections = [
      'AUTHORITATIVE EDIT INSTRUCTIONS',
      'EXACT TARGET',
      'ENTITY INDEX',
      'COMPLETE CANONICAL SCENARIO',
      'AUTHORITATIVE SCENARIO CHANGE SET SCHEMA',
      'AUTHORITATIVE SCENARIO SCHEMA',
      'SCHEMA-VALID ILLUSTRATIVE CHANGE SET EXAMPLE',
      'EDIT REQUEST',
    ];
    const offsets = sections.map((section) => kit.copyText.indexOf(section));
    const instructions = kit.files.find((file) => file.path === 'instructions.md')?.text ?? '';
    const readme = kit.files.find((file) => file.path === 'README.md')?.text ?? '';

    expect(offsets.every((offset) => offset >= 0)).toBe(true);
    expect(offsets).toEqual([...offsets].sort((left, right) => left - right));
    expect(kit.files.find((file) => file.path === 'COPY-PASTE.txt')?.text).toBe(kit.copyText);
    expect(instructions).toContain('Do not return a complete `.cynario` file');
    for (const guidance of [instructions, kit.copyText]) {
      expect(guidance).toContain('Use inline SVG in Scene or slide content');
      expect(guidance).toContain('https://cynar.io/docs/slides-for-ai#what-slides-accept');
      expect(guidance).toContain(SLIDE_COLOR_GUIDANCE);
      expect(guidance).toContain(SLIDE_FIT_GUIDANCE);
      expect(guidance).toContain('Do not set fixed pixel padding, margins or gaps');
      expect(guidance).toContain('data-fit="keep"');
      expect(guidance).toContain('data-fit="first"');
      expect(guidance).toContain("keep a slide's layout the same on every step");
      expect(guidance).toContain(SCENE_MODE_VISUALS_GUIDANCE);
      expect(guidance).toContain(UNCHANGED_SCENE_GUIDANCE);
      expect(guidance).toContain(
        'Omit Scenes you do not change and never resend unchanged values.'
      );
    }
    expect(instructions).toContain('add-escalation-scene.cynario-change');
    expect(instructions).toContain('one JSON code fence per object');
    expect(instructions).toContain('Never force, apply anyway, rebase, partially apply');
    expect(instructions).toContain(
      'Never delete a structural entity, rename an ID, rewire an existing Path'
    );
    for (const operation of ['scene.add', 'scene.update', 'output.add', 'path.connect']) {
      expect(instructions).toContain(operation);
    }
    expect(readme).toContain('context packaging, not an import artifact');
    expect(readme).toContain('cannot import this ZIP');
    expect(readme).toContain('illustrative');
    expect(kit.copyText).not.toMatch(/ChatGPT|Claude|Gemini|Copilot/i);
  });

  it('keeps the author-facing scope summary inside the released change-set v1 contract', async () => {
    expect([...AI_EDIT_KIT_SCOPE.operations]).toEqual([...SUPPORTED_SCENARIO_CHANGE_OPERATIONS]);
    expect(AI_EDIT_KIT_SCOPE.can).toHaveLength(4);
    const allScope = [...AI_EDIT_KIT_SCOPE.can, ...AI_EDIT_KIT_SCOPE.cannot].join(' ');
    for (const word of ['Delete', 'Rewire', 'variables', 'logic rules']) {
      expect(allScope).toContain(word);
    }
    expect(AI_EDIT_KIT_SCOPE.can.some((line) => /delete|rewire|variable/i.test(line))).toBe(false);
    expect(AI_EDIT_KIT_SCENE_UPDATE_FIELDS).toEqual([
      'title',
      'content',
      'contentType',
      'sceneMode',
      'type',
      'position',
      'visualPreset',
      'perspectiveContext',
      'presenterNotes',
      'aiGuidance',
    ]);
    const kit = await buildAiEditKit(ownedScenario());
    const instructions = kit.files.find((file) => file.path === 'instructions.md')?.text ?? '';
    expect(instructions).toContain(
      'Never delete a structural entity, rename an ID, rewire an existing Path'
    );
    expect(instructions).toContain('logic rules, branches');
    expect(instructions).toContain('are read-only comprehension aids');
    expect(instructions).toContain('A complete Scenario is a replacement candidate');
  });

  it('declares complete-Scenario disclosure and exact privacy exclusions without redaction claims', async () => {
    const scenario = ownedScenario();
    scenario.nodes[0].data.video = {
      src: 'https://author.example/video?token=authored-secret',
    };
    const kit = await buildAiEditKit(scenario);
    const allText = kit.files.map((file) => file.text).join('\n');

    expect(kit.manifest.privacy).toMatchObject({
      includes: [
        'complete-canonical-scenario-text',
        'authored-asset-references',
        'authored-facilitation-context',
      ],
      assetBinaryBytes: 'excluded-not-read',
      provenance: 'decision-input-only-never-serialized',
      generatorAccess: { input: 'scenario-value-only', reads: [], network: 'none' },
      sensitiveScenarioText: 'included-as-authored-no-secret-scanning-or-redaction',
    });
    expect(kit.manifest.privacy.excludes).toEqual(
      expect.arrayContaining([
        'asset-binary-bytes',
        'scenario-provenance-records',
        'play-logs',
        'presentation-event-history',
        'learner-answers-and-captures',
        'browser-storage-contents',
        'provider-configuration',
        'chat-history',
      ])
    );
    expect(allText).toContain('https://author.example/video?token=authored-secret');
    expect(allText).toContain('PERSPECTIVE-CONTEXT-MARKER');
    expect(allText).toContain('PRESENTER-NOTES-MARKER');
    expect(allText).toContain('AI-GUIDANCE-MARKER');
    expect(allText).toContain('SUPPORT-DOCUMENT-TITLE-MARKER');
    expect(allText).toContain('SUPPORT-DOCUMENT-CONTENT-MARKER');
    expect(allText).toContain('ordinary Player omits them');
    expect(allText).toContain(
      'Scenario support documents, and the runtime-sharing default are read-only'
    );
    expect(allText).toContain('does not claim secret scanning or redaction');
    expect(allText).not.toContain('cynario_playlog_');
    expect(allText).not.toContain('scenario-provenance/1');
  });

  it('does not read browser storage or network APIs', async () => {
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage access is forbidden');
    });
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('network forbidden'));

    await expect(buildAiEditKit(ownedScenario())).resolves.toMatchObject({
      format: 'cynario-ai-edit-kit/1',
    });
    expect(getItem).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('produces byte-identical files, manifest, copy text, and sorted ZIP members', async () => {
    const first = await buildAiEditKit(ownedScenario());
    const second = await buildAiEditKit(ownedScenario());
    const firstZip = aiEditKitZip(first);
    const secondZip = aiEditKitZip(second);
    const members = unzipSync(firstZip);

    expect(first.files).toEqual(second.files);
    expect(first.manifest).toEqual(second.manifest);
    expect(first.copyText).toBe(second.copyText);
    expect(firstZip).toEqual(secondZip);
    expect(Object.keys(members)).toEqual([...Object.keys(members)].sort());
    expect(Object.keys(members).sort()).toEqual(first.files.map((file) => file.path).sort());
    expect(JSON.parse(decoder.decode(members['manifest.json']))).toEqual(first.manifest);
    expect(decoder.decode(members['COPY-PASTE.txt'])).toBe(first.copyText);
    for (const descriptor of first.manifest.files) {
      const member = first.files.find((file) => file.path === descriptor.path);
      expect(member).toMatchObject(descriptor);
      expect(Buffer.byteLength(member?.text ?? '', 'utf8')).toBe(descriptor.bytes);
      expect(
        createHash('sha256')
          .update(member?.text ?? '')
          .digest('hex')
      ).toBe(descriptor.sha256);
    }
  });

  it('fails closed on canonicalization and expected-fingerprint errors', async () => {
    const future = ownedScenario();
    future.version = '99.0';
    await expect(buildAiEditKit(future)).rejects.toThrow(/newer than .*supports/);

    const invalid = ownedScenario();
    invalid.nodes = [];
    await expect(buildAiEditKit(invalid)).rejects.toThrow(/Scenario receipt is invalid/);

    const kit = await buildAiEditKit(ownedScenario());
    expect(() => assertAiEditKitFingerprint(kit, `sha256-${'0'.repeat(64)}`)).toThrow(
      /fingerprint mismatch/
    );
    expect(() => assertAiEditKitFingerprint(kit, kit.target.baseFingerprint)).not.toThrow();
  });

  it('uses the required filename fallback', () => {
    expect(aiEditKitFilename('')).toBe('scenario-ai-edit-kit.zip');
    expect(aiEditKitFilename('***')).toBe('scenario-ai-edit-kit.zip');
    expect(aiEditKitFilename('Incident Response: Tabletop')).toBe(
      'incident-response-tabletop-ai-edit-kit.zip'
    );
  });
});
