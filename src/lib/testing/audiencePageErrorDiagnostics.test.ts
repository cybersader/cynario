import { describe, expect, it, vi } from 'vitest';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath, URL as NodeURL } from 'node:url';
import ts from 'typescript';
import {
  captureAudienceInitBoundary,
  captureAudienceInitBoundaryRead,
  captureAudiencePageError,
  classifyAudiencePageError,
  finiteInitBoundarySample,
  freezeAudiencePageErrors,
  uiFailureText,
  type AudiencePageErrorCapture,
} from '../../../scripts/audience-csp-browser-suite';

const ORIGIN = 'https://audience.invalid';
const FIXTURE_SOURCE = '/__audience-fixture/_astro/fixture.abc123.js';
const isFixtureSourcePath = (pathname: string) => pathname === FIXTURE_SOURCE;
const suiteFilename = fileURLToPath(
  new NodeURL('../../../scripts/audience-csp-browser-suite.ts', import.meta.url)
);
if (statSync(suiteFilename).size > 256 * 1024)
  throw new Error('Audience suite source exceeds extraction bound');
const suiteSource = ts.createSourceFile(
  suiteFilename,
  readFileSync(suiteFilename, 'utf8'),
  ts.ScriptTarget.Latest,
  true
);
function inlineCallback(
  functionName: 'installGuards' | 'frameReady',
  receiver: 'context' | 'frame',
  method: 'addInitScript' | 'waitForFunction'
): ts.ArrowFunction {
  const declaration = suiteSource.statements.find(
    (node): node is ts.FunctionDeclaration =>
      ts.isFunctionDeclaration(node) && node.name?.text === functionName
  );
  if (!declaration?.body) throw new Error(`Expected ${functionName} declaration`);
  const callbacks: ts.ArrowFunction[] = [];
  function select(node: ts.Node): void {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === receiver &&
      node.expression.name.text === method &&
      ts.isArrowFunction(node.arguments[0])
    )
      callbacks.push(node.arguments[0]);
    ts.forEachChild(node, select);
  }
  select(declaration.body);
  if (callbacks.length !== 1) throw new Error(`Expected one ${functionName} ${method} callback`);
  return callbacks[0];
}
function transpiledCallback(name: string, callback: ts.ArrowFunction): string {
  return ts.transpileModule(`const ${name} = ${callback.getText(suiteSource)};`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
}
const actualInitCode = transpiledCallback(
  'actualInit',
  inlineCallback('installGuards', 'context', 'addInitScript')
);
const actualReadyCode = transpiledCallback(
  'actualReady',
  inlineCallback('frameReady', 'frame', 'waitForFunction')
);

function modeledError(fields: Partial<Record<'name' | 'message' | 'stack', string>>): object {
  return Object.defineProperties(
    {},
    Object.fromEntries(
      Object.entries(fields).map(([key, value]) => [
        key,
        { configurable: true, enumerable: false, writable: true, value },
      ])
    )
  );
}

function classify(fields: Partial<Record<'name' | 'message' | 'stack', string>>) {
  return classifyAudiencePageError(
    modeledError(fields),
    'CASE_DIAGNOSTICS',
    ORIGIN,
    isFixtureSourcePath
  );
}

function capture(): AudiencePageErrorCapture {
  return { count: 0, overflow: false, events: [] };
}

type InitOperation =
  | 'WEBSOCKET'
  | 'RTC_PEER_CONNECTION'
  | 'WEBKIT_RTC_PEER_CONNECTION'
  | 'WEB_TRANSPORT'
  | 'STORAGE_PROTOTYPE'
  | 'CLIPBOARD'
  | 'SHARE';
type MarkerMode = 'install' | 'refuse' | 'throw' | 'throw-write' | 'throw-write-on-error';
function initFixture(throwAt: InitOperation | null = null, markerMode: MarkerMode = 'install') {
  const sentinel = { fixed: true };
  const diagnosticSentinel = { diagnostic: true };
  const diagnosticWrites = vi.fn((_value: unknown) => {
    throw diagnosticSentinel;
  });
  const trace: string[] = [];
  const childWindow: Record<string, unknown> = {
    WebSocket() {},
    RTCPeerConnection() {},
    webkitRTCPeerConnection() {},
    WebTransport() {},
    Reveal: { isReady: () => true },
  };
  const document = {
    documentElement: {
      dataset: {} as Record<string, string>,
      getAttribute: () => null,
      setAttribute() {},
    },
    querySelectorAll: () => [{}],
  };
  const storageTarget = { setItem(_key: string, _value: string) {} };
  const storagePrototype = new Proxy(storageTarget, {
    get(target, key, receiver) {
      if (key === 'setItem') {
        trace.push('storage:get');
        if (throwAt === 'STORAGE_PROTOTYPE') throw sentinel;
      }
      return Reflect.get(target, key, receiver);
    },
    set(target, key, value) {
      if (key === 'setItem') trace.push('storage:set');
      return Reflect.set(target, key, value, target);
    },
  });
  function ModeledStorage() {}
  ModeledStorage.prototype = storagePrototype;
  const operationByKey: Record<string, InitOperation> = {
    WebSocket: 'WEBSOCKET',
    RTCPeerConnection: 'RTC_PEER_CONNECTION',
    webkitRTCPeerConnection: 'WEBKIT_RTC_PEER_CONNECTION',
    WebTransport: 'WEB_TRANSPORT',
    clipboard: 'CLIPBOARD',
    share: 'SHARE',
  };
  const throwOnMarkerWrite = (key: 'currentOperation' | 'failed') => {
    const marker = Object.getOwnPropertyDescriptor(childWindow, '__cynarioInit');
    if (
      !marker ||
      !('value' in marker) ||
      typeof marker.value !== 'object' ||
      marker.value === null
    )
      throw new Error('modeled-marker-missing');
    const field = Object.getOwnPropertyDescriptor(marker.value, key);
    if (!field || !('value' in field)) throw new Error('modeled-marker-field-missing');
    Object.defineProperty(marker.value, key, {
      configurable: true,
      enumerable: true,
      get: () => field.value,
      set: diagnosticWrites,
    });
  };
  const modeledObject = {
    defineProperty(target: object, key: PropertyKey, descriptor: PropertyDescriptor) {
      const fixedKey = typeof key === 'string' ? key : 'symbol';
      trace.push(fixedKey);
      if (operationByKey[fixedKey] === throwAt) {
        if (markerMode === 'throw-write-on-error') throwOnMarkerWrite('failed');
        throw sentinel;
      }
      return Object.defineProperty(target, key, descriptor);
    },
  };
  const modeledReflect = {
    defineProperty(target: object, key: PropertyKey, descriptor: PropertyDescriptor) {
      trace.push('marker');
      if (markerMode === 'throw') throw sentinel;
      if (markerMode === 'refuse') return false;
      const installed = Reflect.defineProperty(target, key, descriptor);
      if (markerMode === 'throw-write') throwOnMarkerWrite('currentOperation');
      return installed;
    },
  };
  const runInit = new Function(
    'window',
    'globalThis',
    'document',
    'Storage',
    'navigator',
    'DOMException',
    'URL',
    'location',
    'console',
    'Object',
    'Reflect',
    actualInitCode + '\nreturn actualInit();'
  );
  const runReady = new Function(
    'window',
    'document',
    'Object',
    'sampleInitBoundary',
    actualReadyCode + '\nreturn actualReady(sampleInitBoundary);'
  );
  const navigator = { userActivation: { isActive: false } };
  return {
    sentinel,
    diagnosticSentinel,
    diagnosticWrites,
    trace,
    childWindow,
    run: () =>
      runInit(
        childWindow,
        childWindow,
        document,
        ModeledStorage,
        navigator,
        DOMException,
        URL,
        { origin: ORIGIN },
        { error() {} },
        modeledObject,
        modeledReflect
      ),
    sample: (object: unknown = Object) => runReady(childWindow, document, object, true) as unknown,
    marker: () => {
      const descriptor = Object.getOwnPropertyDescriptor(childWindow, '__cynarioInit');
      return descriptor && 'value' in descriptor ? descriptor.value : undefined;
    },
  };
}

describe('actual Audience init boundary with modeled setup APIs (not browser proof)', () => {
  it('records the original setup order and a complete callback boundary', () => {
    const fixture = initFixture();
    fixture.run();
    expect(fixture.trace).toEqual([
      'marker',
      'WebSocket',
      'RTCPeerConnection',
      'webkitRTCPeerConnection',
      'WebTransport',
      'storage:get',
      'storage:set',
      'clipboard',
      'share',
    ]);
    expect(fixture.marker()).toEqual({
      started: true,
      currentOperation: 'SHARE',
      result: 'COMPLETE',
      complete: true,
      failed: false,
    });
    expect(fixture.sample()).toBe('COMPLETE');
  });

  it.each([
    ['WEBSOCKET', 'WebSocket'],
    ['RTC_PEER_CONNECTION', 'RTCPeerConnection'],
    ['WEBKIT_RTC_PEER_CONNECTION', 'webkitRTCPeerConnection'],
    ['WEB_TRANSPORT', 'WebTransport'],
    ['STORAGE_PROTOTYPE', 'storage:get'],
    ['CLIPBOARD', 'clipboard'],
    ['SHARE', 'share'],
  ] as const)(
    'rethrows the same %s setup failure and stops at that operation',
    (operation, last) => {
      const fixture = initFixture(operation);
      let thrown: unknown;
      try {
        fixture.run();
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBe(fixture.sentinel);
      expect(fixture.trace.at(-1)).toBe(last);
      expect(fixture.marker()).toMatchObject({
        started: true,
        currentOperation: operation,
        result: `FAILED(${operation})`,
        complete: false,
        failed: true,
      });
      expect(fixture.sample()).toBe(`FAILED(${operation})`);
    }
  );

  it('reports marker installation refusal as missing rather than complete', () => {
    const fixture = initFixture(null, 'refuse');
    fixture.run();
    expect(fixture.marker()).toBeUndefined();
    expect(fixture.sample()).toBe('MISSING');
  });

  it('continues every original setup operation when marker installation throws', () => {
    const fixture = initFixture(null, 'throw');
    fixture.run();
    expect(fixture.trace).toEqual([
      'marker',
      'WebSocket',
      'RTCPeerConnection',
      'webkitRTCPeerConnection',
      'WebTransport',
      'storage:get',
      'storage:set',
      'clipboard',
      'share',
    ]);
    expect(fixture.marker()).toBeUndefined();
    expect(fixture.sample()).toBe('MISSING');
  });

  it('continues original guard setup when the first diagnostic write fails', () => {
    const fixture = initFixture(null, 'throw-write');
    fixture.run();
    expect(fixture.diagnosticWrites).toHaveBeenCalledTimes(1);
    expect(fixture.trace).toEqual([
      'marker',
      'WebSocket',
      'RTCPeerConnection',
      'webkitRTCPeerConnection',
      'WebTransport',
      'storage:get',
      'storage:set',
      'clipboard',
      'share',
    ]);
    expect(fixture.marker()).toEqual({
      started: true,
      currentOperation: 'STARTED',
      result: 'STARTED',
      complete: false,
      failed: false,
    });
    expect(fixture.sample()).toBe('UNAVAILABLE');
  });

  it('preserves the original failure identity when its diagnostic write also fails', () => {
    const fixture = initFixture('CLIPBOARD', 'throw-write-on-error');
    let thrown: unknown;
    try {
      fixture.run();
    } catch (error) {
      thrown = error;
    }
    expect(fixture.diagnosticWrites).toHaveBeenCalledTimes(1);
    expect(thrown).toBe(fixture.sentinel);
    expect(thrown).not.toBe(fixture.diagnosticSentinel);
    expect(fixture.trace.at(-1)).toBe('clipboard');
    expect(fixture.marker()).toMatchObject({
      currentOperation: 'CLIPBOARD',
      result: 'STARTED',
      complete: false,
      failed: false,
    });
    expect(fixture.sample()).toBe('UNAVAILABLE');
  });

  it('reports an accessor marker as unavailable without invoking it', () => {
    const fixture = initFixture(null, 'refuse');
    fixture.run();
    const getter = vi.fn(() => ({ result: 'COMPLETE' }));
    Object.defineProperty(fixture.childWindow, '__cynarioInit', { get: getter });
    expect(fixture.sample()).toBe('UNAVAILABLE');
    expect(getter).not.toHaveBeenCalled();
  });

  it('maps diagnostic descriptor reflection failures to unavailable after readiness', () => {
    const fixture = initFixture();
    fixture.run();
    const descriptorRead = vi.fn(() => {
      throw fixture.sentinel;
    });
    expect(fixture.sample({ getOwnPropertyDescriptor: descriptorRead })).toBe('UNAVAILABLE');
    expect(descriptorRead).toHaveBeenCalledTimes(1);
  });

  it('preserves false and thrown original readiness results before diagnostic reads', () => {
    const fixture = initFixture();
    fixture.run();
    const descriptorRead = vi.fn(() => undefined);
    fixture.childWindow.Reveal = { isReady: () => false };
    expect(fixture.sample({ getOwnPropertyDescriptor: descriptorRead })).toBe(false);
    expect(descriptorRead).not.toHaveBeenCalled();
    fixture.childWindow.Reveal = {
      isReady: () => {
        throw fixture.sentinel;
      },
    };
    let thrown: unknown;
    try {
      fixture.sample({ getOwnPropertyDescriptor: descriptorRead });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBe(fixture.sentinel);
    expect(descriptorRead).not.toHaveBeenCalled();
  });

  it('keeps distinct initial and replacement samples and preserves the first failure', () => {
    const samples = {
      initial: 'NOT_SAMPLED',
      replacement: 'NOT_SAMPLED',
    } as NonNullable<Parameters<typeof captureAudienceInitBoundary>[0]>;
    captureAudienceInitBoundary(samples, 'initial', 'FAILED(CLIPBOARD)');
    captureAudienceInitBoundary(samples, 'replacement', 'COMPLETE');
    captureAudienceInitBoundary(samples, 'initial', 'COMPLETE');
    expect(samples).toEqual({ initial: 'FAILED(CLIPBOARD)', replacement: 'COMPLETE' });
  });

  it('records unavailable when diagnostic jsonValue extraction rejects', async () => {
    const samples = {
      initial: 'NOT_SAMPLED',
      replacement: 'NOT_SAMPLED',
    } as NonNullable<Parameters<typeof captureAudienceInitBoundary>[0]>;
    const read = vi.fn(() => Promise.reject(new Error('modeled-json-value-rejection')));
    await captureAudienceInitBoundaryRead(samples, 'initial', read);
    expect(read).toHaveBeenCalledTimes(1);
    expect(samples).toEqual({ initial: 'UNAVAILABLE', replacement: 'NOT_SAMPLED' });
  });

  it('does not inspect a sample when the unregistered case15 capture is absent', () => {
    const inspected = vi.fn();
    const value = new Proxy({}, { get: inspected });
    captureAudienceInitBoundary(undefined, 'initial', value);
    expect(inspected).not.toHaveBeenCalled();
  });

  it('bounds the actual failure suffix and never discloses an invalid sample', () => {
    const canary = 'FAILED(PRIVATE-INIT-CANARY)';
    const diagnostic = {
      workflow: 'fixture-slides',
      viewport: 'desktop',
      phase: 'CASE_DIAGNOSTICS',
      primary: Object.freeze({ phase: 'CASE_DIAGNOSTICS', code: 'clean-redacted-diagnostics' }),
      contextCleanup: 'ok',
      fixtureCleanup: 'ok',
      scrollProbe: 'not-read',
      guardCauseMask: 8,
      consoleProbe: 0,
      pageErrors: { count: 0, overflow: false, events: [] },
      initInitial: 'COMPLETE',
      initReplacement: canary,
      scrollError: 'not-read',
      scrollPoll: 'not-read',
    } as Parameters<typeof uiFailureText>[0];
    const output = uiFailureText(diagnostic);
    const beforeFrameReady = uiFailureText({
      ...diagnostic,
      initInitial: 'NOT_SAMPLED',
      initReplacement: 'NOT_SAMPLED',
    });
    expect(output).toContain('initInitial=COMPLETE initReplacement=UNAVAILABLE');
    expect(beforeFrameReady).toContain('initInitial=NOT_SAMPLED initReplacement=NOT_SAMPLED');
    expect(output).not.toContain(canary);
    expect(finiteInitBoundarySample(canary)).toBe('UNAVAILABLE');
    expect(output.length).toBeLessThan(1024);
  });
});

describe('audience pageerror diagnostics', () => {
  it.each([
    ['fixture-view-invalid', 'FIXTURE_VIEW_INVALID'],
    ['invalid-view', 'INVALID_VIEW'],
    ['Synthetic transport is disabled', 'TRANSPORT_DISABLED'],
    ['ResizeObserver loop completed with undelivered notifications.', 'OTHER'],
  ] as const)('classifies only the exact inspected message %s', (message, expected) => {
    expect(classify({ name: 'Error', message, stack: 'not a frame' })).toMatchObject({
      name: 'ERROR',
      message: expected,
      stackSource: 'OTHER',
    });
    expect(classify({ name: 'SecurityError', message, stack: 'not a frame' }).message).toBe(
      expected
    );
  });

  it.each([
    [
      "Failed to read the 'localStorage' property from 'Window': Access is denied for this document.",
      'SECURITY_LOCAL_STORAGE',
    ],
    [
      "Failed to read the 'sessionStorage' property from 'Window': Access is denied for this document.",
      'SECURITY_SESSION_STORAGE',
    ],
    [
      'Blocked a frame with origin "https://PRIVATE-SECURITY-CANARY.invalid" from accessing a cross-origin frame.',
      'SECURITY_CROSS_ORIGIN',
    ],
    [
      "Failed to read the 'cssRules' property from 'CSSStyleSheet': Cannot access rules",
      'SECURITY_CSS_RULES',
    ],
    [
      "Failed to execute 'pushState' on 'History': A history state object with URL 'https://PRIVATE-SECURITY-CANARY.invalid/' cannot be created.",
      'SECURITY_HISTORY',
    ],
    [
      "Failed to execute 'replaceState' on 'History': A history state object with URL 'https://PRIVATE-SECURITY-CANARY.invalid/' cannot be created.",
      'SECURITY_HISTORY',
    ],
    [
      "Failed to construct 'WebSocket': An insecure WebSocket connection may not be initiated from a page loaded over HTTPS.",
      'SECURITY_WEBSOCKET',
    ],
    ["The document is sandboxed and lacks the 'allow-same-origin' flag.", 'SECURITY_SANDBOX'],
  ] as const)('classifies bounded SecurityError operation text as %s', (message, expected) => {
    const diagnostic = classify({ name: 'SecurityError', message, stack: 'not a frame' });
    expect(diagnostic.message).toBe(expected);
    expect(JSON.stringify(diagnostic)).not.toContain('PRIVATE-SECURITY-CANARY');
  });

  it.each([
    "Authored text: Failed to read the 'localStorage' property from 'Window': Access denied",
    'Authored text says Blocked a frame with origin "https://other.invalid" from accessing a cross-origin frame.',
    "Failed to read the 'PRIVATE-SECURITY-CANARY' property from 'Window': localStorage denied",
    "Failed to read the 'cssRulesExtra' property from 'CSSStyleSheet': Cannot access rules",
  ])('does not classify unanchored SecurityError prose', (message) => {
    expect(classify({ name: 'SecurityError', message, stack: 'not a frame' }).message).toBe(
      'OTHER'
    );
  });

  it.each(['Error', 'TypeError', 'DOMException'])(
    'does not apply SecurityError mappings to %s',
    (name) => {
      expect(
        classify({
          name,
          message:
            "Failed to read the 'localStorage' property from 'Window': Access is denied for this document.",
          stack: 'not a frame',
        }).message
      ).toBe('OTHER');
    }
  );

  it.each([
    ['TypeError', 'TYPE_ERROR'],
    ['NotAllowedError', 'NOT_ALLOWED_ERROR'],
    ['CustomPrivateError', 'OTHER'],
  ] as const)('classifies finite error name %s', (name, expected) => {
    expect(classify({ name, message: 'other', stack: 'not a frame' }).name).toBe(expected);
  });

  it('reports missing own fields explicitly', () => {
    expect(classify({})).toEqual({
      phase: 'CASE_DIAGNOSTICS',
      name: 'MISSING',
      message: 'MISSING',
      stackSource: 'MISSING',
      callsiteBits: 0,
      line: null,
      column: null,
    });
  });

  it('never invokes accessors and marks them unavailable', () => {
    const getters = { calls: 0 };
    const error = {};
    for (const key of ['name', 'message', 'stack'] as const) {
      Object.defineProperty(error, key, {
        get() {
          getters.calls += 1;
          throw new Error('getter-canary');
        },
      });
    }
    expect(
      classifyAudiencePageError(error, 'FIXTURE_READY', ORIGIN, isFixtureSourcePath)
    ).toMatchObject({ name: 'UNAVAILABLE', message: 'UNAVAILABLE', stackSource: 'UNAVAILABLE' });
    expect(getters.calls).toBe(0);
  });

  it('catches proxy reflection failures without reading values', () => {
    const error = new Proxy(
      {},
      {
        getOwnPropertyDescriptor() {
          throw new Error('proxy-canary');
        },
      }
    );
    expect(classifyAudiencePageError(error, 'UNMAPPED_PAGE', ORIGIN, isFixtureSourcePath)).toEqual({
      phase: 'UNMAPPED_PAGE',
      name: 'UNAVAILABLE',
      message: 'UNAVAILABLE',
      stackSource: 'UNAVAILABLE',
      callsiteBits: 0,
      line: null,
      column: null,
    });
  });

  it('marks oversized own strings unavailable instead of prefix matching', () => {
    expect(
      classify({
        name: 'N'.repeat(65),
        message: 'fixture-view-invalid' + 'M'.repeat(256),
        stack: 'S'.repeat(8193),
      })
    ).toMatchObject({ name: 'UNAVAILABLE', message: 'UNAVAILABLE', stackSource: 'UNAVAILABLE' });
  });

  it('retains the first recognized srcdoc position and exact call-chain bits', () => {
    const diagnostic = classify({
      name: 'Error',
      message: 'invalid-view',
      stack: [
        'Error: invalid-view',
        '    at layout (about:srcdoc:12:34)',
        '    at helper (about:srcdoc:20:21)',
        'updateCue@about:srcdoc:56:78',
        `    at render (${ORIGIN}${FIXTURE_SOURCE}:90:12)`,
      ].join('\n'),
    });
    expect(diagnostic).toMatchObject({
      stackSource: 'SLIDE_SRCDOC',
      callsiteBits: 3,
      line: 12,
      column: 34,
    });
  });

  it('recognizes only an exact served fixture source URL and bounded position', () => {
    expect(
      classify({
        name: 'Error',
        message: 'fixture-view-invalid',
        stack: `    at render (${ORIGIN}${FIXTURE_SOURCE}:510:17)`,
      })
    ).toMatchObject({ stackSource: 'FIXTURE_SOURCE', line: 510, column: 17 });

    for (const stack of [
      `    at render (${ORIGIN}/__audience-fixture/_astro/spoof.js:1:2)`,
      `    at render (${ORIGIN}${FIXTURE_SOURCE}?next=${encodeURIComponent(FIXTURE_SOURCE)}:1:2)`,
      `not-a-frame ${ORIGIN}${FIXTURE_SOURCE}:1:2`,
    ]) {
      expect(classify({ name: 'Error', message: 'other', stack })).toMatchObject({
        stackSource: 'OTHER',
        line: null,
        column: null,
      });
    }
  });

  it('sets callsite bits only for exact layout and updateCue srcdoc frames', () => {
    const diagnostic = classify({
      name: 'Error',
      message: 'other',
      stack: [
        `    at layout (${ORIGIN}${FIXTURE_SOURCE}:1:2)`,
        '    at notlayout (about:srcdoc:3:4)',
        '    at updateCue (about:srcdoc:5:6)',
      ].join('\n'),
    });
    expect(diagnostic.callsiteBits).toBe(2);
  });

  it('bounds frame inspection and omits invalid recognized positions', () => {
    const otherFrames = Array.from(
      { length: 8 },
      (_, index) => `    at frame${index} (https://other.invalid/a.js:${index + 1}:1)`
    );
    expect(
      classify({
        name: 'Error',
        message: 'other',
        stack: [...otherFrames, `    at render (${ORIGIN}${FIXTURE_SOURCE}:9:1)`].join('\n'),
      }).stackSource
    ).toBe('OTHER');
    expect(
      classify({
        name: 'Error',
        message: 'other',
        stack: '    at layout (about:srcdoc:1000001:2)',
      })
    ).toMatchObject({ stackSource: 'SLIDE_SRCDOC', callsiteBits: 1, line: null, column: null });
  });

  it.each([
    ['unknown', '    at <unknown>'],
    ['qualified', '    at Object.render (https://other.invalid/a.js:1:1)'],
    ['native', '    at render (native)'],
    ['non-http', '    at render (file:///tmp/a.js:1:1)'],
  ] as const)(
    'counts eight %s frame candidates before a recognized ninth frame',
    (_kind, prefix) => {
      const stack = [
        ...Array.from({ length: 8 }, () => prefix),
        '    at layout (about:srcdoc:9:2)',
      ];
      expect(classify({ name: 'Error', message: 'other', stack: stack.join('\n') })).toMatchObject({
        stackSource: 'OTHER',
        callsiteBits: 0,
        line: null,
        column: null,
      });
    }
  );

  it('includes a recognized eighth frame after seven conservative candidates', () => {
    const stack = [
      ...Array.from({ length: 7 }, () => '    at render (native)'),
      '    at layout (about:srcdoc:8:3)',
    ];
    expect(classify({ name: 'Error', message: 'other', stack: stack.join('\n') })).toMatchObject({
      stackSource: 'SLIDE_SRCDOC',
      callsiteBits: 1,
      line: 8,
      column: 3,
    });
  });

  it('retains two event-time phases, saturates count at three, and marks overflow', () => {
    const state = capture();
    for (const phase of [
      'FIT_SLIDE',
      'DISPLAY_OPEN',
      'CASE_DIAGNOSTICS',
      'DISPLAY_RESET',
    ] as const) {
      captureAudiencePageError(
        state,
        phase,
        modeledError({ name: 'Error', message: 'other', stack: 'not a frame' }),
        ORIGIN,
        isFixtureSourcePath
      );
    }
    expect(state.count).toBe(3);
    expect(state.overflow).toBe(true);
    expect(state.events.map((event) => event.phase)).toEqual(['FIT_SLIDE', 'DISPLAY_OPEN']);
    expect(state.events.every(Object.isFrozen)).toBe(true);
  });

  it('freezes an immutable snapshot that late capture cannot change', () => {
    const state = capture();
    captureAudiencePageError(
      state,
      'FIXTURE_READY',
      modeledError({ name: 'Error', message: 'other', stack: 'not a frame' }),
      ORIGIN,
      isFixtureSourcePath
    );
    const snapshot = freezeAudiencePageErrors(state);
    const before = JSON.stringify(snapshot);
    captureAudiencePageError(
      state,
      'CASE_DIAGNOSTICS',
      modeledError({ name: 'TypeError', message: 'invalid-view', stack: 'not a frame' }),
      ORIGIN,
      isFixtureSourcePath
    );
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.events)).toBe(true);
    expect(JSON.stringify(snapshot)).toBe(before);
  });

  it('does not disclose unknown canaries and excludes unregistered case15 capture', () => {
    const canary = 'PRIVATE-PAGEERROR-CANARY';
    const diagnostic = classify({
      name: canary,
      message: canary,
      stack: `    at privateFrame (https://other.invalid/${canary}.js:1:2)`,
    });
    expect(JSON.stringify(diagnostic)).not.toContain(canary);

    const reflection = vi.fn();
    const fixtureLookup = vi.fn(() => false);
    const error = new Proxy({}, { getOwnPropertyDescriptor: reflection });
    captureAudiencePageError(undefined, 'UNMAPPED_PAGE', error, ORIGIN, fixtureLookup);
    expect(reflection).not.toHaveBeenCalled();
    expect(fixtureLookup).not.toHaveBeenCalled();
  });
});
