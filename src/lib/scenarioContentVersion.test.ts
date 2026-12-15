/** Synthetic data only. The author-set Scenario version, meta.contentVersion. */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  CONTENT_VERSION_MAX_LENGTH,
  contentVersionProblem,
  normalizeContentVersion,
  readContentVersion,
} from './scenarioContentVersion';
import { validateScenario } from './validateScenario';
import {
  exportScenario,
  getScenario,
  inspectImport,
  saveScenario,
  SCHEMA_VERSION,
} from './storage';

function current(meta: Record<string, unknown> = {}) {
  return {
    id: 'content-version-synthetic',
    version: '3.0',
    startNodeId: 'start',
    meta: {
      title: 'Version drill',
      created: '2026-11-01T00:00:00.000Z',
      modified: '2026-11-28T00:00:00.000Z',
      ...meta,
    },
    nodes: [
      {
        id: 'start',
        type: 'start',
        position: { x: 0, y: 0 },
        data: { title: 'Start', content: 'Hello', sceneMode: 'decision', outputs: [] },
      },
    ],
    edges: [],
  };
}

const v1Scenario = {
  id: 'content-version-legacy',
  version: '1.0',
  meta: { title: 'Legacy', created: '2025-01-01', modified: '2025-01-01' },
  nodes: [
    {
      id: 'n1',
      type: 'start',
      position: { x: 0, y: 0 },
      data: { title: 'Start', content: 'hello', choices: [{ id: 'c1', label: 'Go' }] },
    },
  ],
  edges: [],
};

beforeEach(() => localStorage.clear());

describe('meta.contentVersion validation', () => {
  it.each(['1.2', 'Spring 2027', 'v3 draft', 'x'.repeat(CONTENT_VERSION_MAX_LENGTH)])(
    'accepts %j',
    (value) => {
      expect(contentVersionProblem(value)).toBeNull();
      expect(validateScenario(current({ contentVersion: value }))).toEqual({
        ok: true,
        errors: [],
      });
    }
  );

  it.each([
    ['a number', 1.2],
    ['an empty string', ''],
    ['surrounding spaces', ' 1.2 '],
    ['a line break', '1.2\nrelease'],
    ['a tab', '1.2\trelease'],
    ['a line separator', '1.2\u2028release'],
    ['text over the cap', 'x'.repeat(CONTENT_VERSION_MAX_LENGTH + 1)],
  ])('refuses %s', (_name, value) => {
    expect(contentVersionProblem(value)).not.toBeNull();
    const result = validateScenario(current({ contentVersion: value }));
    expect(result.ok).toBe(false);
    expect(result.errors.join(' ')).toContain('meta.contentVersion');
    expect(readContentVersion(value)).toBeNull();
  });

  it('cleans typed text before it is stored, and treats blank as no version', () => {
    expect(normalizeContentVersion('  Spring   2027 ')).toBe('Spring 2027');
    expect(normalizeContentVersion('1.2\nhotfix')).toBe('1.2 hotfix');
    expect(normalizeContentVersion('   ')).toBeUndefined();
    expect(normalizeContentVersion('y'.repeat(60))).toHaveLength(CONTENT_VERSION_MAX_LENGTH);
    expect(contentVersionProblem(normalizeContentVersion('a\t\tb '))).toBeNull();
  });
});

describe('older Scenarios without a version', () => {
  it('stay valid and load with no version added', () => {
    expect(validateScenario(current())).toEqual({ ok: true, errors: [] });
    const imported = inspectImport(JSON.stringify(current()), 'test');
    expect(imported.ok).toBe(true);
    if (imported.ok) expect('contentVersion' in imported.scenario.meta).toBe(false);
  });

  it('climb the migration ladder from v1 with no version added', () => {
    const imported = inspectImport(JSON.stringify(v1Scenario), 'test');
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.scenario.version).toBe(SCHEMA_VERSION);
    expect('contentVersion' in imported.scenario.meta).toBe(false);
  });

  it('keep a set version through save, reload, export and import', () => {
    const saved = saveScenario(
      current({ contentVersion: 'Spring 2027' }) as unknown as Parameters<typeof saveScenario>[0]
    );
    expect(saved.persisted).toBe(true);
    const reloaded = getScenario('content-version-synthetic')!;
    expect(reloaded.meta.contentVersion).toBe('Spring 2027');
    const again = inspectImport(exportScenario(reloaded), 'test');
    expect(again.ok).toBe(true);
    if (again.ok) expect(again.scenario.meta.contentVersion).toBe('Spring 2027');
  });
});
