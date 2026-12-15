import { zipSync, type Zippable } from 'fflate';
import { canonicalJson, jsonValue } from '@/lib/canonicalJson';
import { createIncrementalSha256 } from '@/lib/crypto/incrementalSha256';
import { validateScenario } from '@/lib/validateScenario';
import { prepareScenarioForEmission } from '@/lib/storage';
import { scenarioContentFingerprint } from '@/lib/learning/contentFingerprint';
import { getAsset } from '@/lib/assets/assetStore';
import { getStartNode, type Scenario } from '@/types/scenario';
import { createDeterministicZipMtime } from '@/lib/zipMtime';
import type { LearningPackageDescriptorV1 } from './types';
import { validateScormScorePolicy, type ScormScorePolicy } from './projection';
import { requireContentFingerprint, type ContentFingerprint } from './identifiers';
import { createScorm12Manifest } from './manifest';
import {
  assertUniqueSafePackagePaths,
  assertScorm12MemberSize,
  SCORM12_ASSET_MANIFEST_PATH,
  SCORM12_DESCRIPTOR_PATH,
  SCORM12_ENTRY_PATH,
  SCORM12_FONT_PATHS,
  SCORM12_LICENSE_PATH,
  SCORM12_MANIFEST_PATH,
  SCORM12_NOTICES_PATH,
  SCORM12_SCENARIO_PATH,
  sanitizeScorm12Filename,
} from './paths';
import {
  SCORM12_PACKAGE_LIMITS,
  validateScorm12ManifestStructure,
  validateScorm12PackageZip,
} from './packageValidation';
import { collectScorm12Assets, type PackageAssetManifestV1 } from './assetInventory';
import type { StrictAssetReadOptions } from './types';
import { inspectScenarioPackageClosure } from './packageClosure';

export interface Scorm12InputMember {
  path: string;
  bytes: Uint8Array | string;
  compression?: 'deflate' | 'store';
}

export interface Scorm12BuildResources {
  runtimeVersion: string;
  indexHtml: Uint8Array | string;
  runtime: readonly Scorm12InputMember[];
  license: Uint8Array | string;
  notices: Uint8Array | string;
  fonts: readonly Scorm12InputMember[];
}

export interface BuildScorm12PackageInput extends StrictAssetReadOptions, Scorm12BuildResources {
  scenario: Scenario;
  fingerprint: ContentFingerprint;
  scorePolicy: ScormScorePolicy;
}

export interface BuiltScorm12Package {
  filename: string;
  bytes: Uint8Array;
  sha256: ContentFingerprint;
  compressedBytes: number;
  expandedBytes: number;
  descriptor: LearningPackageDescriptorV1;
  assetManifest: PackageAssetManifestV1;
  members: readonly string[];
}

const textEncoder = new TextEncoder();

export async function buildScorm12PackageArchive(
  input: BuildScorm12PackageInput
): Promise<BuiltScorm12Package> {
  requireContentFingerprint(input.fingerprint);
  const scorePolicyProblem = validateScormScorePolicy(input.scorePolicy);
  if (scorePolicyProblem) throw new Error(scorePolicyProblem);
  const scenario = prepareScenarioForEmission(input.scenario);
  const canonicalFingerprint = await scenarioContentFingerprint(scenario);
  if (canonicalFingerprint !== input.fingerprint) {
    throw new Error('SCORM package fingerprint does not match the canonical Scenario.');
  }
  assertExportableScenario(scenario);
  const closureIssues = inspectScenarioPackageClosure(scenario);
  if (closureIssues.length > 0) {
    throw new Error(
      closureIssues.map((issue) => `${issue.nodeId} ${issue.field}: ${issue.message}`).join('\n')
    );
  }
  assertRuntimeMembers(input.runtime);
  assertFontMembers(input.fonts);

  const collected = await collectScorm12Assets(
    scenario,
    input.getAsset ?? getAsset,
    input.decodeRasterDimensions ? { decodeImageDimensions: input.decodeRasterDimensions } : {}
  );
  const assets = collected.assets;
  const assetManifest = collected.manifest;
  const descriptor = createLearningPackageDescriptor(
    scenario,
    input.fingerprint,
    input.runtimeVersion,
    input.scorePolicy
  );

  const members: Scorm12InputMember[] = [
    { path: SCORM12_ENTRY_PATH, bytes: input.indexHtml },
    { path: SCORM12_LICENSE_PATH, bytes: input.license },
    { path: SCORM12_NOTICES_PATH, bytes: input.notices },
    ...input.runtime,
    {
      path: SCORM12_DESCRIPTOR_PATH,
      bytes: deterministicJson(descriptor),
    },
    {
      path: SCORM12_SCENARIO_PATH,
      bytes: deterministicJson(jsonValue(scenario)),
    },
    {
      path: SCORM12_ASSET_MANIFEST_PATH,
      bytes: deterministicJson(assetManifest),
    },
    ...assets.map((asset) => ({
      path: asset.manifest.path,
      bytes: asset.bytes,
      compression: 'store' as const,
    })),
    ...input.fonts,
  ].sort((left, right) => left.path.localeCompare(right.path));
  assertUniqueSafePackagePaths(members.map((member) => member.path));
  assertPackageLimits(members);

  const manifest = createScorm12Manifest({
    fingerprint: input.fingerprint,
    title: scenario.meta.title,
    packageFiles: members.map((member) => member.path),
  });
  const manifestValidation = validateScorm12ManifestStructure(
    manifest,
    input.fingerprint,
    members.map((member) => member.path)
  );
  if (!manifestValidation.ok) {
    throw new Error(
      `Generated imsmanifest.xml failed validation: ${manifestValidation.errors.join('; ')}`
    );
  }
  const allMembers: Scorm12InputMember[] = [
    { path: SCORM12_MANIFEST_PATH, bytes: manifest },
    ...members,
  ].sort((left, right) => left.path.localeCompare(right.path));
  assertUniqueSafePackagePaths(allMembers.map((member) => member.path));

  let bytes: Uint8Array;
  try {
    bytes = zipSync(toZippable(allMembers));
  } catch (error) {
    throw new Error(
      `SCORM ZIP generation failed: ${error instanceof Error ? error.message : 'unknown error'}`
    );
  }
  if (bytes.length > SCORM12_PACKAGE_LIMITS.compressedBytes) {
    throw new Error('SCORM package exceeds the compressed byte limit.');
  }
  const finalValidation = validateScorm12PackageZip(bytes, input.fingerprint);
  if (!finalValidation.ok) {
    throw new Error(
      `Generated SCORM package failed validation: ${finalValidation.errors.join('; ')}`
    );
  }
  const sha256 = `sha256-${await hashBytes(bytes)}` as ContentFingerprint;
  return {
    filename: sanitizeScorm12Filename(scenario.meta.title),
    bytes,
    sha256,
    compressedBytes: bytes.length,
    expandedBytes: allMembers.reduce((sum, member) => sum + memberBytes(member).length, 0),
    descriptor,
    assetManifest,
    members: allMembers.map((member) => member.path),
  };
}

export function createLearningPackageDescriptor(
  scenario: Scenario,
  fingerprint: ContentFingerprint,
  runtimeVersion: string,
  scorePolicy: ScormScorePolicy
): LearningPackageDescriptorV1 {
  if (!runtimeVersion || runtimeVersion.length > 100)
    throw new Error('Runtime version is invalid.');
  return {
    format: 'cynario-learning-package/1',
    hostProfile: 'scorm-1.2',
    adapterVersion: 1,
    resumeCodecVersion: 1,
    runtime: { kind: 'cynario-player', version: runtimeVersion },
    content: {
      kind: 'scenario',
      id: scenario.id,
      version: scenario.version,
      title: scenario.meta.title,
      fingerprint,
      entry: SCORM12_SCENARIO_PATH,
    },
    assetsManifest: SCORM12_ASSET_MANIFEST_PATH,
    host: { scorePolicy },
  };
}

function assertExportableScenario(scenario: Scenario): void {
  const validation = validateScenario(scenario);
  if (!validation.ok) throw new Error(`Scenario is invalid: ${validation.errors.join('; ')}`);
  if (!scenario.id || !scenario.version || !scenario.meta?.title) {
    throw new Error('Scenario identity, version, and title are required.');
  }
  if (!getStartNode(scenario)) throw new Error('Scenario has no start Scene.');
}

function assertRuntimeMembers(runtime: readonly Scorm12InputMember[]): void {
  if (runtime.length === 0) throw new Error('SCORM package runtime build is empty.');
  for (const member of runtime) {
    if (!member.path.startsWith('runtime/')) {
      throw new Error(`Runtime build member must live below runtime/: ${member.path}`);
    }
  }
  if (!runtime.some((member) => /^runtime\/entry-[0-9a-f]+\.js$/.test(member.path))) {
    throw new Error('SCORM runtime build is missing its hashed entry module.');
  }
}

function assertFontMembers(fonts: readonly Scorm12InputMember[]): void {
  const actual = [...fonts].map((font) => font.path).sort();
  const expected = [...SCORM12_FONT_PATHS].sort();
  if (actual.length !== expected.length || actual.some((path, index) => path !== expected[index])) {
    throw new Error('SCORM package must include exactly the four locked font members.');
  }
}

function assertPackageLimits(members: readonly Scorm12InputMember[]): void {
  if (members.length + 1 > SCORM12_PACKAGE_LIMITS.members) {
    throw new Error('SCORM package exceeds the member limit.');
  }
  let expandedBytes = 0;
  for (const member of members) {
    const size = memberBytes(member).length;
    assertScorm12MemberSize(member.path, size);
    expandedBytes += size;
  }
  if (expandedBytes > SCORM12_PACKAGE_LIMITS.expandedBytes) {
    throw new Error('SCORM package exceeds the expanded byte limit.');
  }
}

function deterministicJson(value: unknown): string {
  return `${canonicalJson(value)}\n`;
}

function memberBytes(member: Scorm12InputMember): Uint8Array {
  return typeof member.bytes === 'string' ? textEncoder.encode(member.bytes) : member.bytes;
}

function toZippable(members: readonly Scorm12InputMember[]): Zippable {
  const files: Zippable = {};
  const mtime = createDeterministicZipMtime();
  for (const member of members) {
    files[member.path] = [
      memberBytes(member),
      { level: member.compression === 'store' ? 0 : 6, mtime },
    ];
  }
  return files;
}

async function hashBytes(bytes: Uint8Array): Promise<string> {
  const hasher = await createIncrementalSha256();
  hasher.update(bytes);
  return hasher.digestHex();
}
