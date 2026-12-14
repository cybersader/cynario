import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath, URL as NodeURL } from 'node:url';
import ts from 'typescript';

const filename = fileURLToPath(
  new NodeURL('../../../scripts/audience-csp-browser-suite.ts', import.meta.url)
);
if (statSync(filename).size > 256 * 1024)
  throw new Error('Observer source exceeds extraction bound');
const source = ts.createSourceFile(
  filename,
  readFileSync(filename, 'utf8'),
  ts.ScriptTarget.Latest,
  true
);
const baseline = source.statements.find(
  (node): node is ts.FunctionDeclaration =>
    ts.isFunctionDeclaration(node) && node.name?.text === 'keyboardScrollBaseline'
);
if (!baseline?.body) throw new Error('Expected keyboard baseline declaration');
const callbacks: ts.ArrowFunction[] = [];
function select(node: ts.Node): void {
  if (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    ts.isIdentifier(node.expression.expression) &&
    node.expression.expression.text === 'frame' &&
    node.expression.name.text === 'evaluateHandle' &&
    node.arguments.length === 1 &&
    ts.isArrowFunction(node.arguments[0])
  )
    callbacks.push(node.arguments[0]);
  ts.forEachChild(node, select);
}
select(baseline.body);
if (callbacks.length !== 1) throw new Error('Expected exactly one inline scroll observer');
const code = ts.transpileModule(`const createObserver = ${callbacks[0].getText(source)};`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText;

interface Probe {
  supported: boolean;
  sameEndpoint(): boolean;
  complete(): boolean;
  offset(): number | null;
  snapshot(): readonly [boolean, boolean, boolean, boolean, boolean, number | null];
  dispose(): void;
}
type EventKind = 'keydown' | 'scroll' | 'scrollend';
interface ModeledInput {
  isTrusted: boolean;
  target: unknown;
  key?: string;
}
type Handler = (input: ModeledInput) => void;
let active: Probe | null = null;
afterEach(() => {
  active?.dispose();
  active = null;
});

function fixture() {
  if (active) throw new Error('Only one modeled observer per case');
  const handlers = new Map<string, Handler>();
  const element = {
    isConnected: true,
    ownerDocument: null as unknown,
    scrollTop: 0,
    scrollLeft: 0,
    onscrollend: null,
    addEventListener(kind: string, handler: Handler) {
      if (handlers.has(kind) || handlers.size >= 3) throw new Error('Unexpected observer listener');
      handlers.set(kind, handler);
    },
    removeEventListener(kind: string, handler: Handler) {
      if (handlers.get(kind) === handler) handlers.delete(kind);
    },
  };
  const endpoint = { selected: element as unknown, count: 1 as 0 | 1 | 2 };
  const owner = {
    querySelector: () => endpoint.selected,
    querySelectorAll: () => Array.from({ length: endpoint.count }, () => endpoint.selected),
  };
  element.ownerDocument = owner;
  // Execute the actual serialized callback, not the suite entry or a copied predicate.
  // Its only injected global is the modeled document; no production code is hoisted or changed.
  const probe = new Function('document', code + '\nreturn createObserver();')(owner) as Probe;
  active = probe;
  expect(probe.supported).toBe(true);
  expect(probe.sameEndpoint()).toBe(true);
  expect([...handlers.keys()]).toEqual(['keydown', 'scroll', 'scrollend']);
  function emit(kind: EventKind, input: Partial<ModeledInput> = {}) {
    const handler = handlers.get(kind);
    if (!handler) throw new Error('Missing captured handler');
    // Plain modeled inputs, NOT real browser Events. No native trust or delivery is proved here.
    handler({ isTrusted: true, target: element, key: 'PageDown', ...input });
  }
  function endAt(y = 100) {
    emit('keydown');
    element.scrollTop = y;
    emit('scroll');
    emit('scrollend');
    expect(probe.complete()).toBe(true);
    expect(probe.offset()).toBe(y);
  }
  return { probe, element, endpoint, handlers, emit, endAt };
}

describe('actual audience scroll observer with modeled handler inputs (not native proof)', () => {
  it.each(['same-offset', 'horizontal-only'] as const)(
    'retains a qualifying vertical ending after %s scroll',
    (kind) => {
      const { probe, element, emit, endAt } = fixture();
      endAt();
      if (kind === 'horizontal-only') element.scrollLeft = 25;
      emit('scroll');
      expect(probe.complete()).toBe(true);
      expect(probe.offset()).toBe(100);
      expect(probe.snapshot()).toEqual([true, true, true, true, true, 55]);
    }
  );

  it('invalidates changed Y and requires a fresh qualifying end', () => {
    const { probe, element, emit, endAt } = fixture();
    endAt();
    element.scrollTop = 125;
    emit('scroll');
    expect(probe.complete()).toBe(false);
    expect(probe.offset()).toBeNull();
    expect(probe.snapshot()).toEqual([true, true, true, true, false, 27]);
    emit('scrollend');
    expect(probe.complete()).toBe(true);
    expect(probe.offset()).toBe(125);
    expect(probe.snapshot()[5]).toBe(63);
  });

  it('cannot restore an invalidated ending merely by returning to its old Y', () => {
    const { probe, element, emit, endAt } = fixture();
    endAt();
    element.scrollTop = 125;
    emit('scroll');
    element.scrollTop = 100;
    emit('scroll');
    expect(probe.complete()).toBe(false);
    expect(probe.offset()).toBeNull();
    emit('scrollend');
    expect(probe.complete()).toBe(true);
  });

  it('resets on a new PageDown and requires new progress followed by an end', () => {
    const { probe, element, emit, endAt } = fixture();
    endAt();
    emit('keydown');
    emit('scroll');
    emit('scrollend');
    expect(probe.complete()).toBe(false);
    expect(probe.offset()).toBeNull();
    element.scrollTop = 150;
    emit('scroll');
    expect(probe.complete()).toBe(false);
    emit('scrollend');
    expect(probe.complete()).toBe(true);
    expect(probe.offset()).toBe(150);
  });

  it('does not accept keyboard progress without a prior qualifying end', () => {
    const { probe, element, emit } = fixture();
    emit('keydown');
    element.scrollTop = 100;
    emit('scroll');
    emit('scroll');
    expect(probe.complete()).toBe(false);
    expect(probe.offset()).toBeNull();
  });

  it('does not accept scroll and end without a qualifying PageDown', () => {
    const { probe, element, emit } = fixture();
    element.scrollTop = 100;
    emit('scroll');
    emit('scrollend');
    expect(probe.complete()).toBe(false);
    expect(probe.offset()).toBeNull();
  });

  it.each([0, -1])('rejects nonpositive/nonprogressing vertical offset %s', (y) => {
    const { probe, element, emit } = fixture();
    emit('keydown');
    element.scrollTop = y;
    emit('scroll');
    emit('scrollend');
    expect(probe.complete()).toBe(false);
  });

  it.each([
    ['keydown', 'untrusted'],
    ['keydown', 'wrong-target'],
    ['scroll', 'untrusted'],
    ['scroll', 'wrong-target'],
    ['scrollend', 'untrusted'],
    ['scrollend', 'wrong-target'],
  ] as const)('cannot authorize completion through %s with %s input', (kind, invalid) => {
    const { probe, element, emit } = fixture();
    const rejected = invalid === 'untrusted' ? { isTrusted: false } : { target: {} };
    emit('keydown', kind === 'keydown' ? rejected : {});
    element.scrollTop = 100;
    emit('scroll', kind === 'scroll' ? rejected : {});
    emit('scrollend', kind === 'scrollend' ? rejected : {});
    expect(probe.complete()).toBe(false);
    expect(probe.offset()).toBeNull();
  });

  it('does not authorize progress with another key', () => {
    const { probe, element, emit } = fixture();
    emit('keydown', { key: 'ArrowDown' });
    element.scrollTop = 100;
    emit('scroll');
    emit('scrollend');
    expect(probe.complete()).toBe(false);
  });

  it.each(['detached', 'replaced', 'duplicate', 'other-document'] as const)(
    'rejects a formerly valid ending with a %s endpoint',
    (kind) => {
      const { probe, element, endpoint, emit, endAt } = fixture();
      endAt();
      if (kind === 'detached') element.isConnected = false;
      if (kind === 'replaced') endpoint.selected = {};
      if (kind === 'duplicate') endpoint.count = 2;
      if (kind === 'other-document') element.ownerDocument = {};
      emit('scrollend');
      expect(probe.sameEndpoint()).toBe(false);
      expect(probe.complete()).toBe(false);
      expect(probe.offset()).toBeNull();
    }
  );

  it('invalidates an exact fractional offset change without epsilon tolerance', () => {
    const { probe, element, emit, endAt } = fixture();
    endAt(100.25);
    element.scrollTop = 100.25 + 1e-7;
    emit('scroll');
    expect(probe.complete()).toBe(false);
    expect(probe.offset()).toBeNull();
    emit('scrollend');
    expect(probe.complete()).toBe(true);
    expect(probe.offset()).toBe(element.scrollTop);
  });

  it('detaches all captured listeners and refuses completion after disposal', () => {
    const { probe, handlers, endAt } = fixture();
    endAt();
    probe.dispose();
    expect(handlers.size).toBe(0);
    expect(probe.sameEndpoint()).toBe(false);
    expect(probe.complete()).toBe(false);
    expect(probe.offset()).toBeNull();
  });
});
