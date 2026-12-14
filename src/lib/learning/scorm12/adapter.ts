import {
  hostFailure,
  hostSuccess,
  type HostDiagnostic,
  type HostLaunchContext,
  type HostResult,
  type LearningCheckpoint,
  type LearningCompletion,
  type LearningHostAdapter,
} from '../contract';
import { discoverScorm12Api, type Scorm12Api, type ScormWindowLike } from './api';
import { defaultMonotonicClock, serializeScorm12SessionTime, type MonotonicClock } from './time';

export const SCORM12_LOCATION_LIMIT = 255;
export const SCORM12_SUSPEND_DATA_LIMIT = 4096;

interface VerifiedCheckpoint {
  location: string;
  resume: string;
  values: Record<string, string>;
}

export interface Scorm12AdapterOptions {
  window?: ScormWindowLike;
  api?: Scorm12Api;
  maxDiscoveryWindows?: number;
  clock?: MonotonicClock;
}

/** Strict once-only SCORM 1.2 lifecycle adapter. */
export class Scorm12Adapter implements LearningHostAdapter {
  private api: Scorm12Api | null;
  private readonly root?: ScormWindowLike;
  private readonly maxDiscoveryWindows: number;
  private readonly clock: MonotonicClock;
  private readonly diagnosticLog: HostDiagnostic[] = [];
  private initialized = false;
  private finishAttempted = false;
  private finishResult: HostResult<void> | null = null;
  private finished = false;
  private initializationFailed = false;
  private indeterminate = false;
  private startedAt: number | null = null;
  private terminalStatusAtLaunch = false;
  private lastSemanticCommit: 'checkpoint' | 'suspend' | 'complete' | null = null;
  private verified: VerifiedCheckpoint = { location: '', resume: '', values: {} };

  constructor(options: Scorm12AdapterOptions = {}) {
    this.api = options.api ?? null;
    this.root = options.window;
    this.maxDiscoveryWindows = options.maxDiscoveryWindows ?? 32;
    this.clock = options.clock ?? defaultMonotonicClock();
  }

  initialize(): HostResult<HostLaunchContext> {
    if (this.finished) return this.refused('initialize', 'The SCORM session has already finished.');
    if (this.initialized)
      return this.refused('initialize', 'The SCORM session is already initialized.');

    if (!this.api) {
      const root = this.root ?? browserWindow();
      if (!root)
        return this.fatal(
          'api-unavailable',
          'No browser window is available for SCORM API discovery.'
        );
      const discovery = discoverScorm12Api(root, this.maxDiscoveryWindows);
      for (const issue of discovery.issues) {
        this.addDiagnostic('api-access', issue.message, 'warning', `discover-${issue.branch}`);
      }
      if (!discovery.ok) {
        return this.fatal(
          'api-unavailable',
          discovery.reason === 'traversal-limit'
            ? 'SCORM API discovery reached its traversal limit.'
            : 'No valid SCORM 1.2 API was found in parent or opener ancestry.'
        );
      }
      this.api = discovery.api;
    }

    const initialized = this.booleanCall('initialize', 'LMSInitialize', '');
    if (!initialized.ok) return initialized;
    this.initialized = true;
    this.startedAt = this.clock.now();

    const launchValues = this.readLaunchValues();
    if (!launchValues.ok) return this.failInitializationAfterLmsInitialize(launchValues);
    const {
      learnerId,
      learnerName,
      entry,
      lessonMode,
      lessonStatus,
      location,
      resumeData,
      scoreRaw,
      scoreMin,
      scoreMax,
    } = launchValues.value;

    this.terminalStatusAtLaunch = isTerminalStatus(lessonStatus);
    this.verified = {
      location,
      resume: resumeData,
      values: {
        'cmi.core.lesson_location': location,
        'cmi.suspend_data': resumeData,
        'cmi.core.lesson_status': lessonStatus,
        'cmi.core.score.raw': scoreRaw,
        'cmi.core.score.min': scoreMin,
        'cmi.core.score.max': scoreMax,
        'cmi.core.session_time': '0000:00:00',
        'cmi.core.exit': '',
      },
    };
    let effectiveStatus = lessonStatus;
    if (isUninitializedStatus(effectiveStatus)) {
      const setStatus = this.setValue('initialize', 'cmi.core.lesson_status', 'incomplete');
      if (!setStatus.ok) return this.failInitializationAfterLmsInitialize(setStatus);
      const commit = this.commit('initialize');
      if (!commit.ok) return this.failInitializationAfterLmsInitialize(commit);
      effectiveStatus = 'incomplete';
      this.verified.values['cmi.core.lesson_status'] = effectiveStatus;
    }

    return hostSuccess({
      ...(learnerId ? { learnerId } : {}),
      ...(learnerName ? { learnerName } : {}),
      entry: normalizeEntry(entry),
      ...(lessonMode ? { lessonMode } : {}),
      ...(effectiveStatus ? { lessonStatus: effectiveStatus } : {}),
      ...(location ? { location } : {}),
      ...(resumeData ? { resumeData } : {}),
    });
  }

  checkpoint(update: LearningCheckpoint): HostResult<void> {
    return this.persistCheckpoint('checkpoint', update, []);
  }

  suspend(update: LearningCheckpoint): HostResult<void> {
    const sessionTime = this.sessionTime(update.elapsedMs);
    if (!sessionTime.ok) return sessionTime;
    return this.persistCheckpoint('suspend', update, [
      ['cmi.core.session_time', sessionTime.value],
      ['cmi.core.exit', 'suspend'],
    ]);
  }

  complete(update: LearningCompletion): HostResult<void> {
    const sessionTime = this.sessionTime(update.elapsedMs);
    if (!sessionTime.ok) return sessionTime;
    const writes: Array<readonly [string, string]> = [
      ...(!this.terminalStatusAtLaunch
        ? ([['cmi.core.lesson_status', update.status]] as const)
        : []),
      ['cmi.core.session_time', sessionTime.value],
      ['cmi.core.exit', ''],
    ];
    if (update.score) {
      if (!validProjectedScore(update.score)) {
        return this.recoverable(
          'invalid-score',
          'Completion score must be finite and within 0-100.'
        );
      }
      writes.push(
        ['cmi.core.score.raw', formatNumber(update.score.raw)],
        ['cmi.core.score.min', '0'],
        ['cmi.core.score.max', '100']
      );
    }
    return this.persistCheckpoint('complete', update, writes);
  }

  finish(reason: 'suspend' | 'complete' | 'exit' | 'error'): HostResult<void> {
    if (this.finishAttempted) return this.finishResult ?? hostSuccess(undefined);
    const usable = this.ensureUsable('finish');
    if (!usable.ok) return usable;
    this.finishAttempted = true;

    const semanticAlreadyCommitted =
      (reason === 'suspend' && this.lastSemanticCommit === 'suspend') ||
      (reason === 'complete' && this.lastSemanticCommit === 'complete');
    if (!semanticAlreadyCommitted) {
      const elapsedMs =
        this.startedAt === null ? 0 : Math.max(0, this.clock.now() - this.startedAt);
      const sessionTime = this.sessionTime(elapsedMs);
      if (!sessionTime.ok) return (this.finishResult = sessionTime);
      const exitValue = reason === 'suspend' ? 'suspend' : '';
      const timeWrite = this.setValue('finish', 'cmi.core.session_time', sessionTime.value);
      if (!timeWrite.ok) return (this.finishResult = timeWrite);
      const exitWrite = this.setValue('finish', 'cmi.core.exit', exitValue);
      if (!exitWrite.ok) return (this.finishResult = exitWrite);
      const committed = this.commit('finish');
      if (!committed.ok) return (this.finishResult = committed);
      this.verified.values['cmi.core.session_time'] = sessionTime.value;
      this.verified.values['cmi.core.exit'] = exitValue;
    }
    const finished = this.booleanCall('finish', 'LMSFinish', '');
    if (!finished.ok) return (this.finishResult = finished);
    this.finished = true;
    return (this.finishResult = hostSuccess(undefined));
  }

  diagnostics(): readonly HostDiagnostic[] {
    return this.diagnosticLog.slice();
  }

  private persistCheckpoint(
    operation: string,
    update: LearningCheckpoint,
    extraWrites: ReadonlyArray<readonly [string, string]>
  ): HostResult<void> {
    const usable = this.ensureUsable(operation);
    if (!usable.ok) return usable;
    if (this.indeterminate) {
      return this.recoverable(
        'host-indeterminate',
        'LMS state is indeterminate after a failed rollback.'
      );
    }
    const candidate = validateCheckpoint(update, this.verified.resume);
    if (!candidate.ok) return this.recoverable(candidate.code, candidate.message);
    const previous = this.verified;
    const writes: Array<readonly [string, string]> = [
      ['cmi.core.lesson_location', candidate.location],
      ['cmi.suspend_data', candidate.resume],
      ...extraWrites,
    ];
    for (const [element, value] of writes) {
      const result = this.setValue(operation, element, value);
      if (!result.ok) return this.rollback(operation, previous, result);
    }
    const committed = this.commit(operation);
    if (!committed.ok) return this.rollback(operation, previous, committed);
    this.verified = {
      ...candidate,
      values: { ...previous.values, ...Object.fromEntries(writes) },
    };
    this.lastSemanticCommit =
      operation === 'suspend' ? 'suspend' : operation === 'complete' ? 'complete' : 'checkpoint';
    return hostSuccess(undefined);
  }

  private rollback(
    operation: string,
    previous: VerifiedCheckpoint,
    original: HostResult<never>
  ): HostResult<never> {
    let restored: HostResult<void> = hostSuccess(undefined);
    for (const [element, value] of Object.entries(previous.values)) {
      const write = this.setValue(`${operation}-rollback`, element, value);
      if (!write.ok) {
        restored = write;
        break;
      }
    }
    const commit = restored.ok
      ? this.commit(`${operation}-rollback`)
      : hostFailure('rollback-skipped', 'Rollback writes failed.');
    if (!restored.ok || !commit.ok) {
      this.indeterminate = true;
      this.addDiagnostic(
        'host-indeterminate',
        'The checkpoint failed and the prior LMS values could not be restored.',
        'error',
        operation
      );
    }
    return original;
  }

  private failInitializationAfterLmsInitialize<T>(failure: HostResult<T>): HostResult<T> {
    if (failure.ok) return failure;
    this.initializationFailed = true;
    const finished = this.booleanCall('initialize-cleanup', 'LMSFinish', '');
    if (!finished.ok) {
      this.addDiagnostic(
        'initialize-cleanup-failed',
        'SCORM initialization failed after LMSInitialize and the cleanup LMSFinish also failed.',
        'error',
        'initialize'
      );
    } else {
      this.finished = true;
    }
    return failure;
  }

  private ensureUsable(operation: string): HostResult<void> {
    if (this.initializationFailed) {
      return this.refused(operation, 'The SCORM session failed during initialization.');
    }
    if (!this.initialized) return this.refused(operation, 'The SCORM session is not initialized.');
    if (this.finished) return this.refused(operation, 'The SCORM session has already finished.');
    return hostSuccess(undefined);
  }

  private sessionTime(elapsedMs: number): HostResult<string> {
    const value = serializeScorm12SessionTime(elapsedMs);
    return value === null
      ? this.recoverable(
          'invalid-session-time',
          'Elapsed session time must be a finite non-negative duration.'
        )
      : hostSuccess(value);
  }

  private readLaunchValues(): HostResult<{
    learnerId: string;
    learnerName: string;
    entry: string;
    lessonMode: string;
    lessonStatus: string;
    location: string;
    resumeData: string;
    scoreRaw: string;
    scoreMin: string;
    scoreMax: string;
  }> {
    const elements = [
      ['learnerId', 'cmi.core.student_id'],
      ['learnerName', 'cmi.core.student_name'],
      ['entry', 'cmi.core.entry'],
      ['lessonMode', 'cmi.core.lesson_mode'],
      ['lessonStatus', 'cmi.core.lesson_status'],
      ['location', 'cmi.core.lesson_location'],
      ['resumeData', 'cmi.suspend_data'],
      ['scoreRaw', 'cmi.core.score.raw'],
      ['scoreMin', 'cmi.core.score.min'],
      ['scoreMax', 'cmi.core.score.max'],
    ] as const;
    const values: Record<(typeof elements)[number][0], string> = {
      learnerId: '',
      learnerName: '',
      entry: '',
      lessonMode: '',
      lessonStatus: '',
      location: '',
      resumeData: '',
      scoreRaw: '',
      scoreMin: '',
      scoreMax: '',
    };
    for (const [key, element] of elements) {
      const result = this.getValue('initialize', element);
      if (!result.ok) return result;
      values[key] = result.value;
    }
    return hostSuccess(values);
  }

  private getValue(operation: string, element: string): HostResult<string> {
    const usable = this.api;
    if (!usable) return this.fatal('api-unavailable', 'The SCORM API is unavailable.');
    try {
      const value = usable.LMSGetValue.call(usable, element);
      const errorCode = String(usable.LMSGetLastError.call(usable));
      if (errorCode !== '0')
        return this.apiFailure(operation, `LMSGetValue(${element})`, errorCode);
      return hostSuccess(String(value));
    } catch (error) {
      return this.exceptionFailure(operation, `LMSGetValue(${element})`, error);
    }
  }

  private setValue(operation: string, element: string, value: string): HostResult<void> {
    return this.booleanCall(operation, 'LMSSetValue', element, value);
  }

  private commit(operation: string): HostResult<void> {
    return this.booleanCall(operation, 'LMSCommit', '');
  }

  private booleanCall(
    operation: string,
    method: 'LMSInitialize' | 'LMSFinish' | 'LMSSetValue' | 'LMSCommit',
    ...args: string[]
  ): HostResult<void> {
    const api = this.api;
    if (!api) return this.fatal('api-unavailable', 'The SCORM API is unavailable.');
    try {
      const fn = api[method] as (...parameters: string[]) => string;
      const result = fn.call(api, ...args);
      if (result === 'true') return hostSuccess(undefined);
      const errorCode = String(api.LMSGetLastError.call(api));
      return this.apiFailure(operation, method, errorCode);
    } catch (error) {
      return this.exceptionFailure(operation, method, error);
    }
  }

  private apiFailure(operation: string, call: string, errorCode: string): HostResult<never> {
    const api = this.api;
    let errorString = '';
    let diagnostic = '';
    if (api) {
      try {
        errorString = String(api.LMSGetErrorString.call(api, errorCode));
      } catch {
        errorString = 'LMSGetErrorString failed';
      }
      try {
        diagnostic = String(api.LMSGetDiagnostic.call(api, errorCode));
      } catch {
        diagnostic = 'LMSGetDiagnostic failed';
      }
    }
    const message = `${call} failed with SCORM error ${errorCode}${errorString ? ` (${errorString})` : ''}.`;
    this.diagnosticLog.push({
      code: 'scorm-operation-failed',
      message,
      severity: 'error',
      operation,
      lmsErrorCode: errorCode,
      ...(errorString ? { lmsErrorString: errorString } : {}),
      ...(diagnostic ? { lmsDiagnostic: diagnostic } : {}),
    });
    return hostFailure('scorm-operation-failed', message, operation !== 'initialize');
  }

  private exceptionFailure(operation: string, call: string, error: unknown): HostResult<never> {
    const detail = error instanceof Error ? error.message : String(error);
    const message = `${call} threw: ${detail}`;
    this.addDiagnostic('scorm-exception', message, 'error', operation);
    return hostFailure('scorm-exception', message, operation !== 'initialize');
  }

  private addDiagnostic(
    code: string,
    message: string,
    severity: HostDiagnostic['severity'],
    operation?: string
  ): void {
    this.diagnosticLog.push({ code, message, severity, ...(operation ? { operation } : {}) });
  }

  private refused(operation: string, message: string): HostResult<never> {
    this.addDiagnostic('invalid-lifecycle', message, 'error', operation);
    return hostFailure('invalid-lifecycle', message, false);
  }

  private fatal(code: string, message: string): HostResult<never> {
    this.addDiagnostic(code, message, 'error', 'initialize');
    return hostFailure(code, message, false);
  }

  private recoverable(code: string, message: string): HostResult<never> {
    this.addDiagnostic(code, message, 'error');
    return hostFailure(code, message, true);
  }
}

function validateCheckpoint(
  update: LearningCheckpoint,
  priorResume: string
): { ok: true; location: string; resume: string } | { ok: false; code: string; message: string } {
  if (!isAscii(update.location) || update.location.length > SCORM12_LOCATION_LIMIT) {
    return {
      ok: false,
      code: 'location-too-large',
      message: 'SCORM lesson location must be at most 255 ASCII characters.',
    };
  }
  const resume = update.resume ?? priorResume;
  if (!isAscii(resume) || resume.length > SCORM12_SUSPEND_DATA_LIMIT) {
    return {
      ok: false,
      code: 'resume-too-large',
      message:
        'The complete SCORM resume envelope exceeds 4,096 ASCII characters; the prior verified checkpoint was retained.',
    };
  }
  return { ok: true, location: update.location, resume };
}

function isAscii(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) > 0x7f) return false;
  }
  return true;
}

function validProjectedScore(score: LearningCompletion['score']): boolean {
  return Boolean(score) && Number.isFinite(score?.raw) && score!.raw >= 0 && score!.raw <= 100;
}

function formatNumber(value: number): string {
  return Object.is(value, -0) ? '0' : String(value);
}

function isUninitializedStatus(status: string): boolean {
  const normalized = status.trim().toLowerCase();
  return normalized === '' || normalized === 'not attempted' || normalized === 'unknown';
}

export function isTerminalStatus(status: string): boolean {
  const normalized = status.trim().toLowerCase();
  return normalized === 'passed' || normalized === 'failed' || normalized === 'completed';
}

function normalizeEntry(entry: string): HostLaunchContext['entry'] {
  return entry === 'ab-initio' || entry === 'resume' ? entry : 'unknown';
}

function browserWindow(): ScormWindowLike | undefined {
  return typeof window === 'undefined' ? undefined : (window as unknown as ScormWindowLike);
}
