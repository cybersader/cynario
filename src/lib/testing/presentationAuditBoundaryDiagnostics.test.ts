import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath, URL as NodeURL } from 'node:url';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

const filename = fileURLToPath(
  new NodeURL('../../../scripts/presentation-audit-csp-browser-suite.ts', import.meta.url)
);
if (statSync(filename).size > 256 * 1024)
  throw new Error('Recovery proof source exceeds extraction bound');
const source = ts.createSourceFile(
  filename,
  readFileSync(filename, 'utf8'),
  ts.ScriptTarget.Latest,
  true
);
const declarations: ts.FunctionDeclaration[] = [];
function visit(node: ts.Node): void {
  if (
    ts.isFunctionDeclaration(node) &&
    ['cleanBoundary', 'boundary'].includes(node.name?.text ?? '')
  )
    declarations.push(node);
  ts.forEachChild(node, visit);
}
visit(source);
if (declarations.length !== 2) throw new Error('Expected exact recovery boundary functions');
const script = ts.transpileModule(declarations.map((node) => node.getText(source)).join('\n'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText;

function proof() {
  return {
    installed: true,
    beforeScripts: true,
    hooksIntact: true,
    storageUnchanged: true,
    setItem: 0,
    removeItem: 0,
    clear: 0,
    violations: 0,
  };
}
function harness() {
  const error = vi.fn();
  const require = vi.fn((condition: unknown, code: string) => {
    if (!condition) throw new Error(code);
  });
  const factory = new Function(
    'require',
    'console',
    'step',
    'PROBE',
    `${script}\nreturn { cleanBoundary, boundary };`
  ) as (
    guard: typeof require,
    console: { error: typeof error },
    step: (operation: () => Promise<unknown>) => Promise<unknown>,
    probe: string
  ) => {
    cleanBoundary: (value: ReturnType<typeof proof>) => void;
    boundary: (page: { evaluate: () => Promise<unknown> }) => Promise<unknown>;
  };
  return {
    ...factory(require, { error }, (operation) => operation(), 'synthetic-probe'),
    error,
    require,
  };
}

describe('failure-only recovery boundary diagnostics', () => {
  it('keeps a valid boundary silent and preserves the guard', async () => {
    const test = harness();
    const value = proof();
    test.cleanBoundary(value);
    expect(await test.boundary({ evaluate: async () => value })).toBe(value);
    expect(test.error).not.toHaveBeenCalled();
    expect(test.require).toHaveBeenCalledWith(true, 'GUARD');
  });

  it.each([
    'installed',
    'beforeScripts',
    'hooksIntact',
    'storageUnchanged',
    'setItem',
    'removeItem',
    'clear',
    'violations',
  ] as const)(
    'reports only finite boolean evidence for failed %s without changing the refusal',
    (name) => {
      const test = harness();
      const value = {
        ...proof(),
        [name]: ['installed', 'beforeScripts', 'hooksIntact', 'storageUnchanged'].includes(name)
          ? false
          : 987654321,
        raw: 'PRIVATE-CONTENT https://secret.invalid/token?id=private',
      };
      expect(() => test.cleanBoundary(value)).toThrow('GUARD');
      expect(test.error).toHaveBeenCalledTimes(1);
      const message = test.error.mock.calls[0][0] as string;
      expect(message.startsWith('RECOVERY_BOUNDARY_DIAGNOSTIC ')).toBe(true);
      const diagnostic = JSON.parse(message.slice('RECOVERY_BOUNDARY_DIAGNOSTIC '.length));
      expect(Object.keys(diagnostic)).toEqual([
        'probePresent',
        'installed',
        'beforeScripts',
        'hooksIntact',
        'storageUnchanged',
        'setItemNonzero',
        'removeItemNonzero',
        'clearNonzero',
        'violationsNonzero',
      ]);
      expect(Object.values(diagnostic).every((value) => typeof value === 'boolean')).toBe(true);
      expect(
        diagnostic[
          ['setItem', 'removeItem', 'clear', 'violations'].includes(name) ? `${name}Nonzero` : name
        ]
      ).toBe(['setItem', 'removeItem', 'clear', 'violations'].includes(name));
      expect(message).not.toContain('PRIVATE-CONTENT');
      expect(message).not.toContain('secret.invalid');
      expect(message).not.toContain('987654321');
    }
  );

  it('reports only missing-probe presence when no boundary proof can be captured', async () => {
    const test = harness();
    await expect(test.boundary({ evaluate: async () => null })).rejects.toThrow('GUARD');
    expect(test.error).toHaveBeenCalledExactlyOnceWith(
      'RECOVERY_BOUNDARY_DIAGNOSTIC {"probePresent":false}'
    );
  });
});
