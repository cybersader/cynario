/**
 * CONFORMANCE tests for docs/replay-log-contract.md §7 — these pin the
 * contract, not the implementation:
 *
 *  - an unknown `RecordedValue.kind` replays without error on today's reader
 *    (§3: replay reads records by KEY, never by kind — forward-compat is
 *    intended behavior, not an accident);
 *  - unknown top-level and payload fields survive a serialize → deserialize
 *    round trip (§3: additive changes never bump `v`);
 *  - a persisted log reads back with a DISTINGUISHABLE status
 *    (ok / refused-version / corrupt / none) so refusal can surface (§5);
 *  - a refused log is PRESERVED in storage — never overwritten by the read
 *    path (§5: no silent data loss of a playthrough).
 *
 * Referenced, not duplicated (already pinned in `playLog.test.ts`):
 * bit-for-bit rebuild determinism, record-once seed-corruption proof, and the
 * stale-log restart/continue/restamp-once semantics.
 */
import { describe, it, expect } from 'vitest';
import type { Scenario, ScenarioNode, ScenarioEdge, Output } from '../../types/scenario';
import type { RecordKind } from '../logic/types';
import {
  PLAY_LOG_VERSION,
  type PlayLog,
  startSession,
  recordChoice,
  undo,
  rebuildStateFromLog,
  serializeLog,
  deserializeLog,
  saveLog,
  clearLog,
  loadLog,
  readLogEntry,
} from './playLog';

function node(id: string, data: Partial<ScenarioNode['data']> = {}): ScenarioNode {
  return { id, type: 'node', position: { x: 0, y: 0 }, data: { title: id, content: '', ...data } };
}
function edge(id: string, source: string, target: string): ScenarioEdge {
  return { id, source, target };
}

/** Minimal roll + capture scenario: start (onEnter roll, submit captures) → end. */
function buildScenario(): { scenario: Scenario; ask: Output } {
  const ask: Output = { id: 'ask', type: 'number', input: { var: 'answer' } };
  const scenario: Scenario = {
    id: 'sc-playlog-contract',
    version: '2.0',
    meta: { title: 'contract', created: '', modified: '' },
    startNodeId: 'start',
    settings: { undoModel: 'linear' },
    variables: [
      { id: 'answer', label: 'Answer', type: 'number' },
      { id: 'bonus', label: 'Bonus', type: 'number' },
    ],
    nodes: [
      node('start', {
        outputs: [ask],
        logic: {
          onEnter: [{ type: 'roll', var: 'bonus', min: 1, max: 100 }],
          onExit: [{ type: 'capture', var: 'answer', from: 'eventValue' }],
        },
      }),
      node('end'),
    ],
    edges: [edge('e1', 'start', 'end')],
  };
  return { scenario, ask };
}

const SEED = 424242;

/** INTERNAL key layout (contract §2) — mirrored here only to inspect raw storage. */
const storageKey = (scenarioId: string) => `cynario_playlog_${scenarioId}`;

/** A recorded, saved-shaped log: start (roll bonus) → submit 7 → end. */
function recordedLog(): { scenario: Scenario; log: PlayLog } {
  const { scenario, ask } = buildScenario();
  let s = startSession(scenario, { seed: SEED });
  s = recordChoice(scenario, s, ask, 7);
  return { scenario, log: s.log };
}

describe('contract §3 — unknown record kind replays without error', () => {
  it('a payload carrying an unknown RecordedValue.kind is tolerated by replay', () => {
    const { scenario, log } = recordedLog();
    const baseline = rebuildStateFromLog(scenario, log);

    // A log written by a NEWER minor writer: same shape, plus a record whose
    // kind this reader has never heard of. Replay reads records by KEY, so an
    // unreferenced future-kind record must be ignored, not fatal.
    const future = deserializeLog(serializeLog(log))!;
    future.steps[0].payload!.records['future-effect'] = {
      kind: 'holo-scan' as RecordKind, // unknown to today's reader
      value: { spectral: true },
      at: 'enter',
    };

    let rebuilt: ReturnType<typeof rebuildStateFromLog>;
    expect(() => (rebuilt = rebuildStateFromLog(scenario, future))).not.toThrow();
    // The known records still replay identically — the unknown one is inert.
    expect(rebuilt!.vars).toEqual(baseline.vars);
    expect(rebuilt!.path).toEqual(baseline.path);
  });
});

describe('contract §3 — unknown fields survive a serialize → deserialize round trip', () => {
  it('preserves unknown top-level and payload fields byte-faithfully', () => {
    const { log } = recordedLog();

    // Additive fields a newer minor writer might stamp (never a `v` bump).
    (log as unknown as Record<string, unknown>).contentHash = 'sha256-abc123';
    (log.steps[0].payload as unknown as Record<string, unknown>).annotations = {
      note: 'graded',
    };

    const round = deserializeLog(serializeLog(log));
    expect(round).not.toBeNull();
    expect(round).toEqual(log); // deep-equal ⇒ unknown fields intact
    expect((round as unknown as Record<string, unknown>).contentHash).toBe('sha256-abc123');
    expect((round!.steps[0].payload as unknown as Record<string, unknown>).annotations).toEqual({
      note: 'graded',
    });
  });
});

describe('contract §5 — readLogEntry: distinguishable read statuses', () => {
  it("'none' when nothing is saved", () => {
    const { scenario } = buildScenario();
    clearLog(scenario.id);
    expect(readLogEntry(scenario.id)).toEqual({ status: 'none' });
    expect(loadLog(scenario.id)).toBeNull(); // loadLog compat unchanged
  });

  it("'ok' with the log for a valid persisted playthrough", () => {
    const { scenario, log } = recordedLog();
    saveLog(log);
    const res = readLogEntry(scenario.id);
    expect(res.status).toBe('ok');
    if (res.status === 'ok') expect(res.log).toEqual(log);
    expect(loadLog(scenario.id)).toEqual(log);
    clearLog(scenario.id);
  });

  it("'refused-version' for a well-formed log stamped with an unknown v", () => {
    const { scenario, log } = recordedLog();
    const alien = JSON.parse(serializeLog(log)) as Record<string, unknown>;
    alien.v = PLAY_LOG_VERSION + 1;
    localStorage.setItem(storageKey(scenario.id), JSON.stringify(alien));

    expect(readLogEntry(scenario.id)).toEqual({ status: 'refused-version' });
    expect(loadLog(scenario.id)).toBeNull(); // loadLog compat: still null
    clearLog(scenario.id);
  });

  it("'corrupt' for unparseable or shape-invalid blobs (fail closed)", () => {
    const { scenario } = buildScenario();

    localStorage.setItem(storageKey(scenario.id), 'not json {{');
    expect(readLogEntry(scenario.id)).toEqual({ status: 'corrupt' });

    // Right version stamp, wrong shape (no steps array) — corrupt, not refused.
    localStorage.setItem(
      storageKey(scenario.id),
      JSON.stringify({ v: PLAY_LOG_VERSION, scenarioId: scenario.id })
    );
    expect(readLogEntry(scenario.id)).toEqual({ status: 'corrupt' });

    // No version stamp at all — corruption, not a future version.
    localStorage.setItem(storageKey(scenario.id), JSON.stringify({ steps: [] }));
    expect(readLogEntry(scenario.id)).toEqual({ status: 'corrupt' });

    expect(loadLog(scenario.id)).toBeNull();
    clearLog(scenario.id);
  });
});

describe('contract §5 — a refused log is preserved, never overwritten by the read', () => {
  it('leaves the refused blob byte-identical in storage after a refused read', () => {
    const { scenario, log } = recordedLog();
    const alien = JSON.parse(serializeLog(log)) as Record<string, unknown>;
    alien.v = PLAY_LOG_VERSION + 1;
    const raw = JSON.stringify(alien);
    localStorage.setItem(storageKey(scenario.id), raw);

    // Read (and refuse) repeatedly — the artifact must survive untouched until
    // the PLAYER acts; the read path has no right to destroy a playthrough.
    expect(readLogEntry(scenario.id)).toEqual({ status: 'refused-version' });
    expect(loadLog(scenario.id)).toBeNull();
    expect(readLogEntry(scenario.id)).toEqual({ status: 'refused-version' });
    expect(localStorage.getItem(storageKey(scenario.id))).toBe(raw);

    clearLog(scenario.id);
  });
});

describe('contract §5 — structurally malformed steps refuse, never crash replay', () => {
  it('a versioned log whose step payload lacks a records object reads as corrupt', () => {
    const { log } = recordedLog();
    const mangled = JSON.parse(serializeLog(log)) as {
      v: number;
      steps: Array<{ payload?: { records: unknown } }>;
    };
    mangled.steps[0].payload!.records = null;
    const raw = JSON.stringify(mangled);
    expect(mangled.v).toBe(PLAY_LOG_VERSION); // still versioned…
    expect(deserializeLog(raw)).toBeNull(); // …but refused, not crash-later
  });

  it('non-string nodeId / non-object record values read as corrupt', () => {
    const { log } = recordedLog();
    const badNode = deserializeLog(serializeLog(log))!;
    (badNode.steps[0] as { nodeId: unknown }).nodeId = 7;
    expect(deserializeLog(serializeLog(badNode))).toBeNull();

    const badRecord = deserializeLog(serializeLog(log))!;
    (badRecord.steps[0].payload!.records as Record<string, unknown>).bonus = 'bare-string';
    expect(deserializeLog(serializeLog(badRecord))).toBeNull();
  });
});

describe('contract §6 — recorded values are hostile at the sink', () => {
  it("a record keyed '__proto__' cannot pollute prototypes during replay", () => {
    const { scenario, log } = recordedLog();
    const hostile = deserializeLog(serializeLog(log))!;
    // JSON.parse yields an OWN '__proto__' property; force the same shape here.
    Object.defineProperty(hostile.steps[0].payload!.records, '__proto__', {
      value: { kind: 'capture', value: { polluted: true }, at: 'enter' },
      enumerable: true,
      configurable: true,
      writable: true,
    });
    expect(() => rebuildStateFromLog(scenario, hostile)).not.toThrow();
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
  });
});

/**
 * Contract §1 (record-once determinism) — the P2 undo-input-leak repro, pinned as
 * a permanent conformance fixture (senior-eng memo P2, "live note='' vs replay
 * note=7 must now agree").
 *
 * The leak: `undo()` re-opens a step, clearing its choice + exit-phase RECORDS —
 * but `input` (the raw submit/`eventValue`, written exclusively at exit time) also
 * belongs to that vanished exit. If undo leaves it behind, a subsequent choice
 * that submits NO input inherits the stale value; replay threads it as
 * `eventValue`, so a `capture` fabricates a value live play never produced. Same
 * `PlayLog` must rebuild bit-for-bit (§1), so live and replay MUST agree.
 *
 * `input` lives OUTSIDE `records`, so dropping it is additive — no `v` bump (§3).
 */
describe('contract §1 — undo drops the exit-written input (no replay divergence)', () => {
  /**
   * start captures `note` from the submit on exit and offers TWO exits: an `ask`
   * number submit (carries eventValue) and a `skip` button (carries none). Each
   * routes to its own sink node so the input submit closes a step undo can drop.
   */
  function leakScenario(): { scenario: Scenario; ask: Output; skip: Output } {
    const ask: Output = { id: 'ask', type: 'number', input: { var: 'note' } };
    const skip: Output = { id: 'skip', type: 'button', label: 'Skip' };
    const scenario: Scenario = {
      id: 'sc-playlog-undo-input-leak',
      version: '2.0',
      meta: { title: 'undo-input-leak', created: '', modified: '' },
      startNodeId: 'start',
      settings: { undoModel: 'linear' },
      variables: [{ id: 'note', label: 'Note', type: 'number', initial: '' }],
      nodes: [
        node('start', {
          outputs: [ask, skip],
          logic: { onExit: [{ type: 'capture', var: 'note', from: 'eventValue' }] },
        }),
        node('viaAsk'),
        node('viaSkip'),
      ],
      edges: [
        { id: 'e-ask', source: 'start', target: 'viaAsk', sourceHandle: 'ask' },
        { id: 'e-skip', source: 'start', target: 'viaSkip', sourceHandle: 'skip' },
      ],
    };
    return { scenario, ask, skip };
  }

  it("input-submit → undo → button-choice: live note='' equals replay note (was 7)", () => {
    const { scenario, ask, skip } = leakScenario();

    // submit 7 (captures note=7, records input=7), UNDO back to start, then take
    // the button exit which submits NO input — live capture is a no-op, note=''.
    let s = startSession(scenario, { seed: SEED });
    s = recordChoice(scenario, s, ask, 7);
    expect(s.nodeId).toBe('viaAsk');
    expect(s.state.vars.note).toBe(7);

    s = undo(scenario, s);
    expect(s.nodeId).toBe('start');
    // The fix: the re-opened step carries no leaked exit input.
    expect(s.log.steps[0].payload?.input).toBeUndefined();

    s = recordChoice(scenario, s, skip);
    expect(s.nodeId).toBe('viaSkip');
    const live = s.state;
    expect(live.vars.note).toBe(''); // button submitted nothing → capture no-op

    // Replay the very same log. Before the fix the leaked input=7 replayed as
    // eventValue → note=7 (live '' vs replay 7). It must now agree, bit-for-bit.
    const rebuilt = rebuildStateFromLog(scenario, s.log);
    expect(rebuilt.vars.note).toBe('');
    expect(rebuilt.vars).toEqual(live.vars);
    expect(rebuilt.path).toEqual(live.path);

    // And it survives a save → reload round trip identically.
    const round = rebuildStateFromLog(scenario, deserializeLog(serializeLog(s.log))!);
    expect(round.vars).toEqual(live.vars);
  });
});
