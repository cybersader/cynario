import { getAsset } from '@/lib/assets/assetStore';
import { scenarioAssetDependencies } from '@/lib/assets/scenarioBundle';
import { scenarioContentFingerprint } from '@/lib/learning/contentFingerprint';
import { validateScenario } from '@/lib/validateScenario';
import { prepareScenarioForEmission } from '@/lib/storage';
import { getStartNode, type Scenario } from '@/types/scenario';
import { inspectScenarioPackageClosure } from './packageClosure';
import { collectScorm12Assets } from './assetInventory';
import { buildScorm12PackageArchive, type Scorm12BuildResources } from './package';
import type { ContentFingerprint } from './identifiers';
import type { ScormScorePolicy } from './projection';
import type { StrictAssetReadOptions } from './types';

export type { ScormScorePolicy } from './projection';
export type { Scorm12BuildResources } from './package';

/** Compatibility input used by the authoring sheet until build resources are wired in. */
export interface Scorm12ExportInput {
  scenario: Scenario;
  options: {
    scorePolicy: ScormScorePolicy;
    resumePolicy: 'bounded-exact';
    contentKind?: 'scenario';
  };
}

export interface Scorm12PreflightSummary {
  profile: 'SCORM 1.2';
  contentKind: 'scenario';
  sceneCount: number;
  modeCount: number;
  assetCount: number;
  assetBytes: number;
  resume: 'bounded-exact';
  disclosures: string[];
}

export type Scorm12LegacyPreflightResult =
  | { ok: true; summary: Scorm12PreflightSummary }
  | { ok: false; issues: Scorm12ExportIssue[] };

export type Scorm12PackageResult =
  | {
      ok: true;
      blob: Blob;
      filename: string;
      sha256: string;
      bytes: number;
      profile: 'SCORM 1.2';
      packageFormat: 'cynario-learning-package/1';
    }
  | { ok: false; issues: Scorm12ExportIssue[] };

export type Scorm12ExportContent = { kind: 'scenario'; scenario: Scenario } | Scenario;

export interface Scorm12ExportIssue {
  code: string;
  message: string;
  detail?: string;
  path?: string;
  nodeId?: string;
  field?: string;
}

export interface Scorm12ModeCount {
  label: string;
  count: number;
}

export interface Scorm12PreflightInput extends StrictAssetReadOptions {
  content: Scorm12ExportContent | { kind: string };
  scorePolicy: ScormScorePolicy;
}

export type Scorm12PreflightResult =
  | { ok: true; summary: Scorm12PreflightSummary }
  | { ok: false; issues: Scorm12ExportIssue[] };

export interface Scorm12DetailedPreflightResult {
  ok: boolean;
  contentKind: 'scenario';
  sceneCount: number;
  modes: Scorm12ModeCount[];
  assetCount: number;
  assetBytes: number;
  packageClosed: boolean;
  unsupportedDependencies: string[];
  errors: Scorm12ExportIssue[];
  fingerprint?: ContentFingerprint;
}

export interface Scorm12BuildInput extends Scorm12PreflightInput {
  preflight: Scorm12DetailedPreflightResult;
  resources: Scorm12BuildResources;
}

export interface Scorm12BuildResult {
  blob: Blob;
  filename: string;
  sha256: string;
  compressedBytes: number;
  versions: {
    packageFormat: 'cynario-learning-package/1';
    adapter: 1;
    resumeCodec: 1;
    runtime: string;
  };
}

function scenarioContent(content: Scorm12PreflightInput['content']): Scenario {
  if (!content || typeof content !== 'object') throw new Error('Learning content is missing.');
  if ('kind' in content) {
    if (content.kind !== 'scenario') {
      throw new Error(`Unsupported learning content kind: ${String(content.kind)}`);
    }
    if (!('scenario' in content))
      throw new Error('Scenario learning content is missing its Scenario.');
    return content.scenario as Scenario;
  }
  return content as Scenario;
}

function validateScorePolicy(policy: ScormScorePolicy): void {
  if (!policy || typeof policy !== 'object') throw new Error('An LMS score policy is required.');
  if (policy.kind === 'none' || policy.kind === 'percentage') return;
  if (policy.kind !== 'bounded-points') throw new Error('The LMS score policy is unsupported.');
  if (!Number.isFinite(policy.min) || !Number.isFinite(policy.max) || policy.min >= policy.max) {
    throw new Error('Bounded-points score policy requires finite min < max.');
  }
}

function modeInventory(scenario: Scenario): Scorm12ModeCount[] {
  const counts = new Map<string, number>();
  for (const node of scenario.nodes) {
    const label = node.data.sceneMode ?? 'decision';
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([label, count]) => ({ label, count }));
}

export function preflightScorm12Export(input: Scorm12ExportInput): Promise<Scorm12PreflightResult>;
// TypeScript overload signatures intentionally share the implementation name.
// eslint-disable-next-line no-redeclare
export function preflightScorm12Export(
  input: Scorm12PreflightInput
): Promise<Scorm12DetailedPreflightResult>;
// eslint-disable-next-line no-redeclare
export async function preflightScorm12Export(
  input: Scorm12ExportInput | Scorm12PreflightInput
): Promise<Scorm12PreflightResult | Scorm12DetailedPreflightResult> {
  const legacy = 'scenario' in input;
  const detailedInput: Scorm12PreflightInput = legacy
    ? {
        content: { kind: 'scenario', scenario: input.scenario },
        scorePolicy: input.options.scorePolicy,
      }
    : input;
  const errors: Scorm12ExportIssue[] = [];
  let scenario: Scenario;
  try {
    scenario = prepareScenarioForEmission(scenarioContent(detailedInput.content));
    validateScorePolicy(detailedInput.scorePolicy);
  } catch (error) {
    errors.push({
      code: 'invalid-export-input',
      message: error instanceof Error ? error.message : 'SCORM export input is invalid.',
    });
    if (legacy) return { ok: false, issues: errors };
    return {
      ok: false,
      contentKind: 'scenario',
      sceneCount: 0,
      modes: [],
      assetCount: 0,
      assetBytes: 0,
      packageClosed: false,
      unsupportedDependencies: [],
      errors,
    };
  }
  const validation = validateScenario(scenario);
  if (!validation.ok) {
    errors.push({
      code: 'invalid-scenario',
      message: 'Scenario validation failed.',
      detail: validation.errors.join('; '),
    });
  }
  if (!getStartNode(scenario))
    errors.push({ code: 'missing-start', message: 'Scenario has no start Scene.' });
  if (!scenario.meta?.title?.trim())
    errors.push({ code: 'missing-title', message: 'Scenario title is required.' });
  const closureIssues = inspectScenarioPackageClosure(scenario);
  const unsupportedDependencies = closureIssues.map(
    (issue) => `${issue.nodeId} ${issue.field}: ${issue.message}`
  );
  errors.push(
    ...closureIssues.map((issue) => ({
      code: 'package-not-closed',
      message: issue.message,
      path: `${issue.nodeId}.${issue.field}`,
    }))
  );

  const dependencies = scenarioAssetDependencies(scenario);
  const hashes = [...new Set(dependencies.map((dependency) => dependency.hash))].sort();
  let assetBytes = 0;
  try {
    const collected = await collectScorm12Assets(scenario, detailedInput.getAsset ?? getAsset, {
      ...(detailedInput.decodeRasterDimensions
        ? { decodeImageDimensions: detailedInput.decodeRasterDimensions }
        : {}),
    });
    assetBytes = collected.manifest.assets.reduce((sum, asset) => sum + asset.size, 0);
  } catch (error) {
    errors.push({
      code: 'invalid-asset',
      message:
        error instanceof Error ? error.message : 'A required package asset could not be verified.',
    });
  }
  let fingerprint: ContentFingerprint | undefined;
  try {
    fingerprint = (await scenarioContentFingerprint(scenario)) as ContentFingerprint;
  } catch (error) {
    errors.push({
      code: 'fingerprint-failed',
      message: error instanceof Error ? error.message : 'Scenario fingerprint generation failed.',
    });
  }
  const detailed: Scorm12DetailedPreflightResult = {
    ok: errors.length === 0,
    contentKind: 'scenario',
    sceneCount: scenario.nodes.length,
    modes: modeInventory(scenario),
    assetCount: hashes.length,
    assetBytes,
    packageClosed:
      closureIssues.length === 0 && errors.every((error) => error.code !== 'invalid-asset'),
    unsupportedDependencies,
    errors,
    ...(fingerprint ? { fingerprint } : {}),
  };
  if (!legacy) return detailed;
  if (!detailed.ok) return { ok: false, issues: detailed.errors };
  return {
    ok: true,
    summary: {
      profile: 'SCORM 1.2',
      contentKind: 'scenario',
      sceneCount: detailed.sceneCount,
      modeCount: detailed.modes.length,
      assetCount: detailed.assetCount,
      assetBytes: detailed.assetBytes,
      resume: 'bounded-exact',
      disclosures: [],
    },
  };
}

export function buildScorm12Package(input: Scorm12ExportInput): Promise<Scorm12PackageResult>;
// TypeScript overload signatures intentionally share the implementation name.
// eslint-disable-next-line no-redeclare
export function buildScorm12Package(input: Scorm12BuildInput): Promise<Scorm12BuildResult>;
// eslint-disable-next-line no-redeclare
export async function buildScorm12Package(
  input: Scorm12ExportInput | Scorm12BuildInput
): Promise<Scorm12PackageResult | Scorm12BuildResult> {
  if ('scenario' in input) {
    return {
      ok: false,
      issues: [
        {
          code: 'runtime-build-unavailable',
          message: 'The dedicated relative-base SCORM runtime build has not been supplied.',
        },
      ],
    };
  }
  if (!input.preflight.ok || !input.preflight.fingerprint) {
    throw new Error('SCORM package build requires a successful matching preflight.');
  }
  const scenario = prepareScenarioForEmission(scenarioContent(input.content));
  const currentFingerprint = (await scenarioContentFingerprint(scenario)) as ContentFingerprint;
  if (currentFingerprint !== input.preflight.fingerprint) {
    throw new Error('Scenario changed after SCORM preflight; run preflight again.');
  }
  validateScorePolicy(input.scorePolicy);
  const built = await buildScorm12PackageArchive({
    scenario,
    fingerprint: currentFingerprint,
    scorePolicy: input.scorePolicy,
    license: input.resources.license,
    notices: input.resources.notices,
    runtimeVersion: input.resources.runtimeVersion,
    indexHtml: input.resources.indexHtml,
    runtime: input.resources.runtime,
    fonts: input.resources.fonts,
    ...(input.getAsset ? { getAsset: input.getAsset } : {}),
    ...(input.decodeRasterDimensions
      ? { decodeRasterDimensions: input.decodeRasterDimensions }
      : {}),
  });
  return {
    blob: new Blob([built.bytes.slice()], { type: 'application/zip' }),
    filename: built.filename,
    sha256: built.sha256,
    compressedBytes: built.compressedBytes,
    versions: {
      packageFormat: 'cynario-learning-package/1',
      adapter: 1,
      resumeCodec: 1,
      runtime: input.resources.runtimeVersion,
    },
  };
}
