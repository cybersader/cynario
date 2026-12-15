import type { CDPSession } from 'playwright';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AudienceNativeExceptionDiagnostic,
  hostedAudienceNativeExceptionEnabled,
} from './audienceNativeExceptionDiagnostics';

const FIXTURE_URL = 'https://audience.invalid/__audience-fixture/';
const CONTROLLED_HASH = 'dceb439b786b7aca46a033754b7d16271ddbbcbe9aad0d5714cfe1d07db41db3';
type Listener = (payload: unknown) => void;
type Command = { method: string; params: unknown };
class FakeSession {
  listeners = new Map<string, Listener[]>();
  commands: Command[] = [];
  handlers = new Map<string, (params: unknown) => Promise<unknown>>();
  detachCalls = 0;
  detachHandler: () => Promise<void> = () => Promise.resolve();
  on(event: string, listener: Listener): this {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
    return this;
  }
  send(method: string, params?: unknown): Promise<unknown> {
    this.commands.push({ method, params });
    return this.handlers.get(method)?.(params) ?? Promise.resolve({});
  }
  detach(): Promise<void> {
    this.detachCalls += 1;
    return this.detachHandler();
  }
  emit(event: string, payload: unknown): void {
    for (const listener of this.listeners.get(event) ?? []) listener(payload);
  }
  cdp(): CDPSession {
    return this as unknown as CDPSession;
  }
}
class CloseHarness {
  calls = 0;
  handler: () => Promise<void> = () => Promise.resolve();
  private signal!: () => void;
  readonly called = new Promise<void>((resolve) => {
    this.signal = resolve;
  });
  close = (): Promise<void> => {
    this.calls += 1;
    this.signal();
    return this.handler();
  };
}
interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((accept, decline) => {
    resolve = accept;
    reject = decline;
  });
  return { promise, resolve, reject };
}
async function started(
  session = new FakeSession(),
  overrides: Partial<ConstructorParameters<typeof AudienceNativeExceptionDiagnostic>[0]> = {},
  closer = new CloseHarness()
): Promise<{
  diagnostic: AudienceNativeExceptionDiagnostic;
  session: FakeSession;
  closer: CloseHarness;
}> {
  const diagnostic = new AudienceNativeExceptionDiagnostic(
    {
      fixtureUrl: FIXTURE_URL,
      controlledHash: CONTROLLED_HASH,
      deadline: Date.now() + 10_000,
      now: () => Date.now(),
      ...overrides,
    },
    closer.close
  );
  await diagnostic.start(async () => session.cdp());
  return { diagnostic, session, closer };
}
function root(session: FakeSession, id = 'root'): void {
  session.emit('Page.frameNavigated', { frame: { id, url: FIXTURE_URL } });
}
function child(
  session: FakeSession,
  id: string,
  parentFrameId: string,
  url = 'about:srcdoc'
): void {
  session.emit('Page.frameAttached', { frameId: id, parentFrameId });
  session.emit('Page.frameNavigated', { frame: { id, parentId: parentFrameId, url } });
}
function context(session: FakeSession, id: number, frameId = 'root'): void {
  session.emit('Runtime.executionContextCreated', { context: { id, auxData: { frameId } } });
}
function script(
  session: FakeSession,
  scriptId: string,
  executionContextId: number,
  hash = CONTROLLED_HASH
): void {
  session.emit('Debugger.scriptParsed', {
    scriptId,
    executionContextId,
    startLine: 0,
    startColumn: 0,
    hash,
  });
}
function location(scriptId: string, lineNumber = 1, columnNumber = 2): object {
  return { scriptId, lineNumber, columnNumber };
}
function runtimeException(session: FakeSession, primary: object, callFrames: object[] = []): void {
  session.emit('Runtime.exceptionThrown', {
    exceptionDetails: { ...primary, stackTrace: { callFrames } },
  });
}
function pause(session: FakeSession, locations: object[] = [], reason = 'exception'): void {
  session.emit('Debugger.paused', {
    reason,
    callFrames: locations.map((item) => ({ location: item })),
  });
}
const tick = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('hosted audience native exception activation', () => {
  const env = {
    GITHUB_ACTIONS: 'true',
    GITHUB_EVENT_NAME: 'pull_request',
    GITHUB_REF: 'refs/pull/27/merge',
  };
  it('requires every exact hosted and case dimension', () => {
    expect(hostedAudienceNativeExceptionEnabled(true, env, 'fixture-slides', 'desktop')).toBe(true);
    const exclusions: Array<[boolean, Record<string, string | undefined>, string, string]> = [
      [false, env, 'fixture-slides', 'desktop'],
      [true, { ...env, GITHUB_ACTIONS: 'false' }, 'fixture-slides', 'desktop'],
      [true, { ...env, GITHUB_EVENT_NAME: 'push' }, 'fixture-slides', 'desktop'],
      [true, { ...env, GITHUB_REF: 'refs/pull/28/merge' }, 'fixture-slides', 'desktop'],
      [true, env, 'fixture-decision', 'desktop'],
      [true, env, 'fixture-slides', 'mobile'],
    ];
    for (const candidate of exclusions)
      expect(hostedAudienceNativeExceptionEnabled(...candidate)).toBe(false);
  });
});

describe('native startup and admission', () => {
  it('subscribes before the exact enable and single uncaught-pause sequence', async () => {
    const { session } = await started();
    expect([...session.listeners.keys()]).toEqual([
      'Page.frameAttached',
      'Page.frameNavigated',
      'Page.frameDetached',
      'Runtime.executionContextCreated',
      'Runtime.executionContextDestroyed',
      'Runtime.executionContextsCleared',
      'Debugger.scriptParsed',
      'Runtime.exceptionThrown',
      'Debugger.paused',
    ]);
    expect(session.commands).toEqual([
      { method: 'Page.enable', params: undefined },
      { method: 'Runtime.enable', params: undefined },
      { method: 'Debugger.enable', params: { maxScriptsCacheSize: 0 } },
      { method: 'Debugger.setPauseOnExceptions', params: { state: 'uncaught' } },
    ]);
  });
  it('reserves the final second before every enable or arm command', async () => {
    let clock = 0;
    const session = new FakeSession();
    const closer = new CloseHarness();
    session.handlers.set('Page.enable', () => {
      clock = 1_000;
      return Promise.resolve({});
    });
    const diagnostic = new AudienceNativeExceptionDiagnostic(
      {
        fixtureUrl: FIXTURE_URL,
        controlledHash: CONTROLLED_HASH,
        deadline: 2_000,
        now: () => clock,
      },
      closer.close
    );
    await diagnostic.start(async () => session.cdp());
    await tick();
    expect(session.commands.some((command) => command.method === 'Runtime.enable')).toBe(false);
    expect(diagnostic.report().startup).toBe('TIMED_OUT');
    expect(closer.calls).toBe(0);
    expect(session.detachCalls).toBe(1);
    await diagnostic.cleanup();
    expect(closer.calls).toBe(1);
    expect(diagnostic.report().cleanup).toBe('SAFE');
  });
  it('keeps rejected acquisition noninterfering and safely closes at cleanup', async () => {
    const closer = new CloseHarness();
    const diagnostic = new AudienceNativeExceptionDiagnostic(
      {
        fixtureUrl: FIXTURE_URL,
        controlledHash: CONTROLLED_HASH,
        deadline: 10_000,
        now: () => Date.now(),
      },
      closer.close
    );
    await diagnostic.start(() => Promise.reject(new Error('acquisition sentinel')));
    expect(diagnostic.report().startup).toBe('UNAVAILABLE');
    expect(closer.calls).toBe(0);
    await diagnostic.cleanup();
    expect(closer.calls).toBe(1);
    expect(diagnostic.report().cleanup).toBe('SAFE');
  });
  it('detaches Page enable rejection without preemptively closing the context', async () => {
    const session = new FakeSession();
    const closer = new CloseHarness();
    session.handlers.set('Page.enable', () => Promise.reject(new Error('page sentinel')));
    const { diagnostic } = await started(session, {}, closer);
    expect(diagnostic.report().startup).toBe('REJECTED');
    expect(session.commands).toEqual([{ method: 'Page.enable', params: undefined }]);
    expect(session.detachCalls).toBe(1);
    expect(closer.calls).toBe(0);
    await diagnostic.cleanup();
    expect(closer.calls).toBe(1);
    expect(diagnostic.report().cleanup).toBe('SAFE');
  });
  it('detaches Runtime enable rejection before Debugger exposure', async () => {
    const session = new FakeSession();
    const closer = new CloseHarness();
    session.handlers.set('Runtime.enable', () => Promise.reject(new Error('runtime sentinel')));
    const { diagnostic } = await started(session, {}, closer);
    expect(diagnostic.report().startup).toBe('REJECTED');
    expect(session.commands).toEqual([
      { method: 'Page.enable', params: undefined },
      { method: 'Runtime.enable', params: undefined },
    ]);
    expect(session.detachCalls).toBe(1);
    expect(closer.calls).toBe(0);
    await diagnostic.cleanup();
    expect(closer.calls).toBe(1);
    expect(diagnostic.report().cleanup).toBe('SAFE');
  });
  it('detaches a late acquisition without issuing protocol commands', async () => {
    const acquisition = deferred<CDPSession>();
    const late = new FakeSession();
    const closer = new CloseHarness();
    const diagnostic = new AudienceNativeExceptionDiagnostic(
      {
        fixtureUrl: FIXTURE_URL,
        controlledHash: CONTROLLED_HASH,
        deadline: 10_000,
        now: () => Date.now(),
      },
      closer.close
    );
    const start = diagnostic.start(() => acquisition.promise);
    await vi.advanceTimersByTimeAsync(500);
    await start;
    acquisition.resolve(late.cdp());
    await tick();
    expect(late.commands).toEqual([]);
    expect(late.detachCalls).toBe(1);
    expect(diagnostic.report().startup).toBe('TIMED_OUT');
    expect(closer.calls).toBe(0);
    await diagnostic.cleanup();
    expect(closer.calls).toBe(1);
    expect(diagnostic.report().cleanup).toBe('SAFE');
  });
  it('owns cleanup before a hung startup command and cannot arm after late completion', async () => {
    const enable = deferred<unknown>();
    const session = new FakeSession();
    const closer = new CloseHarness();
    session.handlers.set('Debugger.enable', () => enable.promise);
    const diagnostic = new AudienceNativeExceptionDiagnostic(
      {
        fixtureUrl: FIXTURE_URL,
        controlledHash: CONTROLLED_HASH,
        deadline: 10_000,
        now: () => Date.now(),
      },
      closer.close
    );
    const start = diagnostic.start(async () => session.cdp());
    await tick();
    await vi.advanceTimersByTimeAsync(500);
    await start;
    await closer.called;
    expect(closer.calls).toBe(1);
    expect(diagnostic.report().cleanup).toBe('PENDING');
    enable.resolve({});
    await tick();
    expect(
      session.commands.filter(
        (command) =>
          command.method === 'Debugger.setPauseOnExceptions' &&
          (command.params as { state?: string })?.state === 'uncaught'
      )
    ).toHaveLength(0);
    await diagnostic.cleanup();
    expect(closer.calls).toBe(1);
    expect(diagnostic.report()).toMatchObject({ startup: 'TIMED_OUT', cleanup: 'SAFE' });
  });
  it('watchdog-disarms one second before the absolute deadline', async () => {
    const { session } = await started();
    session.commands = [];
    await vi.advanceTimersByTimeAsync(8_999);
    expect(session.commands).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(session.commands).toEqual([
      { method: 'Debugger.setPauseOnExceptions', params: { state: 'none' } },
      { method: 'Debugger.disable', params: undefined },
    ]);
  });
});

describe('native ownership and attribution', () => {
  it('assigns document ordinals to observed generations despite reused IDs', async () => {
    const { diagnostic, session } = await started();
    root(session);
    context(session, 1);
    script(session, 'script', 1);
    runtimeException(session, location('script'));
    root(session);
    context(session, 1);
    script(session, 'script', 1);
    runtimeException(session, location('script'));
    expect(diagnostic.report().runtime.map((record) => record.locations[0]?.document)).toEqual([
      1, 2,
    ]);
  });
  it('strictly invalidates navigation, context, frame, and reused-frame generations', async () => {
    const actions: Array<(session: FakeSession) => void> = [
      (session) =>
        session.emit('Page.frameNavigated', { frame: { id: 'root', url: 'about:blank' } }),
      (session) => session.emit('Runtime.executionContextDestroyed', { executionContextId: 1 }),
      (session) => session.emit('Runtime.executionContextsCleared', {}),
      (session) => session.emit('Page.frameDetached', { frameId: 'child', reason: 'remove' }),
      (session) => session.emit('Page.frameAttached', { frameId: 'child', parentFrameId: 'root' }),
    ];
    for (const action of actions) {
      const { diagnostic, session } = await started();
      root(session);
      child(session, 'child', 'root');
      context(session, 1, 'child');
      script(session, 'script', 1);
      action(session);
      runtimeException(session, location('script'));
      expect(diagnostic.report().runtime[0]?.locations[0]?.family).toBe('NOT_OBSERVED');
    }
  });
  it('retains a silent frame swap as unresolved OOPIF visibility', async () => {
    const { diagnostic, session } = await started();
    root(session);
    context(session, 1);
    child(session, 'child', 'root');
    context(session, 2, 'child');
    session.emit('Page.frameDetached', { frameId: 'child', reason: 'swap' });
    expect(diagnostic.report()).toMatchObject({
      incomplete: true,
      ownership: 'OOPIF_OR_MISSING',
    });
  });
  it('reports missing and OOPIF-invisible ownership explicitly', async () => {
    const missing = await started();
    root(missing.session);
    context(missing.session, 1, 'unseen-frame');
    expect(missing.diagnostic.report().ownership).toBe('OOPIF_OR_MISSING');

    const oopif = await started();
    root(oopif.session);
    context(oopif.session, 1);
    child(oopif.session, 'unseen-context', 'root');
    oopif.diagnostic.freeze();
    expect(oopif.diagnostic.report().ownership).toBe('OOPIF_OR_MISSING');
  });
  it('classifies the complete owned parent chain', async () => {
    const { diagnostic, session } = await started();
    root(session);
    child(session, 'srcdoc', 'root');
    child(session, 'nested', 'srcdoc', 'https://audience.invalid/child');
    context(session, 1, 'root');
    context(session, 2, 'srcdoc');
    context(session, 3, 'nested');
    script(session, 'root-script', 1);
    script(session, 'srcdoc-script', 2);
    script(session, 'nested-script', 3);
    runtimeException(session, location('root-script'), [
      location('srcdoc-script'),
      location('nested-script'),
    ]);
    expect(diagnostic.report().runtime[0]?.locations.map((item) => item.family)).toEqual([
      'ROOT_FIXTURE',
      'OWNED_SRCDOC',
      'OTHER_OWNED_DESCENDANT',
    ]);
  });
  it('uses exception context ownership when the primary script is missing', async () => {
    const { diagnostic, session } = await started();
    root(session);
    child(session, 'srcdoc', 'root');
    context(session, 1, 'root');
    context(session, 2, 'srcdoc');
    script(session, 'stack-script', 1);
    session.emit('Runtime.exceptionThrown', {
      exceptionDetails: {
        executionContextId: 2,
        lineNumber: 4,
        columnNumber: 5,
        stackTrace: { callFrames: [location('stack-script')] },
      },
    });
    expect(diagnostic.report().runtime[0]?.locations).toEqual([
      {
        family: 'OWNED_SRCDOC',
        document: 2,
        line: 4,
        column: 5,
        startLine: null,
        startColumn: null,
        engineHashAgreement: 'NOT_OBSERVED',
      },
      {
        family: 'ROOT_FIXTURE',
        document: 1,
        line: 1,
        column: 2,
        startLine: 0,
        startColumn: 0,
        engineHashAgreement: 'MATCH',
      },
    ]);
  });
  it('truncates overlong stacks without destroying valid attribution', async () => {
    const { diagnostic, session } = await started();
    root(session);
    context(session, 1);
    script(session, 'script', 1);
    runtimeException(
      session,
      location('script'),
      Array.from({ length: 8 }, () => location('script'))
    );
    const record = diagnostic.report().runtime[0];
    expect(record?.locationOverflow).toBe(true);
    expect(record?.locations).toHaveLength(8);
    expect(record?.locations.every((item) => item.family === 'ROOT_FIXTURE')).toBe(true);
    runtimeException(session, location('script'));
    expect(diagnostic.report().runtime[1]?.locations[0]?.family).toBe('ROOT_FIXTURE');
  });
  it('compares the engine-reported hash without consulting URL', async () => {
    const urlRead = vi.fn();
    const { diagnostic, session } = await started();
    root(session);
    context(session, 1);
    session.emit('Debugger.scriptParsed', {
      scriptId: 'matching',
      executionContextId: 1,
      startLine: 0,
      startColumn: 0,
      hash: CONTROLLED_HASH,
      get url(): string {
        urlRead();
        return 'https://forbidden.invalid/';
      },
    });
    script(session, 'different', 1, '0'.repeat(64));
    runtimeException(session, location('matching'), [location('different')]);
    expect(urlRead).not.toHaveBeenCalled();
    expect(
      diagnostic.report().runtime[0]?.locations.map((item) => item.engineHashAgreement)
    ).toEqual(['MATCH', 'MISMATCH']);
  });
});

describe('native finite bounds', () => {
  it('caps frames and the parent chain at eight observed frames', async () => {
    const { diagnostic, session } = await started();
    root(session);
    let parent = 'root';
    for (let index = 1; index <= 7; index += 1) {
      const id = `child-${index}`;
      child(session, id, parent);
      parent = id;
    }
    expect(diagnostic.report().incomplete).toBe(false);
    session.emit('Page.frameAttached', { frameId: 'child-8', parentFrameId: parent });
    expect(diagnostic.report()).toMatchObject({ incomplete: true, ownership: 'INCOMPLETE' });
    session.emit('Page.frameNavigated', {
      frame: { id: 'child-8', parentId: parent, url: 'about:srcdoc' },
    });
    expect(diagnostic.report().ownership).toBe('OOPIF_OR_MISSING');
  });
  it('caps contexts, scripts, and metadata events', async () => {
    const contexts = await started();
    root(contexts.session);
    for (let id = 1; id <= 16; id += 1) context(contexts.session, id);
    context(contexts.session, 17);
    expect(contexts.diagnostic.report().incomplete).toBe(true);

    const scripts = await started();
    root(scripts.session);
    context(scripts.session, 1);
    for (let id = 0; id < 128; id += 1) script(scripts.session, `script-${id}`, 1);
    script(scripts.session, 'script-128', 1);
    expect(scripts.diagnostic.report().incomplete).toBe(true);

    const metadata = await started();
    root(metadata.session);
    for (let id = 1; id < 256; id += 1)
      metadata.session.emit('Page.frameDetached', { frameId: `absent-${id}`, reason: 'remove' });
    expect(metadata.diagnostic.report()).toMatchObject({ metadataEvents: 256, incomplete: false });
    metadata.session.emit('Page.frameDetached', {
      get frameId(): never {
        throw new Error('metadata overflow canary');
      },
    });
    expect(metadata.diagnostic.report()).toMatchObject({ metadataEvents: 256, incomplete: true });
  });
  it('admits two malformed runtime events before ignoring a third canary', async () => {
    const firstReads = vi.fn();
    const thirdReads = vi.fn();
    const { diagnostic, session } = await started();
    for (let index = 0; index < 2; index += 1)
      session.emit('Runtime.exceptionThrown', {
        get exceptionDetails(): null {
          firstReads();
          return null;
        },
      });
    session.emit('Runtime.exceptionThrown', {
      get exceptionDetails(): never {
        thirdReads();
        throw new Error('third runtime canary');
      },
    });
    expect(firstReads).toHaveBeenCalledTimes(2);
    expect(thirdReads).not.toHaveBeenCalled();
    expect(diagnostic.report()).toMatchObject({
      runtimeCount: 3,
      runtimeOverflow: true,
      runtime: expect.any(Array),
    });
    expect(diagnostic.report().runtime).toHaveLength(2);
  });
  it('caps pause command work after two invalid admitted events', async () => {
    const thirdReads = vi.fn();
    const { diagnostic, session, closer } = await started();
    session.commands = [];
    for (let index = 0; index < 2; index += 1)
      session.emit('Debugger.paused', { reason: 42, callFrames: null });
    session.emit('Debugger.paused', {
      get reason(): never {
        thirdReads();
        throw new Error('third pause canary');
      },
    });
    session.emit('Debugger.paused', {});
    await closer.called;
    expect(thirdReads).not.toHaveBeenCalled();
    expect(session.commands).toHaveLength(6);
    expect(session.commands.filter((command) => command.method === 'Debugger.resume')).toHaveLength(
      2
    );
    expect(closer.calls).toBe(1);
    expect(diagnostic.report()).toMatchObject({ pauseCount: 3, pauseOverflow: true });
  });
  it('bounds identifiers, coordinates, and serialized output', async () => {
    const identifierCase = await started();
    identifierCase.session.emit('Page.frameNavigated', {
      frame: { id: 'x'.repeat(129), url: FIXTURE_URL },
    });
    expect(identifierCase.diagnostic.report().incomplete).toBe(true);

    const coordinateCase = await started();
    root(coordinateCase.session, 'secret-root');
    context(coordinateCase.session, 1, 'secret-root');
    script(coordinateCase.session, 'secret-script', 1);
    runtimeException(coordinateCase.session, location('secret-script', 1_000_000, 0));
    const serialized = coordinateCase.diagnostic.serialize();
    expect(coordinateCase.diagnostic.report().runtime[0]?.locations[0]?.line).toBeNull();
    expect(new TextEncoder().encode(serialized).byteLength).toBeLessThanOrEqual(8_192);
    expect(serialized).not.toContain('secret-root');
    expect(serialized).not.toContain('secret-script');
    expect(serialized).not.toContain(CONTROLLED_HASH);
  });
});

describe('native forbidden-field discipline', () => {
  it('leaves every forbidden getter untouched while classifications succeed', async () => {
    const probes = Array.from({ length: 18 }, () => vi.fn());
    const { diagnostic, session } = await started();
    session.emit('Page.frameNavigated', {
      frame: {
        id: 'root',
        url: FIXTURE_URL,
        get securityOrigin(): string {
          probes[0]();
          return 'forbidden';
        },
      },
    });
    session.emit('Runtime.executionContextCreated', {
      context: {
        id: 1,
        auxData: {
          frameId: 'root',
          get type(): string {
            probes[1]();
            return 'forbidden';
          },
        },
        get name(): string {
          probes[2]();
          return 'forbidden';
        },
      },
    });
    session.emit('Debugger.scriptParsed', {
      scriptId: 'script',
      executionContextId: 1,
      startLine: 0,
      startColumn: 0,
      hash: CONTROLLED_HASH,
      get url(): string {
        probes[3]();
        return 'forbidden';
      },
      get sourceMapURL(): string {
        probes[4]();
        return 'forbidden';
      },
      get stackTrace(): object {
        probes[5]();
        return {};
      },
    });
    const callFrame = {
      ...location('script'),
      get functionName(): string {
        probes[6]();
        return 'forbidden';
      },
      get url(): string {
        probes[7]();
        return 'forbidden';
      },
    };
    session.emit('Runtime.exceptionThrown', {
      exceptionDetails: {
        ...location('script'),
        executionContextId: 1,
        stackTrace: {
          callFrames: [callFrame],
          get description(): string {
            probes[8]();
            return 'forbidden';
          },
          get parent(): object {
            probes[9]();
            return {};
          },
        },
        get text(): string {
          probes[10]();
          return 'forbidden';
        },
        get exception(): object {
          probes[11]();
          return {};
        },
      },
    });
    session.emit('Debugger.paused', {
      reason: 'exception',
      callFrames: [
        {
          location: location('script'),
          get functionName(): string {
            probes[12]();
            return 'forbidden';
          },
          get url(): string {
            probes[13]();
            return 'forbidden';
          },
          get scopeChain(): unknown[] {
            probes[14]();
            return [];
          },
          get this(): object {
            probes[15]();
            return {};
          },
        },
      ],
      get data(): object {
        probes[16]();
        return {};
      },
      get asyncStackTrace(): object {
        probes[17]();
        return {};
      },
    });
    await tick();
    for (const probe of probes) expect(probe).not.toHaveBeenCalled();
    expect(diagnostic.report()).toMatchObject({ incomplete: false, ownership: 'COMPLETE' });
    expect(diagnostic.report().runtime[0]?.locations.map((item) => item.family)).toEqual([
      'ROOT_FIXTURE',
      'ROOT_FIXTURE',
    ]);
    expect(diagnostic.report().pauses[0]).toMatchObject({ reason: 'EXCEPTION' });
    expect(diagnostic.report().pauses[0]?.locations[0]?.engineHashAgreement).toBe('MATCH');
  });
});

describe('pause rescue and cleanup', () => {
  it('closes inside the pause handler after a 250 ms hung-command bound', async () => {
    const { diagnostic, session, closer } = await started();
    const hung = () => new Promise<unknown>(() => {});
    session.handlers.set('Debugger.setPauseOnExceptions', hung);
    session.handlers.set('Debugger.resume', hung);
    session.handlers.set('Debugger.disable', hung);
    session.commands = [];
    pause(session);
    expect(session.commands).toHaveLength(3);
    expect(closer.calls).toBe(0);
    await vi.advanceTimersByTimeAsync(249);
    expect(closer.calls).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    await closer.called;
    expect(closer.calls).toBe(1);
    expect(diagnostic.report().pauseRelease).toBe('UNCONFIRMED');
    const cleanup = diagnostic.cleanup();
    await vi.advanceTimersByTimeAsync(250);
    await cleanup;
    expect(closer.calls).toBe(1);
  });
  it('closes immediately when any pause-release command rejects', async () => {
    const { diagnostic, session, closer } = await started();
    session.handlers.set('Debugger.resume', () => Promise.reject(new Error('resume sentinel')));
    pause(session);
    await closer.called;
    expect(closer.calls).toBe(1);
    expect(diagnostic.report().pauseRelease).toBe('UNCONFIRMED');
  });
  it('keeps emergency handlers active during cleanup', async () => {
    const { diagnostic, session, closer } = await started();
    const disarm = deferred<unknown>();
    session.handlers.set('Debugger.disable', () => disarm.promise);
    session.commands = [];
    const cleanup = diagnostic.cleanup();
    await tick();
    pause(session);
    disarm.resolve({});
    await vi.advanceTimersByTimeAsync(250);
    await cleanup;
    expect(session.commands.some((command) => command.method === 'Debugger.resume')).toBe(true);
    expect(closer.calls).toBe(1);
  });
  it('attaches close rejection handling even after the deadline has expired', async () => {
    const closer = new CloseHarness();
    closer.handler = () => Promise.reject(new Error('expired close sentinel'));
    const diagnostic = new AudienceNativeExceptionDiagnostic(
      {
        fixtureUrl: FIXTURE_URL,
        controlledHash: CONTROLLED_HASH,
        deadline: 0,
        now: () => 0,
      },
      closer.close
    );
    await expect(diagnostic.cleanup()).resolves.toEqual({ unsafePause: false });
    await tick();
    expect(closer.calls).toBe(1);
    expect(diagnostic.report()).toMatchObject({
      contextClose: 'REJECTED',
      cleanup: 'UNCONFIRMED',
    });
  });
  it('closes and detaches exactly once across repeated cleanup calls', async () => {
    const { diagnostic, session, closer } = await started();
    const [first, second] = await Promise.all([diagnostic.cleanup(), diagnostic.cleanup()]);
    expect(first).toEqual({ unsafePause: false });
    expect(second).toEqual(first);
    expect(closer.calls).toBe(1);
    expect(session.detachCalls).toBe(1);
    expect(diagnostic.report().cleanup).toBe('SAFE');
  });
  it('reports rejected detach and preserves an existing primary failure', async () => {
    const original = Object.freeze({ code: 'ORIGINAL' });
    let primary: Readonly<{ code: string }> | null = original;
    const session = new FakeSession();
    session.detachHandler = () => Promise.reject(new Error('detach sentinel'));
    const closer = new CloseHarness();
    closer.handler = () => Promise.reject(new Error('close sentinel'));
    const { diagnostic } = await started(session, {}, closer);
    await expect(diagnostic.cleanup()).resolves.toEqual({ unsafePause: false });
    primary ??= Object.freeze({ code: 'CLEANUP' });
    expect(primary).toBe(original);
    expect(diagnostic.report()).toMatchObject({
      contextClose: 'REJECTED',
      detach: 'REJECTED',
      cleanup: 'UNCONFIRMED',
    });
  });
  it('does not claim confirmation for hung close or detach operations', async () => {
    const session = new FakeSession();
    session.detachHandler = () => new Promise<void>(() => {});
    const closer = new CloseHarness();
    closer.handler = () => new Promise<void>(() => {});
    const { diagnostic } = await started(session, {}, closer);
    const cleanup = diagnostic.cleanup();
    await vi.advanceTimersByTimeAsync(10_000);
    await cleanup;
    expect(closer.calls).toBe(1);
    expect(session.detachCalls).toBe(1);
    expect(diagnostic.report()).toMatchObject({
      contextClose: 'UNCONFIRMED',
      detach: 'UNCONFIRMED',
      cleanup: 'UNCONFIRMED',
    });
  });
  it('freezes exception evidence while late pauses still force safe closure', async () => {
    const { diagnostic, session, closer } = await started();
    root(session);
    context(session, 1);
    script(session, 'script', 1);
    runtimeException(session, location('script'));
    diagnostic.freeze();
    const frozenRuntime = diagnostic.report().runtime;
    runtimeException(session, location('script'));
    pause(session, [location('script')]);
    await diagnostic.cleanup();
    expect(diagnostic.report().runtime).toBe(frozenRuntime);
    expect(diagnostic.report().runtime).toHaveLength(1);
    expect(diagnostic.report().pauseCount).toBe(0);
    expect(Object.isFrozen(frozenRuntime)).toBe(true);
    expect(closer.calls).toBe(1);
  });
});
