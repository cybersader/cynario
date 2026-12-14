import type { Scorm12Api } from './api';

export type Scorm12ApiMethod =
  | 'LMSInitialize'
  | 'LMSFinish'
  | 'LMSGetValue'
  | 'LMSSetValue'
  | 'LMSCommit';

export interface Scorm12InjectedFailure {
  method: Scorm12ApiMethod;
  /** Optional element for GetValue/SetValue. */
  element?: string;
  /** One-based matching invocation. Defaults to the first match. */
  occurrence?: number;
  errorCode?: string;
  returnValue?: string;
  throwMessage?: string;
}

export interface Scorm12EmulatorOptions {
  values?: Record<string, string>;
  limits?: { lessonLocation?: number; suspendData?: number };
  failures?: readonly Scorm12InjectedFailure[];
}

export interface Scorm12Call {
  method: Scorm12ApiMethod | 'LMSGetLastError' | 'LMSGetErrorString' | 'LMSGetDiagnostic';
  args: readonly string[];
}

const ERROR_STRINGS: Record<string, string> = {
  '0': 'No error',
  '101': 'General exception',
  '201': 'Invalid argument error',
  '301': 'Not initialized',
  '401': 'Not implemented error',
  '403': 'Element is read only',
  '405': 'Incorrect data type',
};

const READ_ONLY = new Set([
  'cmi.core.student_id',
  'cmi.core.student_name',
  'cmi.core.entry',
  'cmi.core.lesson_mode',
]);

/** Deterministic in-process SCORM host for unit tests and browser harnesses. */
export class Scorm12HostEmulator implements Scorm12Api {
  private readonly committed: Record<string, string>;
  private working: Record<string, string>;
  private readonly locationLimit: number;
  private readonly suspendLimit: number;
  private readonly failures: readonly Scorm12InjectedFailure[];
  private readonly failureMatches = new Map<number, number>();
  private lastError = '0';
  private initialized = false;
  private finished = false;
  readonly calls: Scorm12Call[] = [];

  constructor(options: Scorm12EmulatorOptions = {}) {
    this.committed = {
      'cmi.core.student_id': '',
      'cmi.core.student_name': '',
      'cmi.core.entry': '',
      'cmi.core.lesson_mode': 'normal',
      'cmi.core.lesson_status': 'not attempted',
      'cmi.core.lesson_location': '',
      'cmi.suspend_data': '',
      'cmi.core.score.raw': '',
      'cmi.core.score.min': '',
      'cmi.core.score.max': '',
      'cmi.core.session_time': '',
      'cmi.core.exit': '',
      ...options.values,
    };
    this.working = { ...this.committed };
    this.locationLimit = options.limits?.lessonLocation ?? 255;
    this.suspendLimit = options.limits?.suspendData ?? 4096;
    this.failures = options.failures ?? [];
  }

  LMSInitialize(parameter: string): string {
    this.record('LMSInitialize', parameter);
    const failure = this.injected('LMSInitialize');
    if (failure) return failure;
    if (parameter !== '') return this.fail('201');
    if (this.initialized || this.finished) return this.fail('101');
    this.initialized = true;
    this.lastError = '0';
    return 'true';
  }

  LMSFinish(parameter: string): string {
    this.record('LMSFinish', parameter);
    const failure = this.injected('LMSFinish');
    if (failure) return failure;
    if (!this.initialized || this.finished) return this.fail('301');
    if (parameter !== '') return this.fail('201');
    this.finished = true;
    this.initialized = false;
    this.lastError = '0';
    return 'true';
  }

  LMSGetValue(element: string): string {
    this.record('LMSGetValue', element);
    const failure = this.injected('LMSGetValue', element);
    if (failure) return failure;
    if (!this.initialized || this.finished) return this.failValue('301');
    if (!(element in this.working)) return this.failValue('401');
    this.lastError = '0';
    return this.working[element];
  }

  LMSSetValue(element: string, value: string): string {
    this.record('LMSSetValue', element, value);
    const failure = this.injected('LMSSetValue', element);
    if (failure) return failure;
    if (!this.initialized || this.finished) return this.fail('301');
    if (!(element in this.working)) return this.fail('401');
    if (READ_ONLY.has(element)) return this.fail('403');
    if (element === 'cmi.core.lesson_location' && !withinAsciiLimit(value, this.locationLimit)) {
      return this.fail('405');
    }
    if (element === 'cmi.suspend_data' && !withinAsciiLimit(value, this.suspendLimit)) {
      return this.fail('405');
    }
    this.working[element] = value;
    this.lastError = '0';
    return 'true';
  }

  LMSCommit(parameter: string): string {
    this.record('LMSCommit', parameter);
    const failure = this.injected('LMSCommit');
    if (failure) return failure;
    if (!this.initialized || this.finished) return this.fail('301');
    if (parameter !== '') return this.fail('201');
    Object.assign(this.committed, this.working);
    this.lastError = '0';
    return 'true';
  }

  LMSGetLastError(): string {
    this.calls.push({ method: 'LMSGetLastError', args: [] });
    return this.lastError;
  }

  LMSGetErrorString(errorCode: string): string {
    this.calls.push({ method: 'LMSGetErrorString', args: [errorCode] });
    return ERROR_STRINGS[errorCode] ?? 'Unknown error';
  }

  LMSGetDiagnostic(errorCode: string): string {
    this.calls.push({ method: 'LMSGetDiagnostic', args: [errorCode] });
    return `SCORM emulator diagnostic ${errorCode}`;
  }

  /** Values made durable by the most recent successful commit. */
  committedValues(): Readonly<Record<string, string>> {
    return { ...this.committed };
  }

  /** Clear trace/failure occurrence counters without changing LMS state. */
  resetTrace(): void {
    this.calls.length = 0;
    this.failureMatches.clear();
  }

  private record(method: Scorm12ApiMethod, ...args: string[]): void {
    this.calls.push({ method, args });
  }

  private injected(method: Scorm12ApiMethod, element?: string): string | null {
    for (let index = 0; index < this.failures.length; index += 1) {
      const rule = this.failures[index];
      if (rule.method !== method || (rule.element !== undefined && rule.element !== element))
        continue;
      const matched = (this.failureMatches.get(index) ?? 0) + 1;
      this.failureMatches.set(index, matched);
      if (matched !== (rule.occurrence ?? 1)) continue;
      this.lastError = rule.errorCode ?? '101';
      if (rule.throwMessage) throw new Error(rule.throwMessage);
      return rule.returnValue ?? 'false';
    }
    return null;
  }

  private fail(errorCode: string): string {
    this.lastError = errorCode;
    return 'false';
  }

  private failValue(errorCode: string): string {
    this.lastError = errorCode;
    return '';
  }
}

function withinAsciiLimit(value: string, limit: number): boolean {
  if (value.length > limit) return false;
  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) > 0x7f) return false;
  }
  return true;
}
