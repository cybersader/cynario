import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, URL as NodeURL } from 'node:url';
import ts from 'typescript';
import type { Scenario } from '@/types/scenario';
import type { FixtureJsdomModule } from '../../../scripts/presentation-audit-jsdom-types';

const ROOT = fileURLToPath(new NodeURL('../../../', import.meta.url));
const RUN = '11111111-1111-4111-8111-111111111111';
const OTHER_RUN = '22222222-2222-4222-8222-222222222222';
const ID = 'audit-entry-synthetic';
const CREATED = '2026-09-09T10:00:00.000Z';
const PATHS = [
  '@/lib/storage',
  '@/lib/presentation/presenterSession',
  '@/lib/presentation/presentationEventLog',
  '@/lib/runtime/playLog',
  '@/components/ScenarioPlayer.svelte',
  '@/stores/themeStore',
  '@/stores/confirmStore',
  '@/stores/scenarioStore',
  '@/lib/deployConfig',
] as const;

function sourceImports(filename: string): string[] {
  let text = readFileSync(filename, 'utf8');
  if (filename.endsWith('.svelte')) {
    text = Array.from(
      text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g),
      (match) => match[1]
    ).join('\n');
  } else if (filename.endsWith('.astro')) {
    text =
      (text.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? '') +
      '\n' +
      Array.from(text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g), (match) => match[1]).join(
        '\n'
      );
  }
  const parsed = ts.createSourceFile(
    filename,
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  );
  const imports: string[] = [];
  function visit(node: ts.Node): void {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      const bindings = clause?.namedBindings;
      const onlyTypes =
        clause?.isTypeOnly ||
        (!!bindings &&
          ts.isNamedImports(bindings) &&
          !clause?.name &&
          bindings.elements.length > 0 &&
          bindings.elements.every((item) => item.isTypeOnly));
      if (!onlyTypes) imports.push(node.moduleSpecifier.text);
    } else if (
      ts.isExportDeclaration(node) &&
      !node.isTypeOnly &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const bindings = node.exportClause;
      const onlyTypes =
        bindings &&
        ts.isNamedExports(bindings) &&
        bindings.elements.length > 0 &&
        bindings.elements.every((item) => item.isTypeOnly);
      if (!onlyTypes) imports.push(node.moduleSpecifier.text);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length === 1 &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      imports.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  }
  visit(parsed);
  return imports;
}
function resolveSource(from: string, specifier: string): string | null {
  if (!specifier.startsWith('@/') && !specifier.startsWith('.')) return null;
  const base = specifier.startsWith('@/')
    ? join(ROOT, 'src', specifier.slice(2))
    : resolve(dirname(from), specifier);
  const clean = base.split('?')[0];
  for (const candidate of [
    clean,
    `${clean}.ts`,
    `${clean}.svelte`,
    `${clean}.astro`,
    `${clean}/index.ts`,
  ]) {
    if (existsSync(candidate) && /\.(?:ts|svelte|astro|mjs|js)$/.test(candidate)) return candidate;
  }
  if (/\.(?:css|json|svg|txt|md)$/.test(clean)) return null;
  throw new Error('Unresolved local runtime dependency in recovery entry');
}

function syntheticScenario(): Scenario {
  return {
    id: ID,
    version: '3.0',
    startNodeId: 'opening',
    meta: { title: 'Synthetic existing-run recovery', created: CREATED, modified: CREATED },
    nodes: [
      {
        id: 'opening',
        type: 'node',
        position: { x: 0, y: 0 },
        data: {
          title: 'Opening',
          content: 'Synthetic opening',
          sceneMode: 'decision',
          outputs: [{ id: 'out-1', type: 'button', label: 'Continue' }],
        },
      },
      {
        id: 'ending',
        type: 'node',
        position: { x: 100, y: 0 },
        data: {
          title: 'Earlier ending',
          content: 'Synthetic ending',
          presenterNotes: 'SYNTHETIC-NOTES-ONLY-IN-BUNDLE',
          sceneMode: 'decision',
          outputs: [],
        },
      },
    ],
    edges: [{ id: 'edge', source: 'opening', target: 'ending', sourceHandle: 'out-1' }],
  };
}

async function seed(
  kind: 'matching' | 'legacy' | 'missing' | 'corrupt' = 'matching',
  reopened = true
) {
  // Fixture writers run only before the entry interception boundary.
  const storage = await import('@/lib/storage');
  const runtime = await import('@/lib/runtime/playLog');
  const presenter = await import('@/lib/presentation/presenterSession');
  const events = await import('@/lib/presentation/presentationEventLog');
  const projection = await import('@/lib/presentation/decisionProjection');
  const scenario = storage.saveScenario(syntheticScenario()).scenario;
  const created = await presenter.createFacilitatedPresentationRun(scenario, {
    runId: RUN,
    timestamp: CREATED,
  });
  if (created.status !== 'created') throw new Error('Synthetic presentation setup failed');
  const start = runtime.startSession(scenario, { seed: 42 });
  const savedOpening = JSON.parse(JSON.stringify(start.log)) as typeof start.log;
  const playKey = presenter.facilitatedPlayStorageKey(ID, RUN);
  localStorage.setItem(
    playKey,
    presenter.serializeFacilitatedPlay({
      ...created.facilitatedPlay,
      revision: 1,
      playLog: savedOpening,
    })
  );
  const opened = await events.openPresentationRecorder(scenario, RUN);
  if (opened.status !== 'ok') throw new Error('Synthetic recorder setup failed');
  const recorder = opened.recorder;
  async function commit(log: typeof start.log, nodeIndex: number): Promise<void> {
    const node = scenario.nodes[nodeIndex];
    const route = events.presentationRouteIdentityFromPlayLog(log);
    if (route === null) throw new Error('Synthetic presentation route unavailable');
    const result = await recorder.commit({
      route,
      scene: events.sceneEnteredData(node),
      decision: projection.projectDecisionShown(
        node,
        (node.data.outputs ?? []).map((output) => ({
          outputId: output.id,
          control: 'choice' as const,
          visible: true,
          enabled: true,
          surface: 'scene-content' as const,
          placement: 'inline' as const,
        }))
      ),
      occurredAt: CREATED,
    });
    if (result.status !== 'appended') throw new Error('Synthetic event setup failed');
  }
  await commit(savedOpening, 0);
  const ending = runtime.recordChoice(
    scenario,
    start,
    scenario.nodes[0].data.outputs![0],
    'SYNTHETIC-ANSWER'
  );
  await commit(ending.log, 1);
  if (reopened) {
    recorder.forceNextOccurrence();
    await commit(savedOpening, 0);
  }
  const eventKey = events.presentationRunStorageKey(ID, RUN);
  expect(recorder.snapshot().events).toHaveLength(reopened ? 6 : 4);
  const scenarioKey = storage.savedScenarioStorageKey(ID);
  if (!scenarioKey) throw new Error('Synthetic Scenario key unavailable');
  if (kind === 'legacy') {
    localStorage.removeItem(scenarioKey);
    localStorage.setItem(
      'cynario_scenarios',
      JSON.stringify([
        scenario,
        {
          ...scenario,
          id: 'unrelated-synthetic',
          meta: { ...scenario.meta, title: 'UNRELATED-LEGACY-CANARY' },
        },
      ])
    );
  } else if (kind === 'missing') localStorage.removeItem(scenarioKey);
  else if (kind === 'corrupt') localStorage.setItem(scenarioKey, '{synthetic-corrupt-body');
  localStorage.setItem('cynario_playlog_unrelated-synthetic', 'UNRELATED-PLAYER-CANARY');
  return {
    eventKey,
    playKey,
    pointerKey: presenter.presentationCurrentRunStorageKey(ID),
    scenarioKey,
  };
}

let svelte: typeof import('svelte');
let instance: ReturnType<(typeof import('svelte'))['mount']> | null = null;
let mutations: Array<ReturnType<typeof vi.spyOn>> = [];
let forbidden: Mock<() => never>;
let fetchAttempt: Mock<() => Promise<never>>;
let createUrl: Mock<typeof URL.createObjectURL>;
let revokeUrl: Mock<typeof URL.revokeObjectURL>;
let downloadClick: ReturnType<typeof vi.spyOn>;
let blobs: Blob[] = [];
let expectedStorage: Record<string, string | null> | null = null;
let externalWrite: (key: string, value: string) => void;

function stored(): Record<string, string | null> {
  return Object.fromEntries(
    Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)!)
      .sort()
      .map((key) => [key, localStorage.getItem(key)])
  );
}

beforeEach(() => {
  for (const path of PATHS) vi.doUnmock(path);
  vi.resetModules();
  localStorage.clear();
  document.body.innerHTML = '';
  history.replaceState(null, '', `/scenarios/recovery?id=${ID}&expectedrun=${RUN}`);
  blobs = [];
  mutations = [];
  expectedStorage = null;
  externalWrite = Storage.prototype.setItem.bind(localStorage);
});

afterEach(async () => {
  if (instance) {
    await svelte.unmount(instance);
    instance = null;
  }
  try {
    if (expectedStorage) {
      expect(stored()).toEqual(expectedStorage);
      for (const mutation of mutations) expect(mutation).not.toHaveBeenCalled();
      expect(forbidden).not.toHaveBeenCalled();
      expect(fetchAttempt).not.toHaveBeenCalled();
    }
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    for (const path of PATHS) vi.doUnmock(path);
    localStorage.clear();
    document.body.innerHTML = '';
  }
});

async function enter(): Promise<HTMLElement> {
  expectedStorage = stored();
  vi.resetModules();
  mutations = ['setItem', 'removeItem', 'clear'].map((method) =>
    vi.spyOn(Storage.prototype, method as 'setItem').mockImplementation(() => {
      throw new Error('Unexpected entry storage mutation');
    })
  );
  forbidden = vi.fn(() => {
    throw new Error('Forbidden recovery initialization');
  });
  fetchAttempt = vi.fn(() => Promise.reject(new Error('Recovery must not fetch')));
  vi.stubGlobal('fetch', fetchAttempt);
  vi.doMock('@/lib/storage', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/lib/storage')>();
    return {
      ...actual,
      readScenarioEntry: forbidden,
      getScenarios: forbidden,
      getScenario: forbidden,
      saveScenario: forbidden,
      deleteScenario: forbidden,
      downloadScenario: forbidden,
    };
  });
  vi.doMock('@/lib/presentation/presentationEventLog', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/lib/presentation/presentationEventLog')>();
    return {
      ...actual,
      openPresentationRecorder: forbidden,
      createPresentationRun: forbidden,
      clearPresentationRun: forbidden,
    };
  });
  vi.doMock('@/lib/presentation/presenterSession', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/lib/presentation/presenterSession')>();
    return {
      ...actual,
      openPresentationTimer: forbidden,
      openFacilitatedRunPersistence: forbidden,
      createFacilitatedPresentationRun: forbidden,
      resolveUsablePresentationRun: forbidden,
    };
  });
  vi.doMock('@/lib/runtime/playLog', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/lib/runtime/playLog')>();
    return {
      ...actual,
      startSession: forbidden,
      resumeSession: forbidden,
      recordChoice: forbidden,
      saveLog: forbidden,
      readLogEntry: forbidden,
      loadLog: forbidden,
      clearLog: forbidden,
    };
  });
  for (const path of [
    '@/components/ScenarioPlayer.svelte',
    '@/stores/themeStore',
    '@/stores/confirmStore',
    '@/stores/scenarioStore',
    '@/lib/deployConfig',
  ]) {
    vi.doMock(path, () => {
      forbidden();
      return {};
    });
  }
  const NativeURL = URL;
  createUrl = vi.fn<typeof URL.createObjectURL>((value) => {
    if (!(value instanceof Blob)) throw new Error('Synthetic audit download must be a Blob');
    blobs.push(value);
    return 'blob:synthetic-audit-download';
  });
  revokeUrl = vi.fn<typeof URL.revokeObjectURL>();
  vi.stubGlobal(
    'URL',
    class extends NativeURL {
      static createObjectURL = createUrl;
      static revokeObjectURL = revokeUrl;
    }
  );
  downloadClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  svelte = await import('svelte');
  // No recovery runtime/component module was imported before the mutation and init guards.
  const { default: Recovery } = await import('./PresentationAuditRecovery.svelte');
  const target = document.createElement('div');
  document.body.appendChild(target);
  instance = svelte.mount(Recovery as never, { target });
  await svelte.tick();
  return target;
}
async function click(target: HTMLElement, selector: string): Promise<void> {
  const button = target.querySelector<HTMLButtonElement>(selector);
  expect(button).not.toBeNull();
  button!.click();
  await svelte.tick();
}
async function beginDownload(target: HTMLElement): Promise<void> {
  await click(target, '[data-audit-prepare]');
  await vi.waitFor(() => expect(target.querySelector('[data-audit-download]')).not.toBeNull());
  await click(target, '[data-audit-download]');
  await vi.waitFor(() =>
    expect(target.querySelector('[data-audit-confirmation="scope"]')).not.toBeNull()
  );
}
async function confirm(target: HTMLElement): Promise<void> {
  target.querySelector<HTMLInputElement>('[data-audit-acknowledge]')!.click();
  await svelte.tick();
  await click(target, '[data-audit-confirm]');
}
function blobText(blob: Blob): Promise<string> {
  return new Promise((resolveText, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === 'string'
        ? resolveText(reader.result)
        : reject(new Error('Synthetic bundle read failed'));
    reader.onerror = () => reject(new Error('Synthetic bundle read failed'));
    reader.readAsText(blob);
  });
}
function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value && typeof value === 'object') return Object.values(value).flatMap(strings);
  return [];
}

function expectCheckpointCopy(target: HTMLElement, matching: boolean): void {
  const paragraphs = Array.from(
    target.querySelectorAll('[data-audit-checkpoint] > p'),
    (paragraph) => (paragraph.textContent ?? '').replace(/[ \t\r\n\f]+/g, ' ').trim()
  );
  expect(paragraphs.slice(0, 2)).toEqual(
    matching
      ? ['Saved PlayLog validated against matching Scenario content.', 'Scene opening, revision 1']
      : ['Saved checkpoint not validated: scenario mismatch.', 'Recorded Scene opening']
  );
  expect(paragraphs).toContain(
    'Checkpoint validation does not prove whole-run resumability or successful Mode/event settlement. This page never resumes or creates a run.'
  );
}

describe('recovery harness disposal proof', () => {
  const suite = readFileSync(join(ROOT, 'scripts/presentation-audit-csp-browser-suite.ts'), 'utf8');
  const parsed = ts.createSourceFile('recovery-suite.ts', suite, ts.ScriptTarget.Latest, true);
  const declarations: string[] = [];
  function select(node: ts.Node): void {
    if (
      ts.isFunctionDeclaration(node) &&
      node.name &&
      ['installBoundary', 'parseDisposalBoundary', 'cleanBoundary'].includes(node.name.text)
    ) {
      declarations.push(node.getText(parsed));
    } else if (
      ts.isVariableStatement(node) &&
      node.declarationList.declarations.some(
        (item) => ts.isIdentifier(item.name) && item.name.text === 'DISPOSAL_REPORT_PREFIX'
      )
    )
      declarations.push(node.getText(parsed));
    else ts.forEachChild(node, select);
  }
  select(parsed);
  // Execute only the actual observer/validator/assertion declarations, never the suite entry,
  // its fixture imports, Playwright, or a duplicated implementation.
  const code = ts.transpileModule(declarations.join('\n'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  function harness(realm: Window & typeof globalThis = window) {
    return new Function(
      'window',
      'document',
      'location',
      'Storage',
      'localStorage',
      'sessionStorage',
      'console',
      'require',
      code + '\nreturn { installBoundary, parseDisposalBoundary, cleanBoundary };'
    )(
      realm,
      realm.document,
      realm.location,
      realm.Storage,
      realm.localStorage,
      realm.sessionStorage,
      realm.console,
      (condition: unknown) => {
        if (!condition) throw new Error('Synthetic boundary refusal');
      }
    ) as {
      installBoundary(input: {
        origin: string;
        path: string;
        entries: Array<[string, string]>;
        probe: string;
        generation: number;
        reportPrefix: string;
      }): void;
      parseDisposalBoundary(
        text: string,
        generation: number
      ): Readonly<Record<string, unknown>> | null;
      cleanBoundary(value: Readonly<Record<string, unknown>>): void;
    };
  }
  const prefix = 'RECOVERY_DISPOSAL_BOUNDARY ';
  const valid = {
    generation: 1,
    ownedDocument: true,
    trustedPagehide: true,
    installed: true,
    beforeScripts: true,
    hooksIntact: true,
    storageUnchanged: true,
    setItem: 0,
    removeItem: 0,
    clear: 0,
    violations: 0,
  };

  it('keeps real navigation, late arming, boundary acceptance, and context closure', () => {
    expect(declarations).toHaveLength(4);
    expect(suite).not.toMatch(/__reportRecoveryBoundary|queueMicrotask/);
    expect(suite).toMatch(/stage = 'PRESERVATION';\s*await boundary\(page, true\);/);
    expect(suite).toContain("const DISPOSAL_ROUTE = '/__recovery_disposal_blank';");
    expect(suite).toContain('const sourceDocument = document;');
    expect(suite).toMatch(/event\.target === sourceDocument &&\s*event\.currentTarget === window/);
    expect(suite).toMatch(
      /request\.frame\(\)\.page\(\) === ownedPage &&\s*stage === 'DISPOSE' &&\s*url\.pathname === DISPOSAL_ROUTE &&\s*url\.search === ''/
    );
    expect(suite).toMatch(/page\.goto\(`\$\{options\.origin\}\$\{DISPOSAL_ROUTE\}`/);
    expect(suite).not.toContain("page.goto('about:blank'");
    expect(suite).toContain('await step(() => disposal)');
    expect(suite).toContain('cleanBoundary(disposalReport)');
    expect(suite).toContain('await step(() => context.close())');
    expect(suite).toContain('message.page() !== ownedPage');
    expect(suite).toContain('disposeDiagnosticOwner !== disposeDiagnosticGeneration');
    expect(suite).not.toContain('message.args()');
    const component = readFileSync(
      join(ROOT, 'src/components/scenario-detail/PresentationAuditRecovery.svelte'),
      'utf8'
    );
    expect(component).toMatch(/void start\(\);\s*window.addEventListener\('pagehide', dispose\);/);
  });

  it('accepts a finite immutable report without treating transport receipt as a clean proof', () => {
    const { parseDisposalBoundary, cleanBoundary } = harness();
    const value = parseDisposalBoundary(prefix + JSON.stringify(valid), 1);
    expect(value).toEqual(valid);
    expect(Object.isFrozen(value)).toBe(true);
    expect(() => cleanBoundary(value!)).not.toThrow();
    expect(Object.values(value!)).toSatisfy((values: unknown[]) =>
      values.every((item) => typeof item === 'boolean' || item === 0 || item === 1)
    );
  });

  it.each([
    ['extra field', prefix + JSON.stringify({ ...valid, raw: 'SYNTHETIC-REPORT-CANARY' }), 1],
    ['missing field', prefix + JSON.stringify({ ...valid, installed: undefined }), 1],
    ['wrong type', prefix + JSON.stringify({ ...valid, storageUnchanged: 'true' }), 1],
    ['unbounded count', prefix + JSON.stringify({ ...valid, setItem: 2 }), 1],
    ['negative count', prefix + JSON.stringify({ ...valid, clear: -1 }), 1],
    ['wrong generation', prefix + JSON.stringify(valid), 2],
    ['out-of-range generation', prefix + JSON.stringify({ ...valid, generation: 11 }), 11],
    ['wrong document', prefix + JSON.stringify({ ...valid, ownedDocument: false }), 1],
    ['synthetic pagehide', prefix + JSON.stringify({ ...valid, trustedPagehide: false }), 1],
    ['oversized text', prefix + ' '.repeat(1025), 1],
    ['malformed JSON', prefix + '{', 1],
    ['wrong prefix', 'OTHER ' + JSON.stringify(valid), 1],
  ] as const)(
    'rejects %s without accepting arbitrary report fields',
    (_label, text, generation) => {
      expect(harness().parseDisposalBoundary(text, generation)).toBeNull();
    }
  );

  it.each([
    ['installed', false],
    ['beforeScripts', false],
    ['hooksIntact', false],
    ['storageUnchanged', false],
    ['setItem', 1],
    ['removeItem', 1],
    ['clear', 1],
    ['violations', 1],
  ] as const)('retains the original cleanBoundary refusal for %s', (key, dirty) => {
    const { parseDisposalBoundary, cleanBoundary } = harness();
    const value = parseDisposalBoundary(prefix + JSON.stringify({ ...valid, [key]: dirty }), 1);
    expect(value).not.toBeNull();
    expect(() => cleanBoundary(value!)).toThrow('Synthetic boundary refusal');
  });

  it.each(['clean', 'write', 'write-then-restore'] as const)(
    'observes a previously registered synchronous disposal listener: %s (not a native-unload proof)',
    async (mode) => {
      const { JSDOM }: FixtureJsdomModule = await import('jsdom');
      const dom = new JSDOM('', { url: 'https://synthetic.invalid/scenarios/recovery' });
      const realm = dom.window as unknown as Window & typeof globalThis;
      try {
        expect(realm.top).toBe(realm);
        const debug = vi.spyOn(realm.console, 'debug').mockImplementation(() => {});
        vi.spyOn(realm.document, 'readyState', 'get').mockReturnValue('loading');
        const { installBoundary, parseDisposalBoundary } = harness(realm);
        installBoundary({
          origin: realm.location.origin,
          path: realm.location.pathname,
          entries: [['synthetic-source', 'SYNTHETIC-STORAGE-CANARY']],
          probe: '__testDisposalBoundary',
          generation: 1,
          reportPrefix: prefix,
        });
        const probe = (
          realm as unknown as Record<
            string,
            {
              armDisposal(): boolean;
            }
          >
        ).__testDisposalBoundary;
        let disposed = false;
        realm.addEventListener(
          'pagehide',
          (event) => {
            expect(event.target).toBe(realm.document);
            expect(event.currentTarget).toBe(realm);
            if (mode !== 'clean')
              realm.localStorage.setItem('synthetic-extra', 'SYNTHETIC-DISPOSAL-CANARY');
            if (mode === 'write-then-restore') realm.localStorage.removeItem('synthetic-extra');
            disposed = true;
          },
          { once: true }
        );
        debug.mockImplementation(() => {
          expect(disposed).toBe(true);
        });
        expect(probe.armDisposal()).toBe(true);
        expect(probe.armDisposal()).toBe(false);
        expect(debug).not.toHaveBeenCalled();
        realm.document.dispatchEvent(new realm.Event('pagehide', { bubbles: true }));
        expect(debug).toHaveBeenCalledTimes(1);
        const text = debug.mock.calls[0][0] as string;
        expect(text.length).toBeLessThanOrEqual(1024);
        expect(text).not.toMatch(
          /CANARY|synthetic-source|synthetic-extra|anchorHref|anchorFilename/
        );
        const value = JSON.parse(text.slice(prefix.length));
        expect(value).toEqual({
          ...valid,
          trustedPagehide: false,
          storageUnchanged: mode !== 'write',
          setItem: mode === 'clean' ? 0 : 1,
          removeItem: mode === 'write-then-restore' ? 1 : 0,
        });
        // JSDOM synthetic dispatch proves ordering only. It cannot satisfy native pagehide acceptance.
        expect(parseDisposalBoundary(text, 1)).toBeNull();
        realm.document.dispatchEvent(new realm.Event('pagehide', { bubbles: true }));
        expect(debug).toHaveBeenCalledTimes(1);
        expect(debug.mock.calls[0][0]).toBe(text);
      } finally {
        // Discard this isolated realm, including its hooks, storage and remaining listeners.
        dom.window.close();
      }
    }
  );

  it('rejects a window-targeted synthetic pagehide as non-Document ownership', async () => {
    const { JSDOM }: FixtureJsdomModule = await import('jsdom');
    const dom = new JSDOM('', { url: 'https://synthetic.invalid/scenarios/recovery' });
    const realm = dom.window as unknown as Window & typeof globalThis;
    try {
      expect(realm.top).toBe(realm);
      const debug = vi.spyOn(realm.console, 'debug').mockImplementation(() => {});
      vi.spyOn(realm.document, 'readyState', 'get').mockReturnValue('loading');
      const { installBoundary, parseDisposalBoundary } = harness(realm);
      installBoundary({
        origin: realm.location.origin,
        path: realm.location.pathname,
        entries: [],
        probe: '__testDisposalBoundary',
        generation: 1,
        reportPrefix: prefix,
      });
      const probe = (
        realm as unknown as Record<
          string,
          {
            armDisposal(): boolean;
          }
        >
      ).__testDisposalBoundary;
      let observed = false;
      realm.addEventListener(
        'pagehide',
        (event) => {
          observed = true;
          expect(event.target).toBe(realm);
          expect(event.currentTarget).toBe(realm);
        },
        { once: true }
      );
      expect(probe.armDisposal()).toBe(true);
      realm.dispatchEvent(new realm.Event('pagehide'));
      expect(observed).toBe(true);
      expect(debug).toHaveBeenCalledTimes(1);
      const text = debug.mock.calls[0][0] as string;
      const value = JSON.parse(text.slice(prefix.length));
      expect(value).toMatchObject({ ownedDocument: false, trustedPagehide: false });
      expect(parseDisposalBoundary(text, 1)).toBeNull();
    } finally {
      dom.window.close();
    }
  });

  it('refuses an iframe without installing hooks, seeding storage or reporting pagehide', () => {
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    try {
      const realm = frame.contentWindow! as Window & typeof globalThis;
      expect(realm.top).not.toBe(realm);
      const debug = vi.spyOn(realm.console, 'debug').mockImplementation(() => {});
      const hooks = {
        setItem: realm.Storage.prototype.setItem,
        removeItem: realm.Storage.prototype.removeItem,
        clear: realm.Storage.prototype.clear,
      };
      const storage = [realm.localStorage.length, realm.sessionStorage.length];
      harness(realm).installBoundary({
        origin: realm.location.origin,
        path: realm.location.pathname,
        entries: [['synthetic-source', 'SYNTHETIC-STORAGE-CANARY']],
        probe: '__testDisposalBoundary',
        generation: 1,
        reportPrefix: prefix,
      });
      expect(Object.prototype.hasOwnProperty.call(realm, '__testDisposalBoundary')).toBe(false);
      expect(realm.Storage.prototype.setItem).toBe(hooks.setItem);
      expect(realm.Storage.prototype.removeItem).toBe(hooks.removeItem);
      expect(realm.Storage.prototype.clear).toBe(hooks.clear);
      expect([realm.localStorage.length, realm.sessionStorage.length]).toEqual(storage);
      realm.dispatchEvent(new realm.Event('pagehide'));
      expect(debug).not.toHaveBeenCalled();
    } finally {
      frame.remove();
    }
  });
});

describe('dedicated recovery entry boundary', () => {
  it('uses a standalone shell and an isolated validation gate before dynamic runtime import', () => {
    const route = readFileSync(join(ROOT, 'src/pages/scenarios/recovery.astro'), 'utf8');
    const component = readFileSync(
      join(ROOT, 'src/components/scenario-detail/PresentationAuditRecovery.svelte'),
      'utf8'
    );
    expect(route).toContain('<main>');
    expect(route).toContain('<h1>Recover / audit</h1>');
    expect(route).toContain('client:only="svelte"');
    expect(route).not.toMatch(/SiteLayout|ThemeToggle|initDeployConfig|localStorage|<script/);
    expect(component).toMatch(
      /const selection = originalSelection \?\? parsePresentationAuditRoute\(window.location.search\);\s*if \(!selection.ok\)\s*\{[^}]*return;\s*\}\s*originalSelection = selection;\s*canReadAgain = true;\s*const \{ createPresentationAuditSession \} =\s*await import\(/
    );
    const queue = [join(ROOT, 'src/pages/scenarios/recovery.astro')];
    const visited = new Set<string>();
    while (queue.length) {
      const file = queue.pop()!;
      if (visited.has(file)) continue;
      visited.add(file);
      expect(file).not.toMatch(
        /\/stores\/|\/layouts\/|ScenarioPlayer\.svelte$|OwnedScenarioDetail\.svelte$|\/deployConfig\.ts$/
      );
      for (const specifier of sourceImports(file)) {
        const dependency = resolveSource(file, specifier);
        if (dependency) queue.push(dependency);
      }
    }
    expect(visited.has(join(ROOT, 'src/lib/presentation/presentationAuditSelection.ts'))).toBe(
      true
    );
    expect(visited.has(join(ROOT, 'src/lib/presentation/presentationAuditDownload.ts'))).toBe(true);
  });

  it.each(['matching', 'legacy', 'missing', 'corrupt'] as const)(
    'reads existing six-event evidence and downloads locally without writes for %s Scenario storage',
    async (kind) => {
      const seeded = await seed(kind);
      const eventRaw = localStorage.getItem(seeded.eventKey)!;
      const playRaw = localStorage.getItem(seeded.playKey)!;
      const legacyRaw = localStorage.getItem('cynario_scenarios');
      const target = await enter();
      await vi.waitFor(() =>
        expect(target.querySelectorAll('#audit-occurrence option')).toHaveLength(3)
      );
      const select = target.querySelector<HTMLSelectElement>('#audit-occurrence')!;
      select.value = select.options[1].value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await svelte.tick();
      expect(target.querySelector('[data-audit-history]')?.textContent).toContain('ending');
      expect(target.querySelector('[data-audit-latest]')?.textContent).toContain('Sequence 6');
      expect(target.querySelector('[data-audit-checkpoint]')?.textContent).toContain(
        'does not prove whole-run resumability'
      );
      expectCheckpointCopy(target, kind === 'matching');
      expect(target.textContent).not.toContain('SYNTHETIC-NOTES-ONLY-IN-BUNDLE');
      await beginDownload(target);
      expect(downloadClick).not.toHaveBeenCalled();
      expect(createUrl).not.toHaveBeenCalled();
      await confirm(target);
      await vi.waitFor(() => expect(target.textContent).toContain('Download initiated.'));
      expect(downloadClick).toHaveBeenCalledTimes(1);
      expect(blobs).toHaveLength(1);
      expect(blobs[0].size).toBeLessThanOrEqual(16 * 1024 * 1024);
      const text = await blobText(blobs[0]);
      const bundle = JSON.parse(text);
      const capturedStrings = strings(bundle);
      expect(capturedStrings).toContain(eventRaw);
      expect(capturedStrings).toContain(playRaw);
      expect(text).not.toContain('UNRELATED-PLAYER-CANARY');
      expect(text).not.toContain('UNRELATED-LEGACY-CANARY');
      if (legacyRaw) expect(capturedStrings).not.toContain(legacyRaw);
      if (kind === 'matching') expect(text).toContain('SYNTHETIC-NOTES-ONLY-IN-BUNDLE');
      if (kind === 'legacy') {
        expect(text).not.toContain('SYNTHETIC-NOTES-ONLY-IN-BUNDLE');
        expect(bundle.interpretation.scenario.status).toBe('missing');
        expect(bundle.coverage).toContainEqual({
          artifact: 'scenario',
          inclusion: 'omitted',
          issue: 'missing',
          observedUtf8Bytes: null,
        });
        const scenarioArtifact = bundle.artifacts.find(
          (artifact: { artifact: string }) => artifact.artifact === 'scenario'
        );
        expect(scenarioArtifact).toMatchObject({
          artifact: 'scenario',
          sourceDigest: null,
          coverage: { artifact: 'scenario', inclusion: 'omitted', issue: 'missing' },
        });
        expect(scenarioArtifact).not.toHaveProperty('raw');
        expect(scenarioArtifact).not.toHaveProperty('representation');
      }
      await vi.waitFor(() =>
        expect(revokeUrl).toHaveBeenCalledWith('blob:synthetic-audit-download')
      );
    }
  );

  it('blocks export and withholds authored diagnostics when provenance, not Scenario JSON, is corrupt', async () => {
    await seed('matching');
    localStorage.setItem(`cynario_scenario_provenance_${ID}`, '{unreadable');
    const target = await enter();
    await vi.waitFor(() =>
      expect(target.querySelector('[data-audit-export-block]')?.textContent?.trim()).toBe(
        'Protected-source permissions could not be verified. Download is blocked.'
      )
    );
    expect(target.querySelector('[data-audit-history]')?.textContent).toContain(
      'Source protection could not be verified. Authored details are unavailable.'
    );
    expect(target.querySelector<HTMLButtonElement>('[data-audit-prepare]')?.disabled).toBe(true);
    expect(target.querySelector('[data-audit-download], #audit-occurrence')).toBeNull();
    const surfaces = [
      document.body.textContent ?? '',
      ...Array.from(document.querySelectorAll('*')).flatMap((el) =>
        Array.from(el.attributes, (attr) => attr.value)
      ),
    ];
    for (const withheld of [
      'Synthetic existing-run recovery',
      'Opening',
      'Earlier ending',
      'SYNTHETIC-NOTES-ONLY-IN-BUNDLE',
    ]) {
      expect(surfaces.join('\n')).not.toContain(withheld);
    }
    expect(downloadClick).not.toHaveBeenCalled();
    expect(createUrl).not.toHaveBeenCalled();
  });

  it('reads the earlier ending before reopening even when the saved checkpoint still identifies Opening', async () => {
    await seed('matching', false);
    const target = await enter();
    await vi.waitFor(() =>
      expect(target.querySelectorAll('#audit-occurrence option')).toHaveLength(2)
    );
    const select = target.querySelector<HTMLSelectElement>('#audit-occurrence')!;
    select.value = select.options[1].value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await svelte.tick();
    expect(target.querySelector('[data-audit-history]')?.textContent).toContain('Earlier ending');
    expect(target.querySelector('[data-audit-latest]')?.textContent).toContain('ending');
    expect(target.querySelector('[data-audit-latest]')?.textContent).toContain('Sequence 4');
    expect(target.querySelector('[data-audit-checkpoint]')?.textContent).toContain('opening');
    expectCheckpointCopy(target, true);
    expect(downloadClick).not.toHaveBeenCalled();
  });

  it.each(['missing', 'corrupt'] as const)(
    'does not require a healthy multi-run index: %s',
    async (kind) => {
      await seed();
      const { presentationRunIndexStorageKey } =
        await import('@/lib/presentation/presentationEventLog');
      const key = presentationRunIndexStorageKey(ID);
      if (kind === 'missing') localStorage.removeItem(key);
      else localStorage.setItem(key, '{synthetic-corrupt-index');
      const target = await enter();
      await vi.waitFor(() =>
        expect(target.querySelectorAll('#audit-occurrence option')).toHaveLength(3)
      );
      expect(target.querySelector('[data-audit-latest]')?.textContent).toContain('Sequence 6');
      expect(downloadClick).not.toHaveBeenCalled();
    }
  );

  it('uses the real protected policy after full-scope consent and can cancel that second disclosure', async () => {
    await seed();
    const { saveScenarioProvenance } = await import('@/lib/scenarioProvenance');
    expect(
      saveScenarioProvenance({
        format: 'scenario-provenance/1',
        classification: 'protected-source',
        scenarioId: ID,
        sourceUrl: 'https://synthetic.invalid/source.json',
        sourceId: 'synthetic-source',
        revision: 'synthetic-revision',
        originalScenarioId: 'synthetic-original',
        importedAt: CREATED,
        publisher: { status: 'unsigned' },
      })
    ).toBe(true);
    const target = await enter();
    await vi.waitFor(() => expect(target.querySelector('[data-audit-history]')).not.toBeNull());
    await beginDownload(target);
    await confirm(target);
    await vi.waitFor(() =>
      expect(target.querySelector('[data-audit-confirmation="protected"]')).not.toBeNull()
    );
    expect(target.querySelector<HTMLButtonElement>('[data-audit-confirm]')!.disabled).toBe(true);
    expect(downloadClick).not.toHaveBeenCalled();
    expect(createUrl).not.toHaveBeenCalled();
    await click(target, '[data-audit-cancel]');
    expect(target.textContent).toContain('Operation cancelled');
    expect(downloadClick).not.toHaveBeenCalled();
    expect(createUrl).not.toHaveBeenCalled();
  });

  it('cancels real scope consent without writing or constructing a downloadable Blob', async () => {
    await seed();
    const target = await enter();
    await vi.waitFor(() => expect(target.querySelector('[data-audit-history]')).not.toBeNull());
    await beginDownload(target);
    await click(target, '[data-audit-cancel]');
    expect(target.textContent).toContain('Operation cancelled');
    expect(downloadClick).not.toHaveBeenCalled();
    expect(createUrl).not.toHaveBeenCalled();
  });

  it('rejects pointer replacement during consent and never retargets a subsequent capture', async () => {
    const seeded = await seed();
    const target = await enter();
    await vi.waitFor(() => expect(target.querySelector('[data-audit-history]')).not.toBeNull());
    await beginDownload(target);
    const pointer = JSON.parse(localStorage.getItem(seeded.pointerKey)!);
    // A synthetic other-tab actor changes the source, not the UI under test.
    externalWrite(seeded.pointerKey, JSON.stringify({ ...pointer, runId: OTHER_RUN }));
    expectedStorage = stored();
    await confirm(target);
    await vi.waitFor(() => expect(target.textContent).toContain('will not switch to another run'));
    expect(downloadClick).not.toHaveBeenCalled();
    expect(createUrl).not.toHaveBeenCalled();
    await click(target, '[data-audit-recapture]');
    await vi.waitFor(() =>
      expect(target.querySelector<HTMLButtonElement>('[data-audit-recapture]')!.disabled).toBe(
        false
      )
    );
    expect(target.textContent).toContain('will not switch to another run');
    expect(target.querySelector('[data-audit-history]')).not.toBeNull();
    expect(target.textContent).not.toContain(OTHER_RUN);
  });

  it('rejects an expected-run mismatch on direct entry', async () => {
    await seed();
    history.replaceState(null, '', `/scenarios/recovery?id=${ID}&expectedrun=${OTHER_RUN}`);
    const target = await enter();
    await vi.waitFor(() => expect(target.textContent).toContain('will not switch to another run'));
    expect(target.querySelector('[data-audit-history]')).toBeNull();
    expect(downloadClick).not.toHaveBeenCalled();
  });

  it('reports unavailable storage without attempting repair', async () => {
    await seed();
    const target = await enter();
    await vi.waitFor(() => expect(target.querySelector('[data-audit-history]')).not.toBeNull());
    const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('Synthetic unavailable storage');
    });
    await click(target, '[data-audit-recapture]');
    await vi.waitFor(() =>
      expect(target.querySelector<HTMLButtonElement>('[data-audit-recapture]')!.disabled).toBe(
        false
      )
    );
    expect(target.querySelector('[data-audit-status]')?.textContent).toMatch(
      /unavailable|cannot be identified|cannot be verified/
    );
    expect(downloadClick).not.toHaveBeenCalled();
    read.mockRestore();
  });
});
