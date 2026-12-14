import type { PlayLog } from '@/lib/runtime/playLog';
import type { RuntimeResultSummary } from '@/lib/runtime/resultSummary';

export type HostResult<T> = { ok: true; value: T } | { ok: false; error: HostFailure };

export interface HostFailure {
  code: string;
  message: string;
  recoverable: boolean;
}

export interface HostDiagnostic {
  code: string;
  message: string;
  severity: 'warning' | 'error';
  operation?: string;
  lmsErrorCode?: string;
  lmsErrorString?: string;
  lmsDiagnostic?: string;
}

export interface HostLaunchContext {
  learnerId?: string;
  learnerName?: string;
  entry: 'ab-initio' | 'resume' | 'unknown';
  lessonMode?: string;
  lessonStatus?: string;
  location?: string;
  resumeData?: string;
}

export interface LearningCheckpoint {
  location: string;
  resume?: string;
  elapsedMs: number;
}

export interface LearningCompletion extends LearningCheckpoint {
  status: 'completed' | 'passed' | 'failed';
  score?: {
    raw: number;
    min: 0;
    max: 100;
  };
}

/** The Player's compact progress projection; the package shell owns host reporting. */
export interface LearningPlayerProgress {
  nodeId: string;
  title: string;
  percent: number;
  isComplete: boolean;
  elapsedMs: number;
  log: PlayLog;
}

/**
 * Semantic checkpoint emitted after route, input, Back, media-coverage, or
 * explicit suspend actions.
 *
 * `'media'` exists because watch coverage changes WITHOUT a navigation log
 * change, so waiting for the next route would leave a learner's playback
 * unreported across a suspend. It is emitted at bounded lifecycle moments
 * (accrued credit, pause/ended, Scene exit, satisfaction flip, suspend) and
 * never per frame or per tick.
 */
export interface LearningPlayerCheckpoint extends LearningPlayerProgress {
  reason: 'route' | 'input' | 'back' | 'media' | 'suspend';
  /**
   * Compact watch-coverage string for the resume envelope, or absent when the
   * run has no coverage. Soft per-attempt state: deliberately NOT part of the
   * replay-derived PlayLog, the audit sidecars, or any shared projection.
   */
  watch?: string;
}

/** Structural completion from the existing runtime/result-summary projection. */
export interface LearningPlayerCompletion extends LearningPlayerProgress {
  result: RuntimeResultSummary;
}

/** Minimal package-host callbacks. SCORM remains outside ScenarioPlayer. */
export interface LearningPlayerHost {
  onProgress?(update: LearningPlayerProgress): void | Promise<void>;
  onCheckpoint?(update: LearningPlayerCheckpoint): void | Promise<void>;
  onComplete?(update: LearningPlayerCompletion): void | Promise<void>;
  onTerminate?(reason: 'suspend' | 'complete' | 'exit' | 'error'): void | Promise<void>;
}

/** Host-neutral lifecycle boundary. Content runtimes never import LMS APIs directly. */
export interface LearningHostAdapter {
  initialize(): HostResult<HostLaunchContext>;
  checkpoint(update: LearningCheckpoint): HostResult<void>;
  suspend(update: LearningCheckpoint): HostResult<void>;
  complete(update: LearningCompletion): HostResult<void>;
  finish(reason: 'suspend' | 'complete' | 'exit' | 'error'): HostResult<void>;
  diagnostics(): readonly HostDiagnostic[];
}

export function hostSuccess<T>(value: T): HostResult<T> {
  return { ok: true, value };
}

export function hostFailure(code: string, message: string, recoverable = true): HostResult<never> {
  return { ok: false, error: { code, message, recoverable } };
}
