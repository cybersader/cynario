import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { Scenario } from '@/types/scenario';
import type { ScenarioChangeSetV1 } from '@/types/scenarioChange';

const ROOT = process.cwd();
const GENERATED_VALIDATOR_PATH = resolve(
  ROOT,
  'src/lib/scenarioChanges/generated/validators.generated.js'
);

function baseScenario(): Scenario {
  return {
    id: 'scenario-under-edit',
    version: '3.0',
    startNodeId: 'start',
    meta: {
      title: 'CSP validation fixture',
      created: '2026-08-25T09:00:00.000Z',
      modified: '2026-08-25T09:00:00.000Z',
    },
    nodes: [
      {
        id: 'start',
        type: 'start',
        position: { x: 0, y: 0 },
        data: {
          title: 'Start',
          content: 'Choose a route.',
          outputs: [{ id: 'finish', type: 'button', label: 'Finish', order: 0 }],
        },
      },
      {
        id: 'end',
        type: 'outcome',
        position: { x: 400, y: 0 },
        data: { title: 'End', content: 'Complete.', outputs: [] },
      },
    ],
    edges: [
      {
        id: 'finish-path',
        source: 'start',
        target: 'end',
        sourceHandle: 'finish',
      },
    ],
  };
}

async function validChange(base: Scenario): Promise<ScenarioChangeSetV1> {
  const { scenarioChangeTargetFingerprint } =
    await import('@/lib/scenarioChanges/targetFingerprint');
  return {
    format: 'cynario-scenario-change/1',
    changeId: '10000000-0000-4000-8000-000000000001',
    batchId: '10000000-0000-4000-8000-000000000002',
    sequence: 1,
    dependsOn: [],
    created: '2026-08-25T10:11:12.345Z',
    summary: 'Rename the start Scene',
    target: {
      scenarioId: base.id,
      schemaVersion: '3.0',
      baseFingerprint: await scenarioChangeTargetFingerprint(base),
    },
    operations: [
      {
        operationId: '10000000-0000-4000-8000-000000000003',
        op: 'scene.update',
        sceneId: 'start',
        set: { title: 'Updated start' },
      },
    ],
  };
}

describe('generated Scenario validators', () => {
  it('stays synchronized with both schemas, AJV version, options, and projection', () => {
    expect(() =>
      execFileSync(process.execPath, ['scripts/gen-scenario-validators.mjs', '--check'], {
        cwd: ROOT,
        stdio: 'pipe',
      })
    ).not.toThrow();
  });

  it('contains no dynamic-code or runtime-compiler dependency', () => {
    const source = readFileSync(GENERATED_VALIDATOR_PATH, 'utf8');
    expect(source).not.toMatch(/\beval\s*\(/);
    expect(source).not.toMatch(/\bnew\s+Function\b/);
    expect(source).not.toMatch(/\bFunction\s*\(/);
    expect(source).not.toMatch(/\brequire\s*\(/);
    expect(source).not.toMatch(/\bimport\s+(?:[^"'`;]*?\s+from\s+)?["']/);
  });

  it('preserves AJV Unicode-length and deep-equality helper semantics', async () => {
    const { validateScenarioChangeContract } = await import('./validation');
    const base = baseScenario();
    const change = await validChange(base);

    const maxAstralSummary = { ...change, summary: '😀'.repeat(500) };
    expect(validateScenarioChangeContract(maxAstralSummary)).toEqual({
      ok: true,
      change: maxAstralSummary,
    });

    const tooLongAstralSummary = { ...change, summary: '😀'.repeat(501) };
    expect(validateScenarioChangeContract(tooLongAstralSummary)).toMatchObject({
      ok: false,
      errors: [
        {
          path: '/summary',
          keyword: 'maxLength',
        },
      ],
    });

    const dependency = '20000000-0000-4000-8000-000000000001';
    expect(
      validateScenarioChangeContract({ ...change, dependsOn: [dependency, dependency] })
    ).toMatchObject({
      ok: false,
      errors: [
        {
          path: '/dependsOn',
          keyword: 'uniqueItems',
        },
      ],
    });
  });

  it('hydrates the store and preserves accepted/rejected contracts while Function is blocked', async () => {
    const nativeFunction = globalThis.Function;
    const blockedFunction = vi.fn(() => {
      throw new EvalError('Function constructor blocked by the production CSP');
    });

    Object.defineProperty(globalThis, 'Function', {
      configurable: true,
      writable: true,
      value: blockedFunction,
    });
    vi.resetModules();

    try {
      const validation = await import('./validation');
      const { parseScenarioChangeBatch } = await import('./parse');
      const { preflightScenarioChanges } = await import('./preflight');
      const store = await import('@/stores/scenarioStore');
      const base = baseScenario();
      base.settings = {
        presentation: { decision: { v: 1, width: 'wide', density: 'compact' } },
      };
      base.nodes[0].data.presentation = {
        decision: { v: 1, placement: 'docked' },
      };
      const change = await validChange(base);

      expect(store.currentScenario).toBeDefined();
      expect(validation.validateScenarioChangeContract(change)).toEqual({ ok: true, change });
      expect(validation.validateCurrentScenarioContract(base)).toEqual({
        ok: true,
        scenario: base,
      });

      const parsed = parseScenarioChangeBatch([
        { name: 'valid.cynario-change', text: JSON.stringify(change) },
      ]);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) return;
      await expect(preflightScenarioChanges(base, parsed.batch)).resolves.toMatchObject({
        ok: true,
      });

      const unknownTargetKey = structuredClone(change) as ScenarioChangeSetV1 & {
        target: ScenarioChangeSetV1['target'] & { unexpected: boolean };
      };
      unknownTargetKey.target.unexpected = true;
      expect(validation.validateScenarioChangeContract(unknownTargetKey)).toEqual({
        ok: false,
        errors: [
          {
            path: '/target/unexpected',
            message: 'must NOT have additional properties',
            keyword: 'additionalProperties',
          },
        ],
      });
      expect(
        parseScenarioChangeBatch([
          { name: 'invalid.cynario-change', text: JSON.stringify(unknownTargetKey) },
        ])
      ).toMatchObject({
        ok: false,
        code: 'invalid-contract',
        path: '/target/unexpected',
      });

      const unknownScenarioKey = Object.assign(structuredClone(base), { unexpected: true });
      expect(validation.validateCurrentScenarioContract(unknownScenarioKey)).toEqual({
        ok: false,
        errors: [
          {
            path: '/unexpected',
            message: 'must NOT have additional properties',
            keyword: 'additionalProperties',
          },
        ],
      });
      const invalidScenarioChange = await validChange(unknownScenarioKey);
      const invalidScenarioParsed = parseScenarioChangeBatch([
        { name: 'invalid-scenario.cynario-change', text: JSON.stringify(invalidScenarioChange) },
      ]);
      expect(invalidScenarioParsed.ok).toBe(true);
      if (!invalidScenarioParsed.ok) return;
      await expect(
        preflightScenarioChanges(unknownScenarioKey, invalidScenarioParsed.batch)
      ).resolves.toMatchObject({
        ok: false,
        code: 'current-schema-invalid',
        details: ['/unexpected: must NOT have additional properties'],
      });
      expect(blockedFunction).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(globalThis, 'Function', {
        configurable: true,
        writable: true,
        value: nativeFunction,
      });
      vi.resetModules();
    }
  });
});
