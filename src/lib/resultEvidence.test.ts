import { describe, expect, it } from 'vitest';
import type { Output, Scenario } from '@/types/scenario';
import { generateIdentity } from './identity';
import { recordChoice, startSession, type PlayLogSession } from './runtime/playLog';
import {
  buildPortableResult,
  groupFacilitatorResults,
  inspectPortableResult,
  matchPortableResultScenario,
  normalizeParticipantLabel,
  portableScenarioFingerprint,
  resultsCsv,
  serializePortableResult,
  validateRouteTrace,
  type FacilitatorResultRow,
} from './resultEvidence';

const START = '11111111-1111-4111-8111-111111111111';
const END = '22222222-2222-4222-8222-222222222222';
const OUTPUT = '33333333-3333-4333-8333-333333333333';
const EDGE = '44444444-4444-4444-8444-444444444444';
const MODIFIED = '2026-07-23T12:00:00.000Z';
const SECRET = 'NEVER_EXPORT_THIS_LEARNER_INPUT';

function fixture(): { scenario: Scenario; output: Output } {
  const output: Output = {
    id: OUTPUT,
    type: 'text',
    label: 'Submit private response',
    input: { var: 'answer', required: true },
  };
  return {
    output,
    scenario: {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      version: '2.0',
      meta: {
        title: 'Portable result fixture',
        description: 'PRIVATE SCENARIO BODY THAT MUST NOT TRAVEL',
        author: 'Unverified author claim',
        created: '2026-07-20T00:00:00.000Z',
        modified: MODIFIED,
      },
      startNodeId: START,
      variables: [
        { id: 'answer', label: 'Private answer', type: 'string', initial: '' },
        { id: 'score', label: 'Score', type: 'number', initial: 0 },
        { id: 'rollValue', label: 'Roll', type: 'number', initial: 0 },
      ],
      facilitation: {
        v: 1,
        runtimeSharingDefault: 'full',
        supportDocuments: [
          {
            id: '55555555-5555-4555-8555-555555555555',
            title: 'PRIVATE SUPPORT DOCUMENT TITLE',
            content: 'PRIVATE SUPPORT DOCUMENT CONTENT',
          },
        ],
      },
      outcomeRules: [
        {
          id: 'good',
          when: { '>=': [{ var: 'score' }, 10] },
          ending: 'Complete',
          scoreBand: 'Ready',
          feedback: 'Recorded outcome summary',
        },
      ],
      nodes: [
        {
          id: START,
          type: 'start',
          position: { x: 0, y: 0 },
          data: {
            title: 'Private prompt',
            content: 'PRIVATE NODE PROSE THAT MUST NOT TRAVEL',
            perspectiveContext: 'PRIVATE PERSPECTIVE CONTEXT',
            presenterNotes: 'PRIVATE PRESENTER NOTES',
            aiGuidance: 'PRIVATE AI GUIDANCE',
            outputs: [output],
            logic: {
              onEnter: [{ id: 'roll-once', type: 'roll', var: 'rollValue', min: 1, max: 100 }],
              onExit: [
                { type: 'capture', var: 'answer', from: 'eventValue' },
                { type: 'inc', var: 'score', value: 10 },
              ],
            },
          },
        },
        {
          id: END,
          type: 'outcome',
          position: { x: 300, y: 0 },
          data: {
            title: 'Finished',
            content: 'PRIVATE TERMINAL PROSE',
            outputs: [],
            outcome: { type: 'success', score: 5, feedback: 'Terminal feedback' },
          },
        },
      ],
      edges: [{ id: EDGE, source: START, sourceHandle: OUTPUT, target: END }],
    },
  };
}

function completed(): { scenario: Scenario; session: PlayLogSession } {
  const { scenario, output } = fixture();
  let session = startSession(scenario, { seed: 424242 });
  session = recordChoice(scenario, session, output, SECRET);
  session.log.created = '2026-07-23T12:01:00.000Z';
  session.log.modified = '2026-07-23T12:02:00.000Z';
  return { scenario, session };
}

describe('portable result generation', () => {
  it('is deterministic and excludes raw logs, inputs, state, Scenario content, and private keys', async () => {
    const { scenario, session } = completed();
    const identity = await generateIdentity();
    const first = await buildPortableResult(scenario, session.log, identity, '  Participant 7  ');
    const second = await buildPortableResult(scenario, session.log, identity, 'Participant 7');

    expect(second).toEqual(first);
    const text = serializePortableResult(first);
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain('PRIVATE SCENARIO BODY');
    expect(text).not.toContain('PRIVATE NODE PROSE');
    expect(text).not.toContain('PRIVATE PERSPECTIVE CONTEXT');
    expect(text).not.toContain('PRIVATE PRESENTER NOTES');
    expect(text).not.toContain('PRIVATE AI GUIDANCE');
    expect(text).not.toContain('PRIVATE SUPPORT DOCUMENT TITLE');
    expect(text).not.toContain('PRIVATE SUPPORT DOCUMENT CONTENT');
    expect(text).not.toContain('roll-once');
    expect(text).not.toContain('capture-answer');
    expect(text).not.toContain('privateKey');
    expect(text).not.toContain('sourceUrl');
    expect(first.body.run.trace).toEqual([{ nodeId: START, choice: OUTPUT }, { nodeId: END }]);
    expect(first.body.run.finalScore).toBe(10);
    expect(first.body.run.outcomeRule).toMatchObject({ ending: 'Complete', scoreBand: 'Ready' });
    expect(first.body.participantClaim).toEqual({ label: 'Participant 7', basis: 'self-asserted' });
    expect((await inspectPortableResult(text)).ok).toBe(true);
  });

  it('defaults to anonymous and normalizes unsafe participant labels', async () => {
    expect(normalizeParticipantLabel('  A‮B​  ')).toBe('AB');
    expect(normalizeParticipantLabel('   ')).toBeUndefined();
    const { scenario, session } = completed();
    const result = await buildPortableResult(scenario, session.log, await generateIdentity());
    expect(result.body.participantClaim).toBeUndefined();
  });

  it('rejects an incoherent device identity before returning signed evidence', async () => {
    const { scenario, session } = completed();
    const first = await generateIdentity();
    const second = await generateIdentity();
    await expect(
      buildPortableResult(scenario, session.log, { ...first, publicKey: second.publicKey })
    ).rejects.toThrow(/do not match/);
  });

  it('refuses incomplete, stale, and wrong-Scenario logs', async () => {
    const { scenario } = fixture();
    const identity = await generateIdentity();
    const incomplete = startSession(scenario, { seed: 1 }).log;
    await expect(buildPortableResult(scenario, incomplete, identity)).rejects.toThrow('completed');

    const { session } = completed();
    const stale = structuredClone(session.log);
    stale.scenarioModified = '2026-01-01T00:00:00.000Z';
    await expect(buildPortableResult(scenario, stale, identity)).rejects.toThrow('changed');

    const wrong = structuredClone(session.log);
    wrong.scenarioId = 'different';
    await expect(buildPortableResult(scenario, wrong, identity)).rejects.toThrow(
      'another Scenario'
    );
  });
});

describe('Scenario fingerprint and route matching', () => {
  it('ignores import-local root identity/timestamps but changes with authored content', async () => {
    const { scenario } = fixture();
    const rewritten = structuredClone(scenario);
    rewritten.id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    rewritten.meta.created = '2030-01-01T00:00:00.000Z';
    rewritten.meta.modified = '2030-01-02T00:00:00.000Z';
    expect(await portableScenarioFingerprint(rewritten)).toBe(
      await portableScenarioFingerprint(scenario)
    );

    rewritten.nodes[0].data.content = 'Changed authored content';
    expect(await portableScenarioFingerprint(rewritten)).not.toBe(
      await portableScenarioFingerprint(scenario)
    );
  });

  it('matches an imported copy and validates the terminal route', async () => {
    const { scenario, session } = completed();
    const result = await buildPortableResult(scenario, session.log, await generateIdentity());
    const imported = structuredClone(scenario);
    imported.id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    imported.meta.created = '2030-01-01T00:00:00.000Z';
    imported.meta.modified = '2030-01-02T00:00:00.000Z';

    const match = await matchPortableResultScenario(result, [imported]);
    expect(match.status).toBe('matched');
    if (match.status === 'matched') expect(match.route).toEqual({ ok: true });
  });

  it('rejects fabricated choices, transitions, and non-terminal endings', () => {
    const { scenario } = fixture();
    expect(
      validateRouteTrace(scenario, [{ nodeId: START, choice: 'fabricated' }, { nodeId: END }], END)
        .ok
    ).toBe(false);
    expect(validateRouteTrace(scenario, [{ nodeId: START }], START).ok).toBe(false);
  });
});

describe('strict result inspection', () => {
  it('rejects body, hash, signature, and unknown-field tampering', async () => {
    const { scenario, session } = completed();
    const result = await buildPortableResult(scenario, session.log, await generateIdentity());

    const bodyTamper = structuredClone(result);
    bodyTamper.body.run.finalScore = 999;
    expect((await inspectPortableResult(JSON.stringify(bodyTamper))).ok).toBe(false);

    const signatureTamper = structuredClone(result);
    signatureTamper.integrity.signature.value = '00'.repeat(64);
    const signatureInspection = await inspectPortableResult(JSON.stringify(signatureTamper));
    expect(signatureInspection).toMatchObject({ ok: false, stage: 'signature' });

    const unknown = structuredClone(result) as unknown as Record<string, unknown>;
    unknown.extra = true;
    expect(await inspectPortableResult(JSON.stringify(unknown))).toMatchObject({
      ok: false,
      stage: 'shape',
    });
  });
});

describe('facilitator result aggregates', () => {
  it('groups exact fingerprints in import order and excludes null or non-finite scores', async () => {
    const { scenario, session } = completed();
    const base = await buildPortableResult(scenario, session.log, await generateIdentity());
    const fingerprints = {
      first: base.body.scenarioRef.contentFingerprint,
      second: `sha256-${'b'.repeat(64)}`,
    };

    function aggregateRow(
      score: number | null,
      ending: string | null,
      options: Partial<FacilitatorResultRow> = {}
    ): FacilitatorResultRow {
      const result = structuredClone(base);
      result.body.run.finalScore = score;
      result.body.run.outcomeRule = ending ? { id: ending.toLowerCase(), ending } : null;
      result.body.run.terminalOutcome = null;
      return {
        result,
        scenarioStatus: options.scenarioStatus ?? 'matched',
        routeStatus: options.routeStatus ?? 'valid',
        reviewed: options.reviewed ?? false,
      };
    }

    const first = aggregateRow(10, 'Ready', { reviewed: true });
    const second = aggregateRow(20, 'Watch', {
      scenarioStatus: 'unavailable',
      routeStatus: 'unavailable',
    });
    const noScore = aggregateRow(null, null);
    const notANumber = aggregateRow(Number.NaN, 'Ready', { routeStatus: 'invalid' });
    const infinite = aggregateRow(Number.POSITIVE_INFINITY, 'Ready');
    const other = aggregateRow(90, 'Other');
    other.result.body.scenarioRef.contentFingerprint = fingerprints.second;
    other.result.body.scenarioRef.title = 'Other Scenario';

    const groups = groupFacilitatorResults([first, second, noScore, notANumber, infinite, other]);

    expect(groups.map((group) => group.fingerprint)).toEqual([
      fingerprints.first,
      fingerprints.second,
    ]);
    expect(groups[0].rows).toEqual([first, second, noScore, notANumber, infinite]);
    expect(groups[0].aggregate).toEqual({
      acceptedCount: 5,
      scoredCount: 2,
      averageScore: 15,
      outcomeCounts: [
        { outcome: 'Ready', count: 3 },
        { outcome: 'Watch', count: 1 },
      ],
      reviewedCount: 1,
      attentionCount: 2,
    });
    expect(groups[1]).toMatchObject({
      title: 'Other Scenario',
      aggregate: {
        acceptedCount: 1,
        scoredCount: 1,
        averageScore: 90,
        outcomeCounts: [{ outcome: 'Other', count: 1 }],
        reviewedCount: 0,
        attentionCount: 0,
      },
    });
  });
});

describe('facilitator CSV', () => {
  it('quotes every field and neutralizes spreadsheet formulas', async () => {
    const { scenario, session } = completed();
    const result = await buildPortableResult(
      scenario,
      session.log,
      await generateIdentity(),
      '=2+2'
    );
    const rows: FacilitatorResultRow[] = [
      {
        result,
        scenarioStatus: 'matched',
        routeStatus: 'valid',
        reviewed: true,
      },
    ];
    const csv = resultsCsv(rows);
    expect(csv).toContain('"\'=2+2"');
    expect(csv).toContain('"valid-device-signature"');
    expect(csv).toContain('"yes"');
    expect(csv.endsWith('\r\n')).toBe(true);
  });
});
