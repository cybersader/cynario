import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath, URL as NodeURL } from 'node:url';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

const serverFilename = fileURLToPath(
  new NodeURL('../../../node_modules/playwright-core/lib/server/browserContext.js', import.meta.url)
);
if (statSync(serverFilename).size > 256 * 1024)
  throw new Error('Playwright browserContext source exceeds extraction bound');
const serverSource = ts.createSourceFile(
  serverFilename,
  readFileSync(serverFilename, 'utf8'),
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.JS
);

function serviceWorkerBlockTemplate(): string {
  const matches: ts.NoSubstitutionTemplateLiteral[] = [];
  function visit(node: ts.Node): void {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'addInitScript' &&
      node.arguments.length === 2 &&
      ts.isNoSubstitutionTemplateLiteral(node.arguments[1]) &&
      node.arguments[1].text.includes('Service Worker registration blocked by Playwright')
    )
      matches.push(node.arguments[1]);
    ts.forEachChild(node, visit);
  }
  visit(serverSource);
  if (matches.length !== 1)
    throw new Error('Expected one Playwright service-worker block template');
  return matches[0].text;
}

const actualTemplate = serviceWorkerBlockTemplate();
type TemplateConsole = { warn: (message: string) => void };
type TemplateRunner = (navigator: object, DOMException: unknown, console: TemplateConsole) => void;
const runTemplate = new Function(
  'navigator',
  'DOMException',
  'console',
  actualTemplate
) as TemplateRunner;

class ModeledDOMException extends Error {
  constructor(message: string, name: string) {
    super(message);
    Object.defineProperty(this, 'name', { configurable: true, value: name });
  }
}

function navigatorWithServiceWorker(getter: () => unknown): object {
  return Object.defineProperty({}, 'serviceWorker', { configurable: true, get: getter });
}

function captureThrown(run: () => void): unknown {
  try {
    run();
    return undefined;
  } catch (error) {
    return error;
  }
}

const quietConsole: TemplateConsole = Object.freeze({ warn: vi.fn() });

describe('patched Playwright serviceWorkers:block init template', () => {
  it('reads an accessible API once and replaces registration with the original blocking behavior', async () => {
    const originalRegister = vi.fn();
    const serviceWorker = { register: originalRegister };
    const getter = vi.fn(() => serviceWorker);
    const warn = vi.fn();

    runTemplate(navigatorWithServiceWorker(getter), ModeledDOMException, Object.freeze({ warn }));

    expect(getter).toHaveBeenCalledTimes(1);
    expect(serviceWorker.register).not.toBe(originalRegister);
    await serviceWorker.register();
    expect(originalRegister).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith('Service Worker registration blocked by Playwright');
  });

  it('reads an absent API once and performs no registration work', () => {
    const getter = vi.fn(() => undefined);

    expect(() =>
      runTemplate(navigatorWithServiceWorker(getter), ModeledDOMException, quietConsole)
    ).not.toThrow();
    expect(getter).toHaveBeenCalledTimes(1);
  });

  it('treats only an inaccessible DOMException SecurityError getter as absent', () => {
    const inaccessible = new ModeledDOMException('inaccessible', 'SecurityError');
    const getter = vi.fn(() => {
      throw inaccessible;
    });

    expect(() =>
      runTemplate(navigatorWithServiceWorker(getter), ModeledDOMException, quietConsole)
    ).not.toThrow();
    expect(getter).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['another DOMException', new ModeledDOMException('aborted', 'AbortError')],
    ['an ordinary Error', new Error('ordinary')],
    ['a primitive', 17],
    ['a name-only lookalike', Object.freeze({ name: 'SecurityError' })],
  ])('rethrows %s from the initial getter by identity', (_label, thrown) => {
    const getter = vi.fn(() => {
      throw thrown;
    });

    expect(
      captureThrown(() =>
        runTemplate(navigatorWithServiceWorker(getter), ModeledDOMException, quietConsole)
      )
    ).toBe(thrown);
    expect(getter).toHaveBeenCalledTimes(1);
  });

  it('preserves the original getter value when instanceof classification throws', () => {
    const original = Object.freeze({ source: 'getter' });
    const classifierFailure = new Error('classifier');
    const ThrowingDOMException = function () {};
    Object.defineProperty(ThrowingDOMException, Symbol.hasInstance, {
      value: () => {
        throw classifierFailure;
      },
    });

    expect(
      captureThrown(() =>
        runTemplate(
          navigatorWithServiceWorker(() => {
            throw original;
          }),
          ThrowingDOMException,
          quietConsole
        )
      )
    ).toBe(original);
  });

  it('preserves the original getter value when name classification throws', () => {
    const original = new ModeledDOMException('inaccessible', 'SecurityError');
    const classifierFailure = new Error('classifier');
    Object.defineProperty(original, 'name', {
      get: () => {
        throw classifierFailure;
      },
    });

    expect(
      captureThrown(() =>
        runTemplate(
          navigatorWithServiceWorker(() => {
            throw original;
          }),
          ModeledDOMException,
          quietConsole
        )
      )
    ).toBe(original);
  });

  it.each([
    ['ordinary assignment error', new Error('assignment')],
    ['SecurityError assignment', new ModeledDOMException('assignment', 'SecurityError')],
  ])('allows %s to escape by identity', (_label, assignmentFailure) => {
    const serviceWorker = Object.defineProperty({}, 'register', {
      configurable: true,
      set: () => {
        throw assignmentFailure;
      },
    });

    expect(
      captureThrown(() =>
        runTemplate(
          navigatorWithServiceWorker(() => serviceWorker),
          ModeledDOMException,
          quietConsole
        )
      )
    ).toBe(assignmentFailure);
  });
});
