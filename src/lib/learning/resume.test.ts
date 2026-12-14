import { describe, expect, it } from 'vitest';
import type { Output, Scenario } from '@/types/scenario';
import { recordChoice, startSession } from '@/lib/runtime/playLog';
import {
  decodeScorm12Resume,
  encodeScorm12Resume,
  SCORM12_RESUME_LIMIT,
  type ResumeCompatibility,
} from './resume';

function scenario(): Scenario {
  return {
    id: 'scenario-1',
    version: '2',
    startNodeId: 'start',
    meta: {
      title: 'Resume fixture',
      created: '2026-01-01T00:00:00.000Z',
      modified: '2026-01-02T00:00:00.000Z',
    },
    nodes: [
      {
        id: 'start',
        type: 'start',
        position: { x: 0, y: 0 },
        data: { title: 'Start', content: '', outputs: [] },
      },
    ],
    edges: [],
    settings: { undoModel: 'linear' },
  };
}

function captureScenario(): { fixture: Scenario; output: Output } {
  const output: Output = { id: 'submit', type: 'text', input: { var: 'answer' } };
  const fixture = scenario();
  fixture.variables = [{ id: 'answer', label: 'Answer', type: 'string', initial: '' }];
  fixture.nodes = [
    {
      id: 'start',
      type: 'start',
      position: { x: 0, y: 0 },
      data: {
        title: 'Start',
        content: '',
        outputs: [output],
        logic: { onExit: [{ type: 'capture', var: 'answer', from: 'eventValue' }] },
      },
    },
    {
      id: 'end',
      type: 'outcome',
      position: { x: 100, y: 0 },
      data: { title: 'End', content: '', outputs: [] },
    },
  ];
  fixture.edges = [
    { id: 'submit-to-end', source: 'start', sourceHandle: output.id, target: 'end' },
  ];
  return { fixture, output };
}

function capturedLog(fixture: Scenario, output: Output, value: string, seed = 7) {
  return recordChoice(fixture, startSession(fixture, { seed }), output, value).log;
}

const compatibility: ResumeCompatibility = {
  fingerprint: `sha256-${'a'.repeat(64)}`,
  scenarioId: 'scenario-1',
  scenarioModified: '2026-01-02T00:00:00.000Z',
  undoModel: 'linear',
};

describe('bounded exact SCORM resume envelope', () => {
  it('encodes the complete canonical PlayLog as ASCII and decodes after strict replay validation', () => {
    const fixture = scenario();
    const log = startSession(fixture, { seed: 7 }).log;
    const encoded = encodeScorm12Resume(log, compatibility, fixture);
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) return;
    expect(encoded.serialized.length).toBeLessThanOrEqual(SCORM12_RESUME_LIMIT);
    expect([...encoded.serialized].every((character) => character.charCodeAt(0) <= 0x7f)).toBe(
      true
    );
    const decoded = decodeScorm12Resume(encoded.serialized, fixture, compatibility);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(JSON.stringify(decoded.log)).toBe(JSON.stringify(log));
  });

  it('escapes non-ASCII PlayLog content without losing exact values', () => {
    const value = 'résumé ✓';
    const { fixture, output } = captureScenario();
    const log = capturedLog(fixture, output, value);
    expect(log.steps[0].payload?.input).toBe(value);
    expect(log.steps[0].payload?.records.answer).toEqual({
      kind: 'capture',
      at: 'exit',
      value,
    });

    const encoded = encodeScorm12Resume(log, compatibility, fixture);
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) return;
    expect(encoded.serialized.length).toBeLessThanOrEqual(SCORM12_RESUME_LIMIT);
    expect([...encoded.serialized].every((character) => character.charCodeAt(0) <= 0x7f)).toBe(
      true
    );
    const decoded = decodeScorm12Resume(encoded.serialized, fixture, compatibility);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(JSON.stringify(decoded.log)).toBe(JSON.stringify(log));
    expect(decoded.log.steps[0].payload?.input).toBe(value);
    expect(decoded.log.steps[0].payload?.records.answer.value).toBe(value);
  });

  it('refuses an oversized complete envelope instead of truncating it', () => {
    const { fixture, output } = captureScenario();
    const log = capturedLog(fixture, output, 'x'.repeat(SCORM12_RESUME_LIMIT));
    expect(encodeScorm12Resume(log, compatibility, fixture)).toEqual({
      ok: false,
      reason: 'too-large',
    });
  });

  it.each([4095, 4096])(
    'decodes a canonical envelope at the %i-character host boundary',
    (length) => {
      const { fixture, output } = captureScenario();
      const baselineLog = capturedLog(fixture, output, '');
      const baseline = encodeScorm12Resume(baselineLog, compatibility, fixture);
      expect(baseline.ok).toBe(true);
      if (!baseline.ok) return;

      const oneCharacter = encodeScorm12Resume(
        capturedLog(fixture, output, 'x'),
        compatibility,
        fixture
      );
      expect(oneCharacter.ok).toBe(true);
      if (!oneCharacter.ok) return;
      const valueGrowth = oneCharacter.serialized.length - baseline.serialized.length;
      expect(valueGrowth).toBeGreaterThan(0);

      let seed = 7;
      let adjustedBaseline = baseline;
      if ((length - adjustedBaseline.serialized.length) % valueGrowth !== 0) {
        seed = 10;
        const adjusted = encodeScorm12Resume(
          capturedLog(fixture, output, '', seed),
          compatibility,
          fixture
        );
        expect(adjusted.ok).toBe(true);
        if (!adjusted.ok) return;
        adjustedBaseline = adjusted;
        expect(adjustedBaseline.serialized.length).toBe(baseline.serialized.length + 1);
      }

      const growth = length - adjustedBaseline.serialized.length;
      expect(growth).toBeGreaterThanOrEqual(0);
      expect(growth % valueGrowth).toBe(0);
      const value = 'x'.repeat(growth / valueGrowth);
      const log = capturedLog(fixture, output, value, seed);
      const encoded = encodeScorm12Resume(log, compatibility, fixture);
      expect(encoded.ok).toBe(true);
      if (!encoded.ok) return;
      expect(encoded.serialized).toHaveLength(length);
      const decoded = decodeScorm12Resume(encoded.serialized, fixture, compatibility);
      expect(decoded.ok).toBe(true);
      if (!decoded.ok) return;
      expect(JSON.stringify(decoded.log)).toBe(JSON.stringify(log));
      expect(decoded.log.steps[0].payload?.input).toBe(value);
      expect(decoded.log.steps[0].payload?.records.answer.value).toBe(value);
    }
  );

  it('rejects an otherwise canonical 4097-character envelope before parsing it', () => {
    const fixture = scenario();
    expect(decodeScorm12Resume('x'.repeat(4097), fixture, compatibility)).toEqual({
      ok: false,
      reason: 'too-large',
    });
  });

  it('refuses a forged route that does not follow the recorded output target', () => {
    const fixture: Scenario = {
      ...scenario(),
      nodes: [
        {
          id: 'start',
          type: 'start',
          position: { x: 0, y: 0 },
          data: { title: 'Start', content: '', outputs: [{ id: 'branch-a', label: 'Branch A' }] },
        },
        {
          id: 'branch-a',
          type: 'decision',
          position: { x: 100, y: 0 },
          data: { title: 'Branch A', content: '', outputs: [] },
        },
        {
          id: 'done',
          type: 'outcome',
          position: { x: 200, y: 0 },
          data: { title: 'Done', content: '', outputs: [] },
        },
      ],
      edges: [{ id: 'edge-a', source: 'start', sourceHandle: 'branch-a', target: 'branch-a' }],
    };
    const log = startSession(fixture, { seed: 7 }).log;
    log.steps[0].choice = 'branch-a';
    log.steps.push({ nodeId: 'done' });
    const encoded = encodeScorm12Resume(log, compatibility, fixture);
    expect(encoded).toEqual({ ok: false, reason: 'invalid-log' });
  });

  it('refuses a choice that is not declared by the recorded Scene', () => {
    const fixture = scenario();
    const log = startSession(fixture, { seed: 7 }).log;
    log.steps[0].choice = 'forged';
    const encoded = encodeScorm12Resume(log, compatibility, fixture);
    expect(encoded).toEqual({ ok: false, reason: 'invalid-log' });
  });

  it('refuses fingerprint, Scenario identity, modification, and undo-model mismatches', () => {
    const fixture = scenario();
    const log = startSession(fixture, { seed: 7 }).log;
    const encoded = encodeScorm12Resume(log, compatibility, fixture);
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) return;
    expect(
      decodeScorm12Resume(encoded.serialized, fixture, {
        ...compatibility,
        fingerprint: `sha256-${'b'.repeat(64)}`,
      })
    ).toEqual({ ok: false, reason: 'fingerprint-mismatch' });
    for (const changed of [
      { scenarioId: 'other' },
      { scenarioModified: '2026-02-01T00:00:00.000Z' },
      { undoModel: 'tree' as const },
    ]) {
      expect(
        decodeScorm12Resume(encoded.serialized, fixture, { ...compatibility, ...changed })
      ).toEqual({ ok: false, reason: 'incompatible-log' });
    }
  });

  it('refuses unknown envelope/log versions, malformed log structure, and non-canonical envelopes', () => {
    const fixture = scenario();
    const log = startSession(fixture, { seed: 7 }).log;
    const base = {
      v: 1,
      kind: 'scenario',
      fingerprint: compatibility.fingerprint,
      codec: 'playlog-json',
      payload: JSON.stringify(log),
    };
    expect(decodeScorm12Resume(JSON.stringify({ ...base, v: 2 }), fixture, compatibility)).toEqual({
      ok: false,
      reason: 'unsupported-envelope',
    });
    expect(
      decodeScorm12Resume(
        JSON.stringify({ ...base, payload: JSON.stringify({ ...log, v: 2 }) }),
        fixture,
        compatibility
      )
    ).toEqual({ ok: false, reason: 'unsupported-log' });
    expect(
      decodeScorm12Resume(
        JSON.stringify({ ...base, payload: JSON.stringify({ ...log, steps: [{ nodeId: 7 }] }) }),
        fixture,
        compatibility
      )
    ).toEqual({ ok: false, reason: 'corrupt-log' });
    expect(
      decodeScorm12Resume(JSON.stringify({ ...base, extra: true }), fixture, compatibility)
    ).toEqual({ ok: false, reason: 'corrupt-envelope' });
    expect(
      encodeScorm12Resume(
        { ...log, undoModel: 'tree' },
        { ...compatibility, undoModel: 'tree' },
        fixture
      )
    ).toEqual({ ok: false, reason: 'invalid-log' });
    expect(
      decodeScorm12Resume(
        JSON.stringify({ ...base, payload: JSON.stringify({ ...log, created: 'not-a-date' }) }),
        fixture,
        compatibility
      )
    ).toEqual({ ok: false, reason: 'corrupt-log' });
    const valid = encodeScorm12Resume(log, compatibility, fixture);
    expect(valid.ok).toBe(true);
    if (!valid.ok) return;
    expect(decodeScorm12Resume(`${valid.serialized} `, fixture, compatibility)).toEqual({
      ok: false,
      reason: 'round-trip-mismatch',
    });
  });
});

describe('optional watch coverage on the v1 envelope', () => {
  const WATCH = '1~deadbeef~0~0a1b2c3d,0,1000,1';

  it('a run with no coverage is byte-identical to a pre-coverage build', () => {
    const fixture = scenario();
    const log = startSession(fixture, { seed: 7 }).log;
    const without = encodeScorm12Resume(log, compatibility, fixture);
    const explicitlyEmpty = encodeScorm12Resume(log, compatibility, fixture, '');
    const explicitlyNull = encodeScorm12Resume(log, compatibility, fixture, null);
    expect(without.ok && explicitlyEmpty.ok && explicitlyNull.ok).toBe(true);
    if (!without.ok || !explicitlyEmpty.ok || !explicitlyNull.ok) return;
    expect(explicitlyEmpty.serialized).toBe(without.serialized);
    expect(explicitlyNull.serialized).toBe(without.serialized);
    expect(without.serialized).not.toContain('watch');
    expect(without.envelope.watch).toBeUndefined();
  });

  it('keeps the envelope at v1 so an older decoder is not broken for every scenario', () => {
    const fixture = scenario();
    const log = startSession(fixture, { seed: 7 }).log;
    const encoded = encodeScorm12Resume(log, compatibility, fixture, WATCH);
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) return;
    expect(encoded.envelope.v).toBe(1);
  });

  it('emits watch LAST so the byte-exact round trip still holds', () => {
    const fixture = scenario();
    const log = startSession(fixture, { seed: 7 }).log;
    const encoded = encodeScorm12Resume(log, compatibility, fixture, WATCH);
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) return;
    expect(Object.keys(JSON.parse(encoded.serialized))).toEqual([
      'v',
      'kind',
      'fingerprint',
      'codec',
      'payload',
      'watch',
    ]);
    const decoded = decodeScorm12Resume(encoded.serialized, fixture, compatibility);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.envelope.watch).toBe(WATCH);
    expect(JSON.stringify(decoded.log)).toBe(JSON.stringify(log));
  });

  it('decodes an old no-watch envelope unchanged', () => {
    const fixture = scenario();
    const log = startSession(fixture, { seed: 7 }).log;
    const old = encodeScorm12Resume(log, compatibility, fixture);
    expect(old.ok).toBe(true);
    if (!old.ok) return;
    const decoded = decodeScorm12Resume(old.serialized, fixture, compatibility);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.envelope.watch).toBeUndefined();
  });

  it('does not parse the watch string during decode, so a hostile one cannot cost the attempt', () => {
    const fixture = scenario();
    const log = startSession(fixture, { seed: 7 }).log;
    const hostile = 'not-a-watch-string!!!,,,999999999';
    const encoded = encodeScorm12Resume(log, compatibility, fixture, hostile);
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) return;
    const decoded = decodeScorm12Resume(encoded.serialized, fixture, compatibility);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.envelope.watch).toBe(hostile);
  });

  it('rejects a non-string or empty watch key as a corrupt envelope', () => {
    const fixture = scenario();
    const log = startSession(fixture, { seed: 7 }).log;
    const base = {
      v: 1,
      kind: 'scenario',
      fingerprint: compatibility.fingerprint,
      codec: 'playlog-json',
      payload: JSON.stringify(log),
    };
    for (const watch of [7, null, {}, '']) {
      expect(
        decodeScorm12Resume(JSON.stringify({ ...base, watch }), fixture, compatibility)
      ).toEqual({ ok: false, reason: 'corrupt-envelope' });
    }
  });

  it('still rejects any key other than watch', () => {
    const fixture = scenario();
    const log = startSession(fixture, { seed: 7 }).log;
    const encoded = JSON.stringify({
      v: 1,
      kind: 'scenario',
      fingerprint: compatibility.fingerprint,
      codec: 'playlog-json',
      payload: JSON.stringify(log),
      watch: WATCH,
      extra: 1,
    });
    expect(decodeScorm12Resume(encoded, fixture, compatibility)).toEqual({
      ok: false,
      reason: 'corrupt-envelope',
    });
  });

  it('counts watch against the 4096 budget rather than overflowing it', () => {
    const { fixture, output } = captureScenario();
    const baselineLog = capturedLog(fixture, output, '');
    const baseline = encodeScorm12Resume(baselineLog, compatibility, fixture);
    expect(baseline.ok).toBe(true);
    if (!baseline.ok) return;
    const headroom = SCORM12_RESUME_LIMIT - baseline.serialized.length;
    const withOne = encodeScorm12Resume(baselineLog, compatibility, fixture, 'w');
    expect(withOne.ok).toBe(true);
    if (!withOne.ok) return;
    // Measured, not assumed: the key, colon and quotes cost whatever they cost.
    const structure = withOne.serialized.length - baseline.serialized.length - 1;
    const tooBig = 'w'.repeat(headroom);
    expect(encodeScorm12Resume(baselineLog, compatibility, fixture, tooBig)).toEqual({
      ok: false,
      reason: 'too-large',
    });
    const fits = 'w'.repeat(headroom - structure);
    const encoded = encodeScorm12Resume(baselineLog, compatibility, fixture, fits);
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) return;
    expect(encoded.serialized.length).toBe(SCORM12_RESUME_LIMIT);
    expect(decodeScorm12Resume(encoded.serialized, fixture, compatibility).ok).toBe(true);
  });

  it('a log that is already too large stays too large — coverage never displaces it', () => {
    const { fixture, output } = captureScenario();
    const log = capturedLog(fixture, output, 'x'.repeat(SCORM12_RESUME_LIMIT));
    expect(encodeScorm12Resume(log, compatibility, fixture, WATCH)).toEqual({
      ok: false,
      reason: 'too-large',
    });
  });
});
