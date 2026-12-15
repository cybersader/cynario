import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Component } from 'svelte';

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as unknown as Record<string, unknown>).ResizeObserver ??= ResizeObserverStub;
if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
      onchange: null,
    }) as MediaQueryList;
}

const OPTIONAL_MODULES = [
  '@/components/scenario-changes/AiChangesModal.svelte',
  '@/components/ai-edit-kit/AiEditKitModal.svelte',
  '@/lib/aiEditKit',
  '@/lib/aiEditKitEntityIndex',
  '@/lib/aiContextPackaging',
  '@/lib/scenarioChanges/authoringContext',
  '@/lib/scenarioChanges/parse',
  '@/lib/scenarioChanges/preflight',
  '@/lib/scenarioChanges/validation',
  '@/lib/scenarioChanges/generated/validators.generated.js',
  'ajv/dist/2020',
  'ajv/dist/standalone',
] as const;

let cleanups: Array<() => Promise<void>> = [];

async function blockDynamicCodeAndOptionalScenarioChanges(
  run: (
    blockedFunction: ReturnType<typeof vi.fn>,
    blockedEval: ReturnType<typeof vi.fn>
  ) => Promise<void>
): Promise<void> {
  const nativeFunction = globalThis.Function;
  const nativeEval = globalThis.eval;
  const blockedFunction = vi.fn(() => {
    throw new EvalError('Function constructor blocked by the production CSP');
  });
  const blockedEval = vi.fn(() => {
    throw new EvalError('eval blocked by the production CSP');
  });
  const optionalEvaluation = vi.fn();

  for (const moduleId of OPTIONAL_MODULES) {
    vi.doMock(moduleId, () => {
      optionalEvaluation(moduleId);
      throw new Error(
        `Optional Scenario-change module evaluated during ordinary startup: ${moduleId}`
      );
    });
  }
  vi.resetModules();
  Object.defineProperty(globalThis, 'Function', {
    configurable: true,
    writable: true,
    value: blockedFunction,
  });
  Object.defineProperty(globalThis, 'eval', {
    configurable: true,
    writable: true,
    value: blockedEval,
  });

  try {
    await run(blockedFunction, blockedEval);
    expect(optionalEvaluation).not.toHaveBeenCalled();
  } finally {
    Object.defineProperty(globalThis, 'Function', {
      configurable: true,
      writable: true,
      value: nativeFunction,
    });
    Object.defineProperty(globalThis, 'eval', {
      configurable: true,
      writable: true,
      value: nativeEval,
    });
    for (const moduleId of OPTIONAL_MODULES) vi.doUnmock(moduleId);
    vi.resetModules();
  }
}

async function mountIntoDocument(component: Component): Promise<HTMLElement> {
  const svelte = await import('svelte');
  const target = document.createElement('div');
  document.body.appendChild(target);
  const instance = svelte.mount(component, { target, props: {} });
  svelte.flushSync();
  cleanups.push(async () => {
    await svelte.unmount(instance);
    target.remove();
  });
  return target;
}

afterEach(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
  cleanups = [];
  localStorage.clear();
  document.body.innerHTML = '';
  history.replaceState(null, '', '/');
});

describe('ordinary Cynario startup under strict CSP', () => {
  it('hydrates ScenarioList without evaluating optional Scenario-change modules', async () => {
    await blockDynamicCodeAndOptionalScenarioChanges(async (blockedFunction, blockedEval) => {
      localStorage.clear();
      history.replaceState(null, '', '/scenarios');
      const { default: ScenarioList } = await import('./ScenarioList.svelte');

      const target = await mountIntoDocument(ScenarioList as never);

      const elements = [...target.getElementsByTagName('*')];
      expect(elements.some((element) => element.hasAttribute('data-empty-library'))).toBe(true);
      expect(
        elements.some((element) => element.getAttribute('data-open-playground') === 'empty')
      ).toBe(true);
      expect(blockedFunction).not.toHaveBeenCalled();
      expect(blockedEval).not.toHaveBeenCalled();
    });
  });

  it('hydrates Scenario Home without evaluating the user-action AI edit-kit boundary', async () => {
    await blockDynamicCodeAndOptionalScenarioChanges(async (blockedFunction, blockedEval) => {
      localStorage.clear();
      const { createScenario, saveScenario } = await import('@/lib/storage');
      const saved = saveScenario(createScenario('Strict CSP Scenario Home fixture'));
      expect(saved.persisted).toBe(true);
      history.replaceState(
        null,
        '',
        `/scenarios/detail?id=${encodeURIComponent(saved.scenario.id)}`
      );
      const { default: OwnedScenarioDetail } =
        await import('./scenario-detail/OwnedScenarioDetail.svelte');

      const target = await mountIntoDocument(OwnedScenarioDetail as never);
      await vi.waitFor(() => {
        expect(
          [...target.getElementsByTagName('*')].some((element) =>
            element.hasAttribute('data-ai-edit-kit-entry')
          )
        ).toBe(true);
      });
      expect(
        [...target.getElementsByTagName('*')].some((element) =>
          element.hasAttribute('data-ai-edit-kit-modal')
        )
      ).toBe(false);
      expect(blockedFunction).not.toHaveBeenCalled();
      expect(blockedEval).not.toHaveBeenCalled();
    });
  });

  it('hydrates ScenarioBuilder from persisted storage without evaluating optional Scenario-change modules', async () => {
    await blockDynamicCodeAndOptionalScenarioChanges(async (blockedFunction, blockedEval) => {
      localStorage.clear();
      const { createScenario, saveScenario } = await import('@/lib/storage');
      const saved = saveScenario(createScenario('Strict CSP Builder fixture'));
      expect(saved.persisted).toBe(true);
      history.replaceState(null, '', `/builder?id=${encodeURIComponent(saved.scenario.id)}`);
      const { default: ScenarioBuilder } = await import('./ScenarioBuilder.svelte');

      const target = await mountIntoDocument(ScenarioBuilder as never);
      await vi.waitFor(() => {
        expect(
          [...target.getElementsByTagName('*')].some(
            (element) =>
              element.hasAttribute('data-scenario-builder') &&
              element.getAttribute('data-scenario-id') === saved.scenario.id
          )
        ).toBe(true);
      });

      expect(blockedFunction).not.toHaveBeenCalled();
      expect(blockedEval).not.toHaveBeenCalled();
    });
  });
});
