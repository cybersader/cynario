import type {
  ContentType,
  EdgeData,
  NodeData,
  NodeType,
  Output,
  Position,
  Scenario,
  ScenarioNode,
  VisualPreset,
} from './scenario';
import type { TransactionOperation } from './operations';
import type { CurrentSchemaVersion } from './schemaVersion';

export const SCENARIO_CHANGE_EXTENSION = '.cynario-change' as const;
export const SCENARIO_CHANGE_FORMAT = 'cynario-scenario-change/1' as const;

export const SUPPORTED_SCENARIO_CHANGE_OPERATIONS = [
  'scene.add',
  'scene.update',
  'output.add',
  'path.connect',
] as const;

export type SupportedScenarioChangeOperation =
  (typeof SUPPORTED_SCENARIO_CHANGE_OPERATIONS)[number];

/**
 * External correlation ID only. The compiler must discard it and derive every
 * trusted internal operation ID, timestamp, actor stamp, sequence, and inverse.
 */
export type ScenarioChangeOperationId = string;

export interface ScenarioChangeTarget {
  scenarioId: string;
  schemaVersion: CurrentSchemaVersion;
  baseFingerprint: string;
}

export type ScenarioChangeNewOutput = Output;

export type ScenarioChangeNewScene = Omit<ScenarioNode, 'data'> & {
  data: Omit<NodeData, 'outputs' | 'choices' | 'presentation' | 'backPolicy' | 'video'> & {
    outputs: ScenarioChangeNewOutput[];
    choices?: never;
    /** Frozen v1 safe format: authored presentation is deliberately read-only. */
    presentation?: never;
    /**
     * Navigation policy, not Scene content. A change-set may describe a Scene;
     * it may not decide whether a learner is allowed to leave one backwards.
     */
    backPolicy?: never;
    /**
     * Video source and trim window stay describable, but the completion gate is
     * policy on the same footing as `backPolicy` and stays author-only.
     */
    video?: Omit<NonNullable<NodeData['video']>, 'requireWatch'> & { requireWatch?: never };
  };
};

export interface ScenarioChangeSceneUpdateSet {
  type?: NodeType;
  position?: Position;
  title?: string;
  content?: string;
  contentType?: ContentType;
  sceneMode?: NonNullable<NodeData['sceneMode']>;
  visualPreset?: VisualPreset;
  perspectiveContext?: string | null;
  presenterNotes?: string | null;
  aiGuidance?: string | null;
}

export interface ScenarioChangePath {
  id: string;
  fromSceneId: string;
  outputId: string;
  toSceneId: string;
  data?: EdgeData;
}

export interface ScenarioChangeSceneAdd {
  operationId: ScenarioChangeOperationId;
  op: 'scene.add';
  scene: ScenarioChangeNewScene;
}

export interface ScenarioChangeSceneUpdate {
  operationId: ScenarioChangeOperationId;
  op: 'scene.update';
  sceneId: string;
  set: ScenarioChangeSceneUpdateSet;
}

export interface ScenarioChangeOutputAdd {
  operationId: ScenarioChangeOperationId;
  op: 'output.add';
  sceneId: string;
  output: ScenarioChangeNewOutput;
}

export interface ScenarioChangePathConnect {
  operationId: ScenarioChangeOperationId;
  op: 'path.connect';
  path: ScenarioChangePath;
}

/** Intent-only wire operations. These are never trusted internal Operation payloads. */
export type ScenarioChangeOperation =
  | ScenarioChangeSceneAdd
  | ScenarioChangeSceneUpdate
  | ScenarioChangeOutputAdd
  | ScenarioChangePathConnect;

export interface ScenarioChangeSetV1 {
  format: typeof SCENARIO_CHANGE_FORMAT;
  changeId: string;
  batchId: string;
  sequence: number;
  dependsOn: string[];
  created: string;
  summary: string;
  target: ScenarioChangeTarget;
  operations: ScenarioChangeOperation[];
}

export interface ScenarioChangeTextInput {
  name: string;
  text: string;
}

export interface ScenarioChangeReadableFile {
  name: string;
  size: number;
  text(): Promise<string>;
}

export interface ParsedScenarioChangeFile {
  name: string;
  inputIndex: number;
  rawTextLength: number;
  change: ScenarioChangeSetV1;
  transitiveDependencies: readonly string[];
}

export interface ParsedScenarioChangeBatch {
  format: typeof SCENARIO_CHANGE_FORMAT;
  batchId: string;
  target: ScenarioChangeTarget;
  files: readonly ParsedScenarioChangeFile[];
  operationCount: number;
  rawTextLength: number;
}

export type ScenarioChangeParseFailureCode =
  | 'empty-batch'
  | 'too-many-files'
  | 'batch-too-large'
  | 'file-read-failed'
  | 'invalid-json'
  | 'unsupported-operation'
  | 'invalid-contract'
  | 'invalid-timestamp'
  | 'duplicate-change-id'
  | 'duplicate-sequence'
  | 'duplicate-operation-id'
  | 'duplicate-entity-id'
  | 'entity-kind-mismatch'
  | 'batch-metadata-mismatch'
  | 'self-dependency'
  | 'missing-dependency'
  | 'cyclic-dependency'
  | 'dependency-order-conflict'
  | 'undeclared-cross-file-reference';

export interface ScenarioChangeParseFailure {
  ok: false;
  code: ScenarioChangeParseFailureCode;
  message: string;
  file?: string;
  path?: string;
}

export interface ScenarioChangeParseSuccess {
  ok: true;
  batch: ParsedScenarioChangeBatch;
}

export type ScenarioChangeParseResult = ScenarioChangeParseSuccess | ScenarioChangeParseFailure;

export type ScenarioChangePreflightInput =
  | ParsedScenarioChangeBatch
  | readonly ParsedScenarioChangeFile[];

export type ScenarioChangePreflightFailureCode =
  | 'empty-batch'
  | 'invalid-parsed-change'
  | 'batch-metadata-mismatch'
  | 'duplicate-change-id'
  | 'duplicate-sequence'
  | 'duplicate-operation-id'
  | 'self-dependency'
  | 'missing-dependency'
  | 'cyclic-dependency'
  | 'dependency-order-conflict'
  | 'undeclared-cross-file-reference'
  | 'target-scenario-mismatch'
  | 'target-schema-mismatch'
  | 'stale-base-fingerprint'
  | 'structural-id-collision'
  | 'missing-scene'
  | 'missing-output'
  | 'output-already-connected'
  | 'nothing-to-change'
  | 'ignored-operation'
  | 'current-schema-invalid'
  | 'scenario-validation-failed'
  | 'invalid-start';

export interface ScenarioChangePreflightFailure {
  ok: false;
  code: ScenarioChangePreflightFailureCode;
  message: string;
  /** Present on a stale target rejection, for an explicit review of this exact version. */
  currentFingerprint?: string;
  changeId?: string;
  operationId?: ScenarioChangeOperationId;
  path?: string;
  details?: readonly string[];
}

export interface OrderedScenarioChangeSummary {
  name: string;
  changeId: string;
  sequence: number;
  summary: string;
  operationCount: number;
}

export type ScenarioChangeSemanticWarningCode =
  | 'unconnected-output'
  | 'unreachable-scene'
  | 'reachable-ending-lost';

export interface ScenarioChangeSemanticWarning {
  code: ScenarioChangeSemanticWarningCode;
  message: string;
  sceneId: string;
  outputId?: string;
}

/** A scene.update whose requested values already match; skipped, not applied. */
export interface ScenarioChangeSkippedOperation {
  changeId: string;
  operationId: ScenarioChangeOperationId;
  sceneId: string;
  message: string;
}

export interface ScenarioChangeSemanticPreview {
  addedScenes: number;
  updatedScenes: number;
  addedOutputs: number;
  connectedPaths: number;
  reachableScenes: number;
  totalScenes: number;
  reachableEndings: number;
  unreachableScenes: number;
  lostReachableEndings: number;
  unconnectedOutputs: number;
  summaries: readonly string[];
  /** Operations skipped because the Scene already matches. */
  skipped: readonly ScenarioChangeSkippedOperation[];
  warnings: readonly ScenarioChangeSemanticWarning[];
}

export interface ScenarioChangePreflightSuccess {
  ok: true;
  /** The exact parsed wire batch retained for commit-time re-preflight. */
  batch: ParsedScenarioChangeBatch;
  /** Original target from the wire; never rewritten during a stale review. */
  target: ScenarioChangeTarget;
  /** Current content the person actually reviewed, pinned for commit-time checks. */
  reviewedBaseFingerprint: string;
  reviewedStaleTarget: boolean;
  orderedChanges: readonly OrderedScenarioChangeSummary[];
  transaction: TransactionOperation;
  resultScenario: Scenario;
  resultFingerprint: string;
  preview: ScenarioChangeSemanticPreview;
}

export type ScenarioChangePreflightResult =
  | ScenarioChangePreflightSuccess
  | ScenarioChangePreflightFailure;

export type ScenarioChangeCommitFailureCode =
  | 'no-open-scenario'
  | 'live-session-active'
  | 'history-busy'
  | 'target-scenario-mismatch'
  | 'stale-base-fingerprint'
  | 'invalid-preflight-result'
  | 'persistence-failed';

export interface ScenarioChangeCommitFailure {
  ok: false;
  code: ScenarioChangeCommitFailureCode;
  currentFingerprint?: string;
  message: string;
}

export interface ScenarioChangeCommitSuccess {
  ok: true;
  scenario: Scenario;
  resultFingerprint: string;
  transactionId: string;
}

export type ScenarioChangeCommitResult = ScenarioChangeCommitSuccess | ScenarioChangeCommitFailure;
