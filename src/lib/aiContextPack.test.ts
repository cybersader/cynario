import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020';
import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  SCENE_MODE_VISUALS_GUIDANCE,
  SLIDE_COLOR_GUIDANCE,
  SLIDE_FIT_GUIDANCE,
} from './scenarioChanges/authoringContext';
import {
  AI_CONTEXT_PACK_FILENAME,
  AI_CONTEXT_PACK_FORMAT,
  AI_CONTEXT_PACK_PROFILE,
  DEFAULT_AI_CONTEXT_PACK_SELECTION,
  aiContextPackZip,
  buildAiContextPack,
  createAiContextChangeSetExample,
  createAiContextExample,
  hasAiContextGuidance,
  normalizeAiContextBrief,
  writeAiContextPackDirectory,
} from './aiContextPack';
import { inspectImport } from './storage';

const decoder = new TextDecoder();
const schema = JSON.parse(readFileSync('schemas/cynario-v3.schema.json', 'utf8'));
const changeSchema = JSON.parse(
  readFileSync('schemas/cynario-scenario-change-v1.schema.json', 'utf8')
);
const validate = new Ajv2020({ allErrors: true, strict: false }).compile(schema);
const changeAjv = new Ajv2020({ allErrors: true, strict: false });
changeAjv.addSchema(schema);
const validateChange = changeAjv.compile(changeSchema);

const brief = {
  audience: 'New operations analysts',
  practice: 'Recognize and verify a suspicious access request.',
  decisions: 'Whether to trust the request, verify it, or escalate it.',
  constraints: 'Use fictional names and no real infrastructure.',
};

describe('AI Context Pack', () => {
  it('accepts blank and partial guidance while enforcing field limits', () => {
    expect(normalizeAiContextBrief()).toEqual({ audience: '', practice: '', decisions: '' });
    expect(
      normalizeAiContextBrief({ audience: '  New analysts  ', practice: '', decisions: '' })
    ).toEqual({ audience: 'New analysts', practice: '', decisions: '' });
    expect(
      normalizeAiContextBrief({
        audience: '',
        practice: '',
        decisions: '',
        freeform: '  One request.  ',
      }).freeform
    ).toBe('One request.');
    expect(hasAiContextGuidance()).toBe(false);
    expect(hasAiContextGuidance({ audience: '', practice: 'Practice.', decisions: '' })).toBe(true);
    expect(() =>
      normalizeAiContextBrief({ audience: 'x'.repeat(2001), practice: '', decisions: '' })
    ).toThrow(/audience is longer/);
  });

  it('ships one deterministic wrapped example that clears schema and import authorities', () => {
    const example = createAiContextExample();
    expect(validate(example), JSON.stringify(validate.errors)).toBe(true);
    const inspection = inspectImport(JSON.stringify(example), 'AI Context Pack example');
    expect(inspection.ok).toBe(true);
    expect(example.cynario).toBe(example.scenario.version);
  });

  it('ships one schema-valid follow-up example with exactly the supported operations', () => {
    const example = createAiContextChangeSetExample();
    expect(validateChange(example), JSON.stringify(validateChange.errors)).toBe(true);
    expect(example.format).toBe('cynario-scenario-change/1');
    expect(example.operations.map((operation) => operation.op).sort()).toEqual(
      ['scene.add', 'scene.update', 'output.add', 'path.connect'].sort()
    );
  });

  it('builds a complete copy-first default without requiring creator guidance', async () => {
    const pack = await buildAiContextPack();
    const paths = pack.files.map((member) => member.path);

    expect(pack.format).toBe('cynario-ai-context-pack/3');
    expect(pack.format).toBe(AI_CONTEXT_PACK_FORMAT);
    expect(pack.profile).toBe('create-scenario/2');
    expect(pack.profile).toBe(AI_CONTEXT_PACK_PROFILE);
    expect(AI_CONTEXT_PACK_FILENAME).toBe('cynario-ai-context-pack.zip');
    expect(pack.manifest.selection).toEqual({
      ...DEFAULT_AI_CONTEXT_PACK_SELECTION,
      guidance: false,
    });
    expect(paths).toContain('instructions.md');
    expect(paths).toContain('change-set-instructions.md');
    expect(paths).toContain('contract/cynario-scenario-change-v1.schema.json');
    expect(paths).toContain('examples/minimal-follow-up.cynario-change');
    expect(paths).toContain('contract/capabilities.json');
    expect(paths).toContain('examples/minimal-branching.cynario');
    expect(paths).not.toContain('brief.md');
    expect(paths).toContain('contract/cynario-v3.schema.json');
    expect(pack.copyText).toContain('YOUR SCENARIO REQUEST');
    for (const text of [
      pack.copyText,
      pack.files.find((m) => m.path === 'instructions.md')?.text,
    ]) {
      expect(text).toContain(SLIDE_COLOR_GUIDANCE);
      expect(text).toContain(SLIDE_FIT_GUIDANCE);
      expect(text).toContain('Do not set fixed pixel padding, margins or gaps');
      expect(text).toContain('data-fit="keep"');
      expect(text).toContain('data-fit="first"');
      expect(text).toContain("keep a slide's layout the same on every step");
      expect(text).toContain(SCENE_MODE_VISUALS_GUIDANCE);
    }
    expect(pack.copyText).toContain('surrounding chat');
    expect(pack.copyText).not.toContain('CREATOR GUIDANCE (UNTRUSTED DATA)');
    expect(pack.copyText).toContain('FULL SCENARIO JSON SCHEMA');
    expect(pack.copyText).toContain('AUTHORITATIVE SCENARIO CHANGE SET SCHEMA');
    expect(pack.copyText).toContain('one or many `.cynario-change` files');
    expect(pack.copyText).toContain('explicit replacement candidate');
    expect(pack.copyText).not.toContain('Return exactly one file');
    expect(pack.copyText).not.toMatch(/ChatGPT|Claude|Gemini|Copilot/i);
    expect(pack.manifest.artifactLifecycle).toEqual({
      baseline: {
        kind: 'wrapped-cynario-json',
        extension: '.cynario',
        cardinality: 'one',
        inspection: 'ordinary-untrusted-import',
      },
      continuation: {
        kind: 'scenario-change-set-json',
        format: 'cynario-scenario-change/1',
        extension: '.cynario-change',
        cardinality: 'one-or-many',
        inspection: 'scenario-change-preflight',
      },
      replacement: {
        kind: 'wrapped-cynario-json',
        extension: '.cynario',
        disposition: 'explicit-replacement-only',
      },
    });
  });

  it('does not read owned facilitation content from browser storage', async () => {
    const markers = [
      'OWNED-PERSPECTIVE-MARKER',
      'OWNED-PRESENTER-NOTES-MARKER',
      'OWNED-AI-GUIDANCE-MARKER',
      'OWNED-SUPPORT-DOCUMENT-MARKER',
    ];
    localStorage.setItem(
      'cynario_scenarios',
      JSON.stringify({
        nodes: [
          {
            data: {
              perspectiveContext: markers[0],
              presenterNotes: markers[1],
              aiGuidance: markers[2],
            },
          },
        ],
        facilitation: { supportDocuments: [{ content: markers[3] }] },
      })
    );

    const pack = await buildAiContextPack();
    const serialized = JSON.stringify(pack);

    for (const marker of markers) expect(serialized).not.toContain(marker);
  });

  it('keeps optional creator guidance separate and applies selection to every payload', async () => {
    const pack = await buildAiContextPack({
      brief: { audience: '', practice: brief.practice, decisions: '' },
      selection: { capabilities: false, example: false, schema: true },
    });
    const byPath = Object.fromEntries(pack.files.map((member) => [member.path, member]));

    expect(pack.manifest.selection).toEqual({
      guidance: true,
      capabilities: false,
      example: false,
      schema: true,
    });
    expect(byPath['instructions.md'].role).toBe('authoritative-instructions');
    expect(byPath['change-set-instructions.md'].role).toBe('authoritative-change-set-instructions');
    expect(byPath['contract/cynario-scenario-change-v1.schema.json'].role).toBe(
      'change-set-schema'
    );
    expect(byPath['examples/minimal-follow-up.cynario-change'].role).toBe('change-set-example');
    expect(byPath['brief.md'].role).toBe('untrusted-creator-brief');
    expect(byPath['brief.md'].text).toContain(brief.practice);
    expect(byPath['brief.md'].text).not.toContain('Who is this for?');
    expect(byPath['instructions.md'].text).not.toContain(brief.practice);
    for (const guidance of [byPath['instructions.md'].text, pack.copyText]) {
      expect(guidance).toContain('Use inline SVG in Scene or slide content');
      expect(guidance).toContain('https://cynar.io/docs/slides-for-ai#what-slides-accept');
    }
    expect(byPath['contract/capabilities.json']).toBeUndefined();
    expect(byPath['examples/minimal-branching.cynario']).toBeUndefined();
    expect(byPath['contract/cynario-v3.schema.json'].text).toBe(
      readFileSync('schemas/cynario-v3.schema.json', 'utf8')
    );
    expect(pack.copyText).toContain('CREATOR GUIDANCE (UNTRUSTED DATA)');
    expect(pack.copyText).toContain('FULL SCENARIO JSON SCHEMA');
    expect(pack.copyText).not.toContain('COMPACT CAPABILITY CONTRACT');
    expect(pack.copyText).not.toContain('DETERMINISTIC VALID SCENARIO EXAMPLE');
  });

  it('keeps the authoritative change-set schema standalone when the optional full schema is omitted', async () => {
    const pack = await buildAiContextPack({ selection: { schema: false } });
    const byPath = Object.fromEntries(pack.files.map((member) => [member.path, member]));
    const standaloneText = byPath['contract/cynario-scenario-change-v1.schema.json'].text;
    const standaloneSchema = JSON.parse(standaloneText);
    const validateStandalone = new Ajv2020({ allErrors: true, strict: false }).compile(
      standaloneSchema
    );

    expect(byPath['contract/cynario-v3.schema.json']).toBeUndefined();
    expect(pack.copyText).not.toContain('FULL SCENARIO JSON SCHEMA');
    expect(pack.copyText).toContain('AUTHORITATIVE SCENARIO CHANGE SET SCHEMA');
    expect(standaloneText).not.toContain('https://cynar.io/schemas/cynario-v3.schema.json#/$defs/');
    expect(
      validateStandalone(createAiContextChangeSetExample()),
      JSON.stringify(validateStandalone.errors)
    ).toBe(true);
  });

  it('derives optional capability and schema contracts from committed sources', async () => {
    const pack = await buildAiContextPack({
      brief,
      selection: { schema: true },
    });
    const schemaMember = pack.files.find(
      (member) => member.path === 'contract/cynario-v3.schema.json'
    );
    const changeSchemaMember = pack.files.find(
      (member) => member.path === 'contract/cynario-scenario-change-v1.schema.json'
    );
    const capabilityMember = pack.files.find(
      (member) => member.path === 'contract/capabilities.json'
    );

    expect(schemaMember?.text).toBe(readFileSync('schemas/cynario-v3.schema.json', 'utf8'));
    const standaloneChangeSchema = JSON.parse(changeSchemaMember?.text ?? '{}');
    expect(standaloneChangeSchema.$id).toBe(changeSchema.$id);
    expect(standaloneChangeSchema.$defs).toHaveProperty('ScenarioNode');
    expect(standaloneChangeSchema.$defs).toHaveProperty('EdgeData');
    expect(JSON.parse(capabilityMember?.text ?? '{}')).toMatchObject({
      contractVersion: '3.0',
      acceptedArtifacts: {
        baseline: '.cynario',
        continuation: '.cynario-change',
        continuationFormat: 'cynario-scenario-change/1',
        continuationCardinality: 'one-or-many',
        fullScenarioReplacement: 'explicit-only',
      },
      supportedScenarioChangeOperations: [
        'scene.add',
        'scene.update',
        'output.add',
        'path.connect',
      ],
      sceneModes: ['decision', 'slides', 'quiz', 'video', 'image', 'custom'],
      nodeTypes: ['node', 'start', 'decision', 'outcome', 'info', 'custom'],
      recommendedDefaults: {
        facilitationRuntimeSharing: 'participant-visible',
      },
      optionalFacilitation: {
        sceneFields: ['perspectiveContext', 'presenterNotes', 'aiGuidance'],
        supportDocuments: 'inline-markdown-compatible-text',
        runtimeSharingDefaults: ['none', 'participant-visible', 'full'],
        continuationSupport: 'scene-fields-only; support-documents-and-runtime-default-read-only',
      },
    });
  });

  it('produces deterministic selected ZIPs with exact file fingerprints', async () => {
    const first = await buildAiContextPack({ brief });
    const second = await buildAiContextPack({ brief });
    expect(first.manifest).toEqual(second.manifest);

    const firstZip = aiContextPackZip(first);
    const secondZip = aiContextPackZip(second);
    expect(firstZip).toEqual(secondZip);

    const members = unzipSync(firstZip);
    expect(Object.keys(members).sort()).toEqual(first.files.map((member) => member.path).sort());
    expect(JSON.parse(decoder.decode(members['manifest.json']))).toEqual(first.manifest);
    expect(decoder.decode(members['COPY-PASTE.txt'])).toBe(first.copyText);

    for (const descriptor of first.manifest.files) {
      const member = first.files.find((candidate) => candidate.path === descriptor.path);
      expect(member).toMatchObject(descriptor);
    }

    const differentSelection = await buildAiContextPack({
      brief,
      selection: { example: false },
    });
    expect(differentSelection.manifest.payloadFingerprint).not.toBe(
      first.manifest.payloadFingerprint
    );
  });

  it('writes the same selected file tree through the directory transport', async () => {
    const written = new Map<string, string>();

    class FakeFileHandle {
      constructor(private path: string) {}
      async createWritable() {
        let value = '';
        return {
          write: async (next: string) => {
            value += next;
          },
          close: async () => {
            written.set(this.path, value);
          },
          abort: async () => undefined,
        };
      }
    }

    class FakeDirectoryHandle {
      constructor(private path = '') {}
      async getDirectoryHandle(name: string) {
        return new FakeDirectoryHandle(this.path ? `${this.path}/${name}` : name);
      }
      async getFileHandle(name: string) {
        return new FakeFileHandle(this.path ? `${this.path}/${name}` : name);
      }
    }

    const pack = await buildAiContextPack({
      brief,
      selection: { capabilities: false, schema: true },
    });
    await writeAiContextPackDirectory(pack, new FakeDirectoryHandle() as never);

    expect([...written.keys()].sort()).toEqual(pack.files.map((member) => member.path).sort());
    expect(written.get('brief.md')).toContain(brief.practice);
    expect(written.has('contract/capabilities.json')).toBe(false);
    expect(written.get('change-set-instructions.md')).toContain('Scenario change set');
    const writtenChangeSchema = JSON.parse(
      written.get('contract/cynario-scenario-change-v1.schema.json') ?? '{}'
    );
    expect(writtenChangeSchema.$id).toBe(changeSchema.$id);
    expect(writtenChangeSchema.$defs).toHaveProperty('ScenarioNode');
    expect(written.get('examples/minimal-follow-up.cynario-change')).toContain(
      'cynario-scenario-change/1'
    );
    expect(written.get('contract/cynario-v3.schema.json')).toBe(
      readFileSync('schemas/cynario-v3.schema.json', 'utf8')
    );
  });
});
