import type { CDPSession } from 'playwright';

type Family = 'ROOT_FIXTURE' | 'OWNED_SRCDOC' | 'OTHER_OWNED_DESCENDANT' | 'NOT_OBSERVED';
type HashState = 'NOT_OBSERVED' | 'MATCH' | 'MISMATCH';
type Startup =
  | 'NOT_ENABLED'
  | 'ACQUIRING'
  | 'ENABLING'
  | 'ENABLED'
  | 'TIMED_OUT'
  | 'REJECTED'
  | 'UNAVAILABLE';
type Cleanup = 'PENDING' | 'SAFE' | 'UNCONFIRMED' | 'DETACH_REJECTED';
type Observation = 'NOT_OBSERVED' | 'PENDING' | 'CONFIRMED' | 'UNCONFIRMED';
type PauseReason = 'EXCEPTION' | 'PROMISE_REJECTION' | 'OTHER' | 'MISSING' | 'INVALID';
type CloseState = 'NOT_STARTED' | 'CONFIRMED' | 'REJECTED' | 'UNCONFIRMED';
interface LocationRecord {
  family: Family;
  document: number | null;
  line: number | null;
  column: number | null;
  startLine: number | null;
  startColumn: number | null;
  engineHashAgreement: HashState;
}
interface NativeRecord {
  reason: 'RUNTIME_EXCEPTION' | PauseReason;
  locations: readonly LocationRecord[];
  locationOverflow: boolean;
}
interface FrameEntry {
  parent: string | null;
  document: number;
  family: Exclude<Family, 'NOT_OBSERVED'>;
}
interface ContextEntry extends FrameEntry {
  frame: string;
}
interface ScriptEntry extends ContextEntry {
  context: number;
  startLine: number;
  startColumn: number;
  hash: HashState;
}
export interface AudienceNativeExceptionReport {
  designation: 'HOSTED_ONLY_TIMING_PERTURBED';
  startup: Startup;
  incomplete: boolean;
  ownership: 'NOT_OBSERVED' | 'COMPLETE' | 'INCOMPLETE' | 'OOPIF_OR_MISSING';
  metadataEvents: number;
  runtimeCount: 0 | 1 | 2 | 3;
  runtimeOverflow: boolean;
  pauseCount: 0 | 1 | 2 | 3;
  pauseOverflow: boolean;
  runtime: readonly NativeRecord[];
  pauses: readonly NativeRecord[];
  disarm: Observation;
  pauseRelease: Observation;
  contextClose: CloseState;
  detach: CloseState;
  cleanup: Cleanup;
}
export interface AudienceNativeExceptionConfig {
  fixtureUrl: string;
  controlledHash: string;
  deadline: number;
  now?: () => number;
}
export function hostedAudienceNativeExceptionEnabled(
  enabled: boolean,
  env: Record<string, string | undefined>,
  workflow: string,
  viewport: string
): boolean {
  return (
    enabled === true &&
    env.GITHUB_ACTIONS === 'true' &&
    env.GITHUB_EVENT_NAME === 'pull_request' &&
    env.GITHUB_REF === 'refs/pull/27/merge' &&
    workflow === 'fixture-slides' &&
    viewport === 'desktop'
  );
}
const identifier = (value: unknown): string | null =>
  typeof value === 'string' && value.length > 0 && value.length <= 128 ? value : null;
const integer = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 999_999
    ? value
    : null;
const object = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
const emptyRecord = (reason: NativeRecord['reason']): NativeRecord =>
  Object.freeze({ reason, locations: Object.freeze([]), locationOverflow: false });

export class AudienceNativeExceptionDiagnostic {
  private session: CDPSession | null = null;
  private startupOpen = true;
  private debuggerExposure = false;
  private frozen = false;
  private disarmSent = false;
  private pauseObserved = false;
  private metadataEvents = 0;
  private document = 0;
  private root: string | null = null;
  private attached = new Map<string, string>();
  private frames = new Map<string, FrameEntry>();
  private contexts = new Map<number, ContextEntry>();
  private scripts = new Map<string, ScriptEntry>();
  private runtime: NativeRecord[] = [];
  private pauses: NativeRecord[] = [];
  private runtimeCount: 0 | 1 | 2 | 3 = 0;
  private pauseCount: 0 | 1 | 2 | 3 = 0;
  private pauseAdmissions: 0 | 1 | 2 | 3 = 0;
  private runtimeOverflow = false;
  private pauseOverflow = false;
  private incomplete = false;
  private ownership: AudienceNativeExceptionReport['ownership'] = 'NOT_OBSERVED';
  private startup: Startup = 'NOT_ENABLED';
  private disarmState: Observation = 'NOT_OBSERVED';
  private releaseState: Observation = 'NOT_OBSERVED';
  private contextClose: CloseState = 'NOT_STARTED';
  private detachState: CloseState = 'NOT_STARTED';
  private cleanupState: Cleanup = 'PENDING';
  private disarmPending = 0;
  private disarmFailed = false;
  private releasePending = 0;
  private releaseFailed = false;
  private disarmObservations: Promise<void>[] = [];
  private releaseObservations: Promise<void>[] = [];
  private closePromise: Promise<boolean> | null = null;
  private detachPromise: Promise<boolean> | null = null;
  private watchdog: ReturnType<typeof setTimeout> | null = null;
  private cleanupPromise: Promise<{ unsafePause: boolean }> | null = null;
  constructor(
    private config: AudienceNativeExceptionConfig,
    private closeOwnedContext: () => Promise<void>
  ) {}

  async start(acquire: () => Promise<CDPSession>): Promise<void> {
    this.startup = 'ACQUIRING';
    const wait = Math.min(500, this.startupRemaining());
    if (wait <= 0) return this.expireStartup(false);
    let settled = false;
    const setup = this.setup(acquire).finally(() => {
      settled = true;
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      setup,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, wait);
      }),
    ]);
    if (timer) clearTimeout(timer);
    if (!settled) this.expireStartup(Boolean(this.session));
  }
  private async setup(acquire: () => Promise<CDPSession>): Promise<void> {
    try {
      const session = await acquire();
      this.session = session;
      if (!this.canStartCommand()) return this.stopLateSession(false);
      this.subscribe(session);
      this.startup = 'ENABLING';
      if (!(await this.startupCommand(() => session.send('Page.enable')))) return;
      if (!(await this.startupCommand(() => session.send('Runtime.enable')))) return;
      if (
        !(await this.startupCommand(
          () => session.send('Debugger.enable', { maxScriptsCacheSize: 0 }),
          true
        ))
      )
        return;
      if (
        !(await this.startupCommand(
          () => session.send('Debugger.setPauseOnExceptions', { state: 'uncaught' }),
          true
        ))
      )
        return;
      this.startupOpen = false;
      this.startup = 'ENABLED';
      const watchdogDelay = Math.max(0, this.config.deadline - this.time() - 1_000);
      this.watchdog = setTimeout(() => this.disarm(), watchdogDelay);
    } catch {
      if (this.startup !== 'TIMED_OUT') this.startup = this.session ? 'REJECTED' : 'UNAVAILABLE';
      this.markIncomplete();
      if (this.session) this.stopLateSession(true);
    }
  }
  private async startupCommand(
    send: () => Promise<unknown>,
    exposesDebugger = false
  ): Promise<boolean> {
    if (!this.canStartCommand()) {
      this.stopLateSession(true);
      return false;
    }
    if (exposesDebugger) this.debuggerExposure = true;
    const confirmed = await this.command(send);
    if (!confirmed) {
      this.startup = 'REJECTED';
      this.markIncomplete();
      this.stopLateSession(true);
      return false;
    }
    if (!this.canStartCommand()) {
      this.stopLateSession(true);
      return false;
    }
    return true;
  }
  private startupRemaining(): number {
    return Math.max(0, this.config.deadline - this.time() - 1_000);
  }
  private canStartCommand(): boolean {
    return this.startupOpen && this.startupRemaining() > 0;
  }
  private expireStartup(unsafeSession: boolean): void {
    this.startupOpen = false;
    this.startup = 'TIMED_OUT';
    this.markIncomplete();
    if (this.session) this.stopLateSession(unsafeSession);
  }
  private stopLateSession(close: boolean): void {
    this.startupOpen = false;
    if (this.startup !== 'REJECTED' && this.startup !== 'TIMED_OUT') this.startup = 'TIMED_OUT';
    this.markIncomplete();
    if (this.debuggerExposure) this.disarm();
    this.beginDetach();
    if (close && this.debuggerExposure) this.beginClose();
  }
  private subscribe(session: CDPSession): void {
    session.on('Page.frameAttached', (value) => this.frameAttached(value));
    session.on('Page.frameNavigated', (value) => this.frameNavigated(value));
    session.on('Page.frameDetached', (value) => this.frameDetached(value));
    session.on('Runtime.executionContextCreated', (value) => this.contextCreated(value));
    session.on('Runtime.executionContextDestroyed', (value) => this.contextDestroyed(value));
    session.on('Runtime.executionContextsCleared', () => this.clearContexts());
    session.on('Debugger.scriptParsed', (value) => this.scriptParsed(value));
    session.on('Runtime.exceptionThrown', (value) => this.exceptionThrown(value));
    session.on('Debugger.paused', (value) => this.paused(value));
  }
  private metadata(): boolean {
    if (this.frozen) return false;
    if (this.metadataEvents >= 256) return (this.metadataFailure(), false);
    this.metadataEvents += 1;
    return true;
  }
  private markIncomplete(missing = false): void {
    this.incomplete = true;
    if (missing) this.ownership = 'OOPIF_OR_MISSING';
    else if (this.ownership !== 'OOPIF_OR_MISSING') this.ownership = 'INCOMPLETE';
  }
  private clearIdentities(): void {
    this.root = null;
    this.attached.clear();
    this.frames.clear();
    this.contexts.clear();
    this.scripts.clear();
  }
  private metadataFailure(missing = false): void {
    this.markIncomplete(missing);
    this.clearIdentities();
    this.disarm();
  }
  private frameAttached(payload: unknown): void {
    if (!this.metadata()) return;
    const event = object(payload);
    const id = identifier(event?.frameId);
    const parent = identifier(event?.parentFrameId);
    if (!id || !parent) return this.metadataFailure();
    if (!this.root) return;
    if (!this.owned(parent)) return this.markIncomplete(true);
    if (this.frames.has(id) || this.attached.has(id)) {
      this.markIncomplete(true);
      this.invalidateFrame(id);
    }
    if (this.frames.size + this.attached.size >= 8) return this.metadataFailure();
    this.attached.set(id, parent);
  }
  private frameNavigated(payload: unknown): void {
    if (!this.metadata()) return;
    try {
      const frame = object(object(payload)?.frame);
      const id = identifier(frame?.id);
      const parent = frame?.parentId === undefined ? null : identifier(frame.parentId);
      const url = typeof frame?.url === 'string' && frame.url.length <= 128 ? frame.url : null;
      if (!id || (frame?.parentId !== undefined && !parent) || url === null)
        return this.metadataFailure();
      const attachedParent = this.attached.get(id);
      this.attached.delete(id);
      this.invalidateFrame(id);
      if (!parent) {
        this.clearIdentities();
        if (url === this.config.fixtureUrl) this.addFrame(id, null, 'ROOT_FIXTURE');
        return;
      }
      if ((attachedParent && attachedParent !== parent) || !this.owned(parent))
        return this.markIncomplete(true);
      this.addFrame(id, parent, url === 'about:srcdoc' ? 'OWNED_SRCDOC' : 'OTHER_OWNED_DESCENDANT');
    } catch {
      this.metadataFailure();
    }
  }
  private addFrame(id: string, parent: string | null, family: FrameEntry['family']): void {
    if (this.frames.size + this.attached.size >= 8) return this.metadataFailure();
    if (this.document >= 999_999) return this.metadataFailure();
    this.document += 1;
    this.frames.set(id, { parent, document: this.document, family });
    if (!parent) this.root = id;
    if (this.ownership === 'NOT_OBSERVED') this.ownership = 'COMPLETE';
  }
  private owned(id: string): boolean {
    let current: string | null = id;
    for (let depth = 0; depth < 8 && current; depth += 1) {
      if (current === this.root) return true;
      current = this.frames.get(current)?.parent ?? null;
    }
    return false;
  }
  private invalidateFrame(id: string): void {
    const removed = new Set<string>([id]);
    for (let depth = 0; depth < 8; depth += 1)
      for (const [frameId, frame] of this.frames)
        if (frame.parent && removed.has(frame.parent)) removed.add(frameId);
    for (const [frameId, parent] of this.attached)
      if (removed.has(frameId) || removed.has(parent)) this.attached.delete(frameId);
    for (const frameId of removed) this.frames.delete(frameId);
    for (const [contextId, context] of this.contexts)
      if (removed.has(context.frame)) this.removeContext(contextId);
    if (removed.has(this.root ?? '')) this.root = null;
  }
  private frameDetached(payload: unknown): void {
    if (!this.metadata()) return;
    const event = object(payload);
    const id = identifier(event?.frameId);
    const reason = event?.reason;
    if (!id || (reason !== undefined && reason !== 'remove' && reason !== 'swap'))
      return this.metadataFailure();
    if (reason === 'swap' && (this.frames.has(id) || this.attached.has(id)))
      this.markIncomplete(true);
    this.invalidateFrame(id);
  }
  private contextCreated(payload: unknown): void {
    if (!this.metadata()) return;
    try {
      const context = object(object(payload)?.context);
      const id = integer(context?.id);
      const frameId = identifier(object(context?.auxData)?.frameId);
      if (id === null || !frameId) return this.metadataFailure();
      this.removeContext(id);
      if (!this.root) return;
      const frame = this.frames.get(frameId);
      if (!frame || !this.owned(frameId)) return this.markIncomplete(true);
      if (this.contexts.size >= 16) return this.metadataFailure();
      this.contexts.set(id, { ...frame, frame: frameId });
    } catch {
      this.metadataFailure();
    }
  }
  private contextDestroyed(payload: unknown): void {
    if (!this.metadata()) return;
    const id = integer(object(payload)?.executionContextId);
    if (id === null) return this.metadataFailure();
    this.removeContext(id);
  }
  private removeContext(id: number): void {
    this.contexts.delete(id);
    for (const [scriptId, script] of this.scripts)
      if (script.context === id) this.scripts.delete(scriptId);
  }
  private clearContexts(): void {
    if (!this.metadata()) return;
    this.contexts.clear();
    this.scripts.clear();
  }
  private scriptParsed(payload: unknown): void {
    if (!this.metadata()) return;
    try {
      const script = object(payload);
      const id = identifier(script?.scriptId);
      const contextId = integer(script?.executionContextId);
      const startLine = integer(script?.startLine);
      const startColumn = integer(script?.startColumn);
      const hash =
        typeof script?.hash === 'string' && script.hash.length > 0 && script.hash.length <= 128
          ? script.hash
          : null;
      if (id) this.scripts.delete(id);
      if (!id || contextId === null || startLine === null || startColumn === null)
        return this.metadataFailure();
      if (!this.root) return;
      const context = this.contexts.get(contextId);
      if (!context) return this.markIncomplete(true);
      if (this.scripts.size >= 128) return this.metadataFailure();
      this.scripts.set(id, {
        ...context,
        context: contextId,
        startLine,
        startColumn,
        hash:
          hash === null
            ? 'NOT_OBSERVED'
            : hash === this.config.controlledHash
              ? 'MATCH'
              : 'MISMATCH',
      });
      if (hash === null) this.markIncomplete();
    } catch {
      this.metadataFailure();
    }
  }
  private projected(
    owner: FrameEntry | undefined,
    line: number | null,
    column: number | null,
    script?: ScriptEntry
  ): LocationRecord {
    return {
      family: owner?.family ?? 'NOT_OBSERVED',
      document: owner?.document ?? null,
      line,
      column,
      startLine: script?.startLine ?? null,
      startColumn: script?.startColumn ?? null,
      engineHashAgreement: script?.hash ?? 'NOT_OBSERVED',
    };
  }
  private projectLocation(value: unknown, fallbackContextId: number | null = null): LocationRecord {
    const location = object(value);
    const scriptId = identifier(location?.scriptId);
    const line = integer(location?.lineNumber);
    const column = integer(location?.columnNumber);
    if (!location || line === null || column === null) this.markIncomplete();
    const script = scriptId ? this.scripts.get(scriptId) : undefined;
    if (script && (fallbackContextId === null || script.context === fallbackContextId))
      return this.projected(script, line, column, script);
    const context = fallbackContextId === null ? undefined : this.contexts.get(fallbackContextId);
    if (context) {
      this.markIncomplete();
      return this.projected(context, line, column);
    }
    this.markIncomplete(true);
    return this.projected(undefined, line, column);
  }
  private record(
    reason: NativeRecord['reason'],
    values: unknown,
    overflow = false,
    primaryContextId: number | null = null
  ): NativeRecord {
    const source = Array.isArray(values) ? values : [];
    const truncated = source.length > 8 || overflow;
    if (!Array.isArray(values) || truncated) this.markIncomplete();
    return Object.freeze({
      reason,
      locations: Object.freeze(
        source
          .slice(0, 8)
          .map((value, index) =>
            Object.freeze(this.projectLocation(value, index === 0 ? primaryContextId : null))
          )
      ),
      locationOverflow: truncated,
    });
  }
  private exceptionThrown(payload: unknown): void {
    if (this.frozen) return;
    if (this.runtimeCount >= 2) {
      this.runtimeCount = 3;
      this.runtimeOverflow = true;
      this.markIncomplete();
      return;
    }
    this.runtimeCount = (this.runtimeCount + 1) as 1 | 2;
    try {
      const details = object(object(payload)?.exceptionDetails);
      if (!details) {
        this.runtime.push(emptyRecord('RUNTIME_EXCEPTION'));
        this.markIncomplete();
        return;
      }
      const rawContextId = details.executionContextId;
      const contextId = rawContextId === undefined ? null : integer(rawContextId);
      if (rawContextId !== undefined && contextId === null) this.markIncomplete();
      const locations: unknown[] = [details];
      const stack = object(details.stackTrace);
      let overflow = false;
      if (stack?.callFrames !== undefined) {
        if (!Array.isArray(stack.callFrames)) {
          this.runtime.push(emptyRecord('RUNTIME_EXCEPTION'));
          this.markIncomplete();
          return;
        }
        overflow = stack.callFrames.length > 7;
        locations.push(...stack.callFrames.slice(0, 7));
      }
      this.runtime.push(this.record('RUNTIME_EXCEPTION', locations, overflow, contextId));
    } catch {
      this.runtime.push(emptyRecord('RUNTIME_EXCEPTION'));
      this.markIncomplete();
    }
  }
  private paused(payload: unknown): void {
    this.pauseObserved = true;
    if (this.pauseAdmissions >= 2) {
      this.pauseAdmissions = 3;
      this.releaseFailed = true;
      this.releaseState = 'UNCONFIRMED';
      if (!this.frozen) {
        this.pauseCount = 3;
        this.pauseOverflow = true;
        this.markIncomplete();
      }
      this.beginClose();
      return;
    }
    this.pauseAdmissions = (this.pauseAdmissions + 1) as 1 | 2;
    this.watchPauseRelease(this.emergencyRelease());
    if (this.frozen) return;
    this.pauseCount = this.pauseAdmissions;
    try {
      const event = object(payload);
      const rawReason = event?.reason;
      const reason: PauseReason =
        rawReason === 'exception'
          ? 'EXCEPTION'
          : rawReason === 'promiseRejection'
            ? 'PROMISE_REJECTION'
            : typeof rawReason === 'string' && rawReason.length <= 128
              ? 'OTHER'
              : rawReason === undefined
                ? 'MISSING'
                : 'INVALID';
      if (reason === 'INVALID') this.markIncomplete();
      const rawFrames = event?.callFrames;
      const frames = Array.isArray(rawFrames)
        ? rawFrames.slice(0, 8).map((frame) => object(frame)?.location)
        : rawFrames === undefined
          ? []
          : null;
      this.pauses.push(
        this.record(reason, frames, Array.isArray(rawFrames) && rawFrames.length > 8)
      );
    } catch {
      this.pauses.push(emptyRecord('INVALID'));
      this.markIncomplete();
    }
  }
  private emergencyRelease(): Promise<boolean> {
    const session = this.session;
    this.startupOpen = false;
    this.debuggerExposure = true;
    this.disarmSent = true;
    if (this.watchdog) clearTimeout(this.watchdog);
    if (!session) return Promise.resolve(false);
    const none = this.command(() =>
      session.send('Debugger.setPauseOnExceptions', { state: 'none' })
    );
    const resume = this.command(() => session.send('Debugger.resume'));
    const disable = this.command(() => session.send('Debugger.disable'));
    this.trackDisarm(Promise.all([none, disable]).then((states) => states.every(Boolean)));
    return Promise.all([none, resume, disable]).then((states) => states.every(Boolean));
  }
  private watchPauseRelease(release: Promise<boolean>): void {
    this.releasePending += 1;
    this.refreshRelease();
    const wait = Math.min(250, Math.max(0, this.config.deadline - this.time()));
    const observation = new Promise<void>((resolve) => {
      let finished = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (confirmed: boolean) => {
        if (finished) return;
        finished = true;
        if (timer) clearTimeout(timer);
        this.releasePending -= 1;
        if (!confirmed) {
          this.releaseFailed = true;
          this.beginClose();
        }
        this.refreshRelease();
        resolve();
      };
      void release.then(finish, () => finish(false));
      if (wait <= 0) finish(false);
      else timer = setTimeout(() => finish(false), wait);
    });
    this.releaseObservations.push(observation);
  }
  private observation(failed: boolean, pending: number, observed: boolean): Observation {
    return failed
      ? 'UNCONFIRMED'
      : pending > 0
        ? 'PENDING'
        : observed
          ? 'CONFIRMED'
          : 'NOT_OBSERVED';
  }
  private refreshRelease(): void {
    this.releaseState = this.observation(
      this.releaseFailed,
      this.releasePending,
      this.pauseObserved
    );
  }
  private trackDisarm(disarm: Promise<boolean>): void {
    this.disarmPending += 1;
    this.refreshDisarm();
    const observation = disarm.then(
      (confirmed) => {
        this.disarmPending -= 1;
        if (!confirmed) this.disarmFailed = true;
        this.refreshDisarm();
      },
      () => {
        this.disarmPending -= 1;
        this.disarmFailed = true;
        this.refreshDisarm();
      }
    );
    this.disarmObservations.push(observation);
  }
  private refreshDisarm(): void {
    this.disarmState = this.observation(this.disarmFailed, this.disarmPending, this.disarmSent);
  }
  private command(send: () => Promise<unknown>): Promise<boolean> {
    try {
      return send().then(
        () => true,
        () => false
      );
    } catch {
      return Promise.resolve(false);
    }
  }
  private disarm(): void {
    this.startupOpen = false;
    if (!this.session || !this.debuggerExposure || this.disarmSent) return;
    this.disarmSent = true;
    this.trackDisarm(
      Promise.all([
        this.command(() => this.session!.send('Debugger.setPauseOnExceptions', { state: 'none' })),
        this.command(() => this.session!.send('Debugger.disable')),
      ]).then((states) => states.every(Boolean))
    );
  }
  private operation(
    run: () => Promise<void>,
    state: (value: CloseState) => void
  ): Promise<boolean> {
    state('UNCONFIRMED');
    return Promise.resolve()
      .then(run)
      .then(
        () => {
          state('CONFIRMED');
          return true;
        },
        () => {
          state('REJECTED');
          return false;
        }
      );
  }
  private beginClose(): Promise<boolean> {
    return (this.closePromise ??= this.operation(this.closeOwnedContext, (value) => {
      this.contextClose = value;
    }));
  }
  private beginDetach(): Promise<boolean> | null {
    if (!this.session) return null;
    const session = this.session;
    return (this.detachPromise ??= this.operation(
      () => session.detach(),
      (value) => {
        this.detachState = value;
      }
    ));
  }
  private time(): number {
    return (this.config.now ?? performance.now.bind(performance))();
  }
  freeze(): void {
    if (this.frozen) return;
    if (
      this.root &&
      [...this.frames.keys()].some(
        (frameId) => ![...this.contexts.values()].some((context) => context.frame === frameId)
      )
    )
      this.markIncomplete(true);
    this.frozen = true;
    Object.freeze(this.runtime);
    Object.freeze(this.pauses);
  }
  cleanup(): Promise<{ unsafePause: boolean }> {
    return (this.cleanupPromise ??= this.doCleanup());
  }
  private async doCleanup(): Promise<{ unsafePause: boolean }> {
    this.freeze();
    this.startupOpen = false;
    if (this.watchdog) clearTimeout(this.watchdog);
    this.disarm();
    await Promise.all(this.releaseObservations);
    if (this.disarmObservations.length > 0)
      await this.within(
        Promise.all(this.disarmObservations).then(() => true),
        Math.min(250, Math.max(0, this.config.deadline - this.time()))
      );
    const detach = this.beginDetach();
    if (detach)
      await this.within(detach, Math.min(250, Math.max(0, this.config.deadline - this.time())));
    const close = this.beginClose();
    await this.within(close, Math.max(0, this.config.deadline - this.time()));
    const unsafePause = this.pauseObserved && this.releaseState !== 'CONFIRMED';
    const baseUnsafe =
      unsafePause ||
      this.contextClose !== 'CONFIRMED' ||
      (this.debuggerExposure && this.disarmState !== 'CONFIRMED');
    this.cleanupState = baseUnsafe
      ? 'UNCONFIRMED'
      : this.detachState === 'REJECTED'
        ? 'DETACH_REJECTED'
        : this.session !== null && this.detachState !== 'CONFIRMED'
          ? 'UNCONFIRMED'
          : 'SAFE';
    return { unsafePause };
  }
  private async within(promise: Promise<boolean>, ms: number): Promise<'resolved' | 'timeout'> {
    if (ms <= 0) return 'timeout';
    let timer: ReturnType<typeof setTimeout> | undefined;
    const result = await Promise.race([
      promise.then(
        () => 'resolved' as const,
        () => 'resolved' as const
      ),
      new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => resolve('timeout'), ms);
      }),
    ]);
    if (timer) clearTimeout(timer);
    return result;
  }
  report(): AudienceNativeExceptionReport {
    return {
      designation: 'HOSTED_ONLY_TIMING_PERTURBED',
      startup: this.startup,
      incomplete: this.incomplete,
      ownership: this.ownership,
      metadataEvents: this.metadataEvents,
      runtimeCount: this.runtimeCount,
      runtimeOverflow: this.runtimeOverflow,
      pauseCount: this.pauseCount,
      pauseOverflow: this.pauseOverflow,
      runtime: this.runtime,
      pauses: this.pauses,
      disarm: this.disarmState,
      pauseRelease: this.releaseState,
      contextClose: this.contextClose,
      detach: this.detachState,
      cleanup: this.cleanupState,
    };
  }
  serialize(): string {
    const report = this.report();
    const text = JSON.stringify(report);
    if (Buffer.byteLength(text) <= 8_192) return text;
    return JSON.stringify({ ...report, incomplete: true, runtime: [], pauses: [] });
  }
}
