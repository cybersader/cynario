import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { scenarioContentFingerprint } from '@/lib/learning/contentFingerprint';
import { canonicalJson, jsonValue } from '@/lib/canonicalJson';
import type { Scenario } from '@/types/scenario';
import type { PresentationEventLogV3 } from './presentationEventLog';
import type { PlayerConfirmedProjection } from './presenterProtocol';
import { sanitizePresentationFormattingHtml } from './semanticPreview';
import {
  FACILITATION_ADVICE_MAX_BYTES,
  FACILITATION_DRAFT_MAX_BYTES,
  FACILITATION_PACKAGE_MAX_BYTES,
  FACILITATION_REQUEST_MAX_BYTES,
  FACILITATION_RESPONSE_FORMAT,
  FACILITATION_RESPONSE_MAX_BYTES,
  buildFacilitationBasePack as buildBaseV2,
  buildFacilitationUpdate as buildUpdateV2,
  facilitationPackageExceedsCap,
  inspectFacilitationResponse,
  inspectFacilitationTransferPackage,
  type FacilitationAcceptedCoordinate,
  type FacilitationDigest,
  type FacilitationRunCoordinate,
  type FacilitationTransferPackage,
} from './facilitationContracts';

import {
  syntheticRunContext,
  historicalFacilitationPackage,
} from './facilitationRunContext.fixture';
import profiles from './facilitationV1Profiles.fixture.json';
function buildFacilitationBasePack(input: Omit<Parameters<typeof buildBaseV2>[0], 'runContext'>) {
  return buildBaseV2({
    ...input,
    runContext: syntheticRunContext(input.scenario, input.coordinate, input.createdAt),
  });
}
function buildFacilitationUpdate(input: Omit<Parameters<typeof buildUpdateV2>[0], 'runContext'>) {
  return buildUpdateV2({
    ...input,
    runContext: syntheticRunContext(
      input.scenario,
      input.coordinate,
      input.createdAt,
      eventLog(input.coordinate, input.scenario)
    ),
  });
}

const CREATED = '2026-09-04T10:00:00.000Z';
const PACK_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const RUN_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function scenario(): Scenario {
  return {
    id: 'facilitation-contract-fixture',
    version: '3.0',
    startNodeId: 'briefing',
    meta: { title: 'Contract fixture', created: CREATED, modified: CREATED },
    facilitation: {
      v: 1,
      runtimeSharingDefault: 'full',
      supportDocuments: [
        {
          id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          title: 'Support marker',
          content: 'SUPPORT-DOCUMENT-CONTENT',
        },
      ],
    },
    nodes: [
      {
        id: 'briefing',
        type: 'decision',
        position: { x: 0, y: 0 },
        data: {
          title: 'Briefing',
          content: 'SCENARIO-PROSE-MARKER',
          sceneMode: 'decision',
          perspectiveContext: 'PERSPECTIVE-MARKER',
          presenterNotes: 'PRESENTER-NOTES-MARKER',
          aiGuidance: 'AI-GUIDANCE-MARKER',
          image: {
            v: 1,
            src: `asset:sha256-${'a'.repeat(64)}`,
            accessibility: { kind: 'described', description: 'Diagram' },
          },
          outputs: [{ id: 'proceed', type: 'button', label: 'Continue' }],
        },
      },
      {
        id: 'end',
        type: 'outcome',
        position: { x: 100, y: 0 },
        data: { title: 'End', content: '', sceneMode: 'decision', outputs: [] },
      },
    ],
    edges: [{ id: 'edge', source: 'briefing', target: 'end', sourceHandle: 'proceed' }],
  };
}

async function coordinate(eventCursor = 1): Promise<FacilitationRunCoordinate> {
  const value = scenario();
  return {
    binding: {
      scenarioId: value.id,
      schemaVersion: value.version,
      scenarioModified: value.meta.modified,
      contentFingerprint: await scenarioContentFingerprint(value),
    },
    runId: RUN_ID,
    sceneId: 'briefing',
    playRevision: 3,
    modeStateRevision: 2,
    timerRevision: 4,
    eventRevision: 5,
    eventCursor,
  };
}

function projection(value: FacilitationRunCoordinate): PlayerConfirmedProjection {
  return {
    facilitatedRevision: value.playRevision,
    modeStateRevision: value.modeStateRevision,
    confirmedCommandId: 2,
    sceneId: value.sceneId,
    sceneMode: 'decision',
    renderedTitle: 'Visible title',
    renderedBodyHtml: '<p>Visible <strong>room fact</strong></p>',
    specializedMode: null,
    modeAdapter: null,
    completion: { percent: 50, complete: false },
    affordances: [
      { id: 'back', kind: 'back', label: 'Back', enabled: true },
      { id: 'continue', kind: 'choice', label: 'Continue', enabled: true },
    ],
    choices: [{ outputId: 'continue', label: 'Continue', enabled: true }],
    canContinue: false,
    canBack: true,
    presentationEvents: {
      revision: value.eventRevision,
      count: value.eventCursor,
      incomplete: false,
    },
    persistence: { status: 'durable', reason: null },
  };
}

function eventLog(
  value: FacilitationRunCoordinate,
  source: Scenario = scenario()
): PresentationEventLogV3 {
  return syntheticRunContext(source, value, CREATED).shownHistory as PresentationEventLogV3;
}

function accepted(
  baseDigest: FacilitationDigest = `sha256-${'a'.repeat(64)}`
): FacilitationAcceptedCoordinate {
  return { packId: PACK_ID, baseDigest, updateSequence: 0, updateDigest: null };
}

function response(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    format: FACILITATION_RESPONSE_FORMAT,
    v: 1,
    accepted: accepted(),
    facilitatorAdvice: 'Ask for the observable facts first.',
    participantSafeDraft: 'Please describe what your team can confirm.',
    assumptions: [],
    uncertainties: [],
    sourceReferences: [{ member: 'scenario/complete.json' }],
    safetyFlags: [],
    ...overrides,
  };
}

function inspectResponseFixture(
  raw: string,
  expected: { accepted: FacilitationAcceptedCoordinate; memberPaths: readonly string[] } = {
    accepted: accepted(),
    memberPaths: ['scenario/complete.json'],
  }
) {
  return inspectFacilitationResponse(raw, expected);
}

function rehashPackage(value: FacilitationTransferPackage): FacilitationTransferPackage {
  const digest = (text: string): FacilitationDigest =>
    `sha256-${createHash('sha256').update(text, 'utf8').digest('hex')}`;
  for (const member of value.members) {
    member.bytes = new TextEncoder().encode(member.text).byteLength;
    member.digest = digest(member.text);
  }
  value.manifest.members = value.members.map(({ text: _text, ...descriptor }) => descriptor);
  value.manifest.combinedDigest = digest(canonicalJson(jsonValue(value.manifest.members)));
  value.manifest.logicalBytes = value.members.reduce((sum, member) => sum + member.bytes, 0);
  const sections = value.members.map(
    (member) =>
      `=== BEGIN ${member.path} (${member.digest}) ===\n${member.text}=== END ${member.path} ===\n`
  );
  value.copyText = `CYNARIO FACILITATION TRANSFER\nFormat: ${value.format}\nCombined digest: ${value.manifest.combinedDigest}\n\n${sections.join('\n')}`;
  value.manifest.transferBytes = new TextEncoder().encode(value.copyText).byteLength;
  return value;
}

beforeEach(() => vi.restoreAllMocks());

describe('facilitation base and update contracts', () => {
  it.each(['base', 'update'] as const)(
    'preserves both literal historical %s profiles and rejects cross-version mixing',
    async (kind) => {
      const run = await coordinate();
      for (const hasRoom of [false, true]) {
        const common = {
          scenario: scenario(),
          coordinate: run,
          request: 'Synthetic consultation',
          packId: PACK_ID,
          createdAt: CREATED,
          participantProjection: hasRoom ? projection(run) : null,
        };
        const built =
          kind === 'base'
            ? await buildFacilitationBasePack(common)
            : await buildFacilitationUpdate({
                ...common,
                eventLog: eventLog(run),
                priorEventCursor: 0,
                baseDigest: `sha256-${'a'.repeat(64)}`,
                parentDigest: `sha256-${'a'.repeat(64)}`,
                updateSequence: 1,
              });
        expect(built.status).toBe('ready');
        if (built.status !== 'ready') continue;
        expect(built.value.v).toBe(2);
        expect((await inspectFacilitationTransferPackage(built.value)).status).toBe('ok');
        for (const profile of ['legacy', 'consultation'] as const) {
          const historical = historicalFacilitationPackage(built.value, profile);
          const bytes = historical.copyText;
          const fixture =
            profiles[`${kind}-${profile}-${hasRoom ? 'room' : 'minimal'}` as keyof typeof profiles];
          expect(
            historical.members.find((member) => member.path === 'instructions/authoritative.md')!
              .text
          ).toBe(fixture.instructions);
          expect((await inspectFacilitationTransferPackage(historical)).status).toBe('ok');
          expect(historical.copyText).toBe(bytes);
          const mixed = structuredClone(historical);
          mixed.members.find((member) => member.path === 'instructions/authoritative.md')!.text =
            built.value.members.find(
              (member) => member.path === 'instructions/authoritative.md'
            )!.text;
          expect((await inspectFacilitationTransferPackage(rehashPackage(mixed))).status).toBe(
            'invalid'
          );
          const crossed = structuredClone(historical);
          const other =
            profiles[
              `${kind}-${profile === 'legacy' ? 'consultation' : 'legacy'}-${hasRoom ? 'room' : 'minimal'}` as keyof typeof profiles
            ];
          crossed.manifest.disclosure = structuredClone(
            other.disclosure
          ) as typeof crossed.manifest.disclosure;
          crossed.members.find((member) => member.path === 'package/disclosure.json')!.text =
            `${JSON.stringify(other.disclosure)}\n`;
          expect((await inspectFacilitationTransferPackage(rehashPackage(crossed))).status).toBe(
            'invalid'
          );
        }
      }
    }
  );

  it('requires exact v2 context and refuses oversized context before any lineage preparation', async () => {
    const source = scenario();
    const run = await coordinate();
    const common = {
      scenario: source,
      coordinate: run,
      request: 'Synthetic',
      packId: PACK_ID,
      createdAt: CREATED,
    };
    expect((await buildBaseV2(common as Parameters<typeof buildBaseV2>[0])).status).toBe('refused');
    const context = syntheticRunContext(source, run, CREATED);
    const wrong = structuredClone(context);
    wrong.coordinate.playRevision += 1;
    expect((await buildBaseV2({ ...common, runContext: wrong })).status).toBe('refused');
    const oversized = structuredClone(context);
    oversized.retainedPlayLog.steps[0].payload = {
      v: 1,
      records: {},
      input: 'x'.repeat(FACILITATION_PACKAGE_MAX_BYTES + 1),
    };
    expect(await buildBaseV2({ ...common, runContext: oversized })).toEqual({
      status: 'refused',
      reason: 'package-size-cap',
    });
    const built = await buildBaseV2({ ...common, runContext: context });
    expect(built.status).toBe('ready');
    if (built.status !== 'ready') return;
    for (const mutate of [
      (value: FacilitationTransferPackage) => {
        value.members = value.members.filter((member) => member.path !== 'run/context.json');
      },
      (value: FacilitationTransferPackage) => {
        const member = value.members.find((entry) => entry.path === 'run/context.json')!;
        const parsed = JSON.parse(member.text);
        parsed.extra = true;
        member.text = `${JSON.stringify(parsed)}\n`;
      },
    ]) {
      const changed = structuredClone(built.value);
      mutate(changed);
      expect((await inspectFacilitationTransferPackage(rehashPackage(changed))).status).toBe(
        'invalid'
      );
    }
  });

  it('includes one-based confirmed slide H/V only in exact available room text, never a full snapshot', async () => {
    const source = scenario();
    source.nodes[0].data.sceneMode = 'slides';
    source.nodes[0].data.content = '# Synthetic opening\n\n--\n\n# Synthetic detail';
    const run = await coordinate(3);
    run.binding.contentFingerprint = await scenarioContentFingerprint(source);
    const confirmed: PlayerConfirmedProjection = {
      ...projection(run),
      sceneMode: 'slides',
      specializedMode: 'slides',
      renderedBodyHtml: null,
      affordances: [],
      choices: [],
      canBack: false,
      modeAdapter: {
        mode: 'slides',
        status: 'available',
        position: { horizontal: 0, vertical: 1 },
        ordinal: 2,
        total: 2,
        previous: { horizontal: 0, vertical: 0 },
        next: null,
        currentPreviewHtml: '<p>Synthetic detail</p>',
        nextPreviewHtml: null,
        currentSpeakerNoteHtml: null,
        exit: null,
      },
    };
    const common = {
      scenario: source,
      coordinate: run,
      request: 'Where are we?',
      packId: PACK_ID,
      createdAt: CREATED,
    };
    const built = await buildFacilitationBasePack({ ...common, participantProjection: confirmed });
    expect(built.status).toBe('ready');
    if (built.status !== 'ready') return;
    const room = built.value.members.find(
      (member) => member.path === 'run/what-the-room-can-see.txt'
    )!.text;
    expect(room).toContain('Confirmed slide position (one-based): H1 / V2; slide 2 of 2');
    expect(room).toContain('Internal slide event coordinates are zero-based');
    expect(built.value.manifest.disclosure.includes).toContain(
      'confirmed-slide-position-when-available-one-based'
    );
    expect(built.value.manifest.disclosure.includes).toContain(
      'resolved-authored-variables-and-setup'
    );
    await expect(inspectFacilitationTransferPackage(built.value)).resolves.toMatchObject({
      status: 'ok',
    });
    for (const stale of [
      { ...confirmed, modeStateRevision: confirmed.modeStateRevision + 1 },
      { ...confirmed, persistence: { status: 'failed', reason: 'write-failed' } },
      { ...confirmed, presentationEvents: { ...confirmed.presentationEvents, incomplete: true } },
    ]) {
      const refusedRoom = await buildFacilitationBasePack({
        ...common,
        participantProjection: stale as PlayerConfirmedProjection,
      });
      expect(refusedRoom.status).toBe('ready');
      if (refusedRoom.status !== 'ready') continue;
      expect(refusedRoom.value.manifest.runtimeProjection).toBe('minimal');
      expect(
        refusedRoom.value.members.some((member) => member.path === 'run/what-the-room-can-see.txt')
      ).toBe(false);
      expect(refusedRoom.value.manifest.disclosure.includes).not.toContain(
        'confirmed-slide-position-when-available-one-based'
      );
    }
  });

  it('builds deterministic LF-only members with lexicographic paths and lowercase digests', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const run = await coordinate();
    const first = await buildFacilitationBasePack({
      scenario: scenario(),
      coordinate: run,
      request: 'Help me assess\r\nthe room.',
      packId: PACK_ID,
      createdAt: CREATED,
      participantProjection: projection(run),
    });
    const second = await buildFacilitationBasePack({
      scenario: scenario(),
      coordinate: run,
      request: 'Help me assess\nthe room.',
      packId: PACK_ID,
      createdAt: CREATED,
      participantProjection: projection(run),
    });
    expect(first.status).toBe('ready');
    expect(second).toEqual(first);
    if (first.status !== 'ready') return;

    const paths = first.value.members.map((member) => member.path);
    expect(paths).toEqual([...paths].sort());
    expect(paths).toContain('run/what-the-room-can-see.txt');
    for (const member of first.value.members) {
      expect(member.text).not.toContain('\r');
      expect(member.text.endsWith('\n')).toBe(true);
      expect(member.digest).toBe(
        `sha256-${createHash('sha256').update(member.text, 'utf8').digest('hex')}`
      );
      expect(member.digest).toMatch(/^sha256-[0-9a-f]{64}$/);
    }
    expect(first.value.manifest.combinedDigest).toMatch(/^sha256-[0-9a-f]{64}$/);
    expect(first.value.copyText).not.toContain('\r');
    await expect(inspectFacilitationTransferPackage(first.value)).resolves.toMatchObject({
      status: 'ok',
    });
    const tampered = structuredClone(first.value) as unknown as Record<string, unknown>;
    tampered.extra = true;
    await expect(inspectFacilitationTransferPackage(tampered)).resolves.toEqual({
      status: 'invalid',
    });
    const changedText = structuredClone(first.value);
    changedText.members[0].text += 'tampered\n';
    await expect(inspectFacilitationTransferPackage(changedText)).resolves.toEqual({
      status: 'invalid',
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('freezes one input snapshot before the first digest await', async () => {
    const source = scenario();
    const run = await coordinate();
    const build = buildFacilitationBasePack({
      scenario: source,
      coordinate: run,
      request: 'Original request',
      packId: PACK_ID,
      createdAt: CREATED,
    });
    source.nodes[0].data.content = 'MUTATED-AFTER-CALL';
    run.sceneId = 'end';
    const built = await build;
    expect(built.status).toBe('ready');
    if (built.status !== 'ready') return;
    expect(Object.isFrozen(built.value)).toBe(true);
    expect(Object.isFrozen(built.value.manifest.coordinate)).toBe(true);
    expect(built.value.copyText).not.toContain('MUTATED-AFTER-CALL');
    expect(built.value.manifest.coordinate.sceneId).toBe('briefing');
  });

  it('includes complete authored Scenario text but never asset bytes, provenance, provider data, or Full runtime', async () => {
    const run = await coordinate();
    const built = await buildFacilitationBasePack({
      scenario: scenario(),
      coordinate: run,
      request: 'Assess the current decision.',
      packId: PACK_ID,
      createdAt: CREATED,
    });
    expect(built.status).toBe('ready');
    if (built.status !== 'ready') return;
    const scenarioMember = built.value.members.find(
      (member) => member.path === 'scenario/complete.json'
    );
    expect(scenarioMember?.text).toContain('SCENARIO-PROSE-MARKER');
    expect(scenarioMember?.text).toContain('PRESENTER-NOTES-MARKER');
    expect(scenarioMember?.text).toContain('SUPPORT-DOCUMENT-CONTENT');
    expect(scenarioMember?.text).toContain(`asset:sha256-${'a'.repeat(64)}`);
    expect(built.value.manifest.disclosure).toMatchObject({
      runtimeProjection: 'minimal',
      assetBinaryBytes: 'excluded-not-read',
      providerAccess: 'none',
      network: 'none',
    });
    expect(built.value.manifest.disclosure.excludes).toEqual(
      expect.arrayContaining([
        'runtime-mode-envelope',
        'provider-and-model-data',
        'provenance-record-bodies',
      ])
    );
    expect(built.value.members.map((member) => member.path)).toContain('run/context.json');
    expect(built.value.copyText).not.toContain('providerName');
  });

  it.each(['decision', 'slides'] as const)(
    'preserves minified and adversarial definition-list associations through %s preview and copied Base/update room text',
    async (sceneMode) => {
      const source = scenario();
      source.nodes[0].data.sceneMode = sceneMode;
      const run = await coordinate(sceneMode === 'slides' ? 2 : 1);
      run.binding.contentFingerprint = await scenarioContentFingerprint(source);
      const minified =
        '<dl><dt>People</dt><dd>Two instructors</dd><dt>Devices</dt><dd>Six devices</dd></dl>';
      const adversarial =
        '<dl class="briefing-facts" style="color:red"><dt onclick="alert(1)">People</dt><dd><strong>Two instructors</strong><script>ACTIVE-SCRIPT-MARKER</script></dd><dt data-secret="value">Devices</dt><dd><a href="javascript:alert(1)">Six devices</a><img src="https://evil.example/beacon" onerror="alert(1)"><iframe src="https://evil.example/frame"></iframe></dd></dl>';
      for (const html of [minified, adversarial]) {
        const preview = sanitizePresentationFormattingHtml(html);
        const confirmed = projection(run);
        if (sceneMode === 'decision') {
          confirmed.renderedBodyHtml = preview;
        } else {
          confirmed.sceneMode = 'slides';
          confirmed.specializedMode = 'slides';
          confirmed.renderedBodyHtml = null;
          confirmed.affordances = [];
          confirmed.choices = [];
          confirmed.canBack = false;
          confirmed.modeAdapter = {
            mode: 'slides',
            status: 'available',
            position: { horizontal: 0, vertical: 0 },
            ordinal: 1,
            total: 1,
            previous: null,
            next: null,
            currentPreviewHtml: preview,
            nextPreviewHtml: null,
            currentSpeakerNoteHtml: null,
            exit: null,
          };
        }
        const common = {
          scenario: source,
          coordinate: run,
          request: 'Read the synthetic briefing facts.',
          packId: PACK_ID,
          createdAt: CREATED,
          participantProjection: confirmed,
        };
        const base = await buildFacilitationBasePack(common);
        const update = await buildFacilitationUpdate({
          ...common,
          eventLog: eventLog(run, source),
          priorEventCursor: 0,
          updateSequence: 1,
          baseDigest: `sha256-${'a'.repeat(64)}`,
          parentDigest: `sha256-${'a'.repeat(64)}`,
        });
        for (const built of [base, update]) {
          expect(built.status).toBe('ready');
          if (built.status !== 'ready') continue;
          const room = built.value.members.find(
            (member) => member.path === 'run/what-the-room-can-see.txt'
          )!.text;
          expect(room).toContain('People\nTwo instructors\nDevices\nSix devices');
          expect(room).not.toContain('PeopleTwo instructorsDevicesSix devices');
          expect(room).not.toMatch(
            /<\/?(?:dl|dt|dd)|evil\.example|javascript:|ACTIVE-SCRIPT-MARKER|onclick|briefing-facts/
          );
          expect(built.value.copyText).toContain(room);
          await expect(inspectFacilitationTransferPackage(built.value)).resolves.toMatchObject({
            status: 'ok',
          });
        }
      }
    }
  );

  it('adds What the room can see only for a complete exact projection', async () => {
    const run = await coordinate();
    const complete = await buildFacilitationBasePack({
      scenario: scenario(),
      coordinate: run,
      request: 'Assess.',
      packId: PACK_ID,
      createdAt: CREATED,
      participantProjection: projection(run),
    });
    const hiddenProjection = projection(run);
    hiddenProjection.renderedBodyHtml =
      '<p>Visible room fact</p><p hidden>HIDDEN-ATTRIBUTE-MARKER</p><p aria-hidden="true">ARIA-HIDDEN-MARKER</p><p class="hidden">HIDDEN-CLASS-MARKER</p><p class="invisible">INVISIBLE-CLASS-MARKER</p>';
    const hidden = await buildFacilitationBasePack({
      scenario: scenario(),
      coordinate: run,
      request: 'Assess.',
      packId: PACK_ID,
      createdAt: CREATED,
      participantProjection: hiddenProjection,
    });
    const invalidProjection = projection(run);
    invalidProjection.affordances = invalidProjection.affordances.filter(
      (affordance) => affordance.id !== 'continue'
    );
    const invalid = await buildFacilitationBasePack({
      scenario: scenario(),
      coordinate: run,
      request: 'Assess.',
      packId: PACK_ID,
      createdAt: CREATED,
      participantProjection: invalidProjection,
    });
    const staleProjection = projection(run);
    staleProjection.facilitatedRevision += 1;
    const stale = await buildFacilitationBasePack({
      scenario: scenario(),
      coordinate: run,
      request: 'Assess.',
      packId: PACK_ID,
      createdAt: CREATED,
      participantProjection: staleProjection,
    });
    expect(complete.status).toBe('ready');
    expect(hidden.status).toBe('ready');
    expect(invalid.status).toBe('ready');
    expect(stale.status).toBe('ready');
    if (
      complete.status !== 'ready' ||
      hidden.status !== 'ready' ||
      invalid.status !== 'ready' ||
      stale.status !== 'ready'
    )
      return;
    expect(complete.value.manifest.runtimeProjection).toBe('what-the-room-can-see');
    expect(
      complete.value.members.find((member) => member.path === 'run/what-the-room-can-see.txt')?.text
    ).toContain('Visible room fact');
    const hiddenRoom = hidden.value.members.find(
      (member) => member.path === 'run/what-the-room-can-see.txt'
    )?.text;
    expect(hiddenRoom).toContain('Visible room fact');
    expect(hiddenRoom).not.toContain('HIDDEN-ATTRIBUTE-MARKER');
    expect(hiddenRoom).not.toContain('ARIA-HIDDEN-MARKER');
    expect(hiddenRoom).not.toContain('HIDDEN-CLASS-MARKER');
    expect(hiddenRoom).not.toContain('INVISIBLE-CLASS-MARKER');
    expect(hidden.value.copyText).not.toContain('HIDDEN-ATTRIBUTE-MARKER');
    expect(hidden.value.copyText).not.toContain('ARIA-HIDDEN-MARKER');
    expect(hidden.value.copyText).not.toContain('HIDDEN-CLASS-MARKER');
    expect(hidden.value.copyText).not.toContain('INVISIBLE-CLASS-MARKER');
    expect(invalid.value.manifest.runtimeProjection).toBe('minimal');
    expect(invalid.value.members.map((member) => member.path)).not.toContain(
      'run/what-the-room-can-see.txt'
    );
    expect(stale.value.manifest.runtimeProjection).toBe('minimal');
    expect(stale.value.members.map((member) => member.path)).not.toContain(
      'run/what-the-room-can-see.txt'
    );
  });

  it('refuses request bytes above 8 KiB rather than truncating', async () => {
    const run = await coordinate();
    const atCap = await buildFacilitationBasePack({
      scenario: scenario(),
      coordinate: run,
      request: 'x'.repeat(FACILITATION_REQUEST_MAX_BYTES),
      packId: PACK_ID,
      createdAt: CREATED,
    });
    const overCap = await buildFacilitationBasePack({
      scenario: scenario(),
      coordinate: run,
      request: 'x'.repeat(FACILITATION_REQUEST_MAX_BYTES + 1),
      packId: PACK_ID,
      createdAt: CREATED,
    });
    expect(atCap.status).toBe('ready');
    expect(overCap).toEqual({ status: 'refused', reason: 'request-size-cap' });
    expect(FACILITATION_PACKAGE_MAX_BYTES).toBe(8 * 1024 * 1024);
    expect(
      facilitationPackageExceedsCap(FACILITATION_PACKAGE_MAX_BYTES, FACILITATION_PACKAGE_MAX_BYTES)
    ).toBe(false);
    expect(
      facilitationPackageExceedsCap(
        FACILITATION_PACKAGE_MAX_BYTES,
        FACILITATION_PACKAGE_MAX_BYTES + 1
      )
    ).toBe(true);
  });

  it('builds an update from the exact parent and event cursor without Full runtime', async () => {
    const run = await coordinate(3);
    const baseDigest = `sha256-${'b'.repeat(64)}` as const;
    const parentDigest = `sha256-${'c'.repeat(64)}` as const;
    const built = await buildFacilitationUpdate({
      scenario: scenario(),
      coordinate: run,
      eventLog: eventLog(run),
      priorEventCursor: 1,
      request: 'What changed?',
      packId: PACK_ID,
      baseDigest,
      updateSequence: 2,
      parentDigest,
      createdAt: CREATED,
      participantProjection: projection(run),
    });
    expect(built.status).toBe('ready');
    if (built.status !== 'ready') return;
    expect(built.value.manifest).toMatchObject({
      baseDigest,
      updateSequence: 2,
      parentDigest,
      priorEventCursor: 1,
    });
    const delta = JSON.parse(
      built.value.members.find((member) => member.path === 'update/events.json')?.text ?? '{}'
    );
    expect(delta.events.map((event: { seq: number }) => event.seq)).toEqual([2, 3]);
    expect(built.value.members.map((member) => member.path)).not.toContain(
      'scenario/complete.json'
    );
    expect(built.value.members.map((member) => member.path)).toContain('run/context.json');
  });

  it('refuses a noncontiguous or stale update event cursor and a stale exact binding', async () => {
    const run = await coordinate(2);
    const log = eventLog(run);
    log.events[1].seq = 3;
    const input = {
      scenario: scenario(),
      coordinate: run,
      eventLog: log,
      priorEventCursor: 1,
      request: 'What changed?',
      packId: PACK_ID,
      baseDigest: `sha256-${'b'.repeat(64)}` as const,
      updateSequence: 1,
      parentDigest: `sha256-${'b'.repeat(64)}` as const,
      createdAt: CREATED,
    };
    await expect(buildFacilitationUpdate(input)).resolves.toEqual({
      status: 'refused',
      reason: 'event-cursor-mismatch',
    });

    const staleBindingLog = eventLog(run);
    staleBindingLog.binding = {
      ...staleBindingLog.binding,
      contentFingerprint: `sha256-${'f'.repeat(64)}`,
    };
    await expect(buildFacilitationUpdate({ ...input, eventLog: staleBindingLog })).resolves.toEqual(
      { status: 'refused', reason: 'binding-mismatch' }
    );
  });
});

describe('facilitation response contract', () => {
  it('accepts only the closed exact lineage and package-local unique references', () => {
    const raw = JSON.stringify(response());
    expect(
      inspectResponseFixture(raw, {
        accepted: accepted(),
        memberPaths: ['scenario/complete.json'],
      })
    ).toMatchObject({ status: 'ok' });
    expect(inspectResponseFixture(JSON.stringify({ ...response(), extra: true }))).toEqual({
      status: 'corrupt',
    });
    expect(
      inspectResponseFixture(raw, {
        accepted: { ...accepted(), baseDigest: `sha256-${'f'.repeat(64)}` },
        memberPaths: ['scenario/complete.json'],
      })
    ).toEqual({ status: 'lineage-mismatch' });
  });

  it('enforces independent 48 KiB advice/draft and 128 KiB response refusal without truncation', () => {
    expect(
      inspectResponseFixture(
        JSON.stringify(response({ facilitatorAdvice: 'a'.repeat(FACILITATION_ADVICE_MAX_BYTES) }))
      ).status
    ).toBe('ok');
    expect(
      inspectResponseFixture(
        JSON.stringify(
          response({ facilitatorAdvice: 'a'.repeat(FACILITATION_ADVICE_MAX_BYTES + 1) })
        )
      )
    ).toEqual({ status: 'corrupt' });
    expect(
      inspectResponseFixture(
        JSON.stringify(
          response({ participantSafeDraft: 'd'.repeat(FACILITATION_DRAFT_MAX_BYTES + 1) })
        )
      )
    ).toEqual({ status: 'corrupt' });
    expect(inspectResponseFixture(' '.repeat(FACILITATION_RESPONSE_MAX_BYTES + 1))).toEqual({
      status: 'oversized',
    });
  });

  it('refuses future versions, active markup, duplicate references, and unknown safety flags', () => {
    expect(
      inspectResponseFixture(
        JSON.stringify(response({ format: 'cynario-facilitation-response/2' }))
      )
    ).toEqual({ status: 'refused-version' });
    expect(
      inspectResponseFixture(
        JSON.stringify(response({ participantSafeDraft: '<script>alert(1)</script>' }))
      )
    ).toEqual({ status: 'corrupt' });
    expect(
      inspectResponseFixture(
        JSON.stringify(
          response({
            sourceReferences: [
              { member: 'scenario/complete.json' },
              { member: 'scenario/complete.json' },
            ],
          })
        )
      )
    ).toEqual({ status: 'corrupt' });
    expect(
      inspectResponseFixture(JSON.stringify(response({ safetyFlags: ['provider-approved'] })))
    ).toEqual({ status: 'corrupt' });
  });
});
