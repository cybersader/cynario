import type { Scenario } from '@/types/scenario';
import { validateScenario } from '@/lib/validateScenario';
import { prepareScenarioForEmission } from '@/lib/storage';
import { scenarioAssetDependencies } from '@/lib/assets/scenarioBundle';
import type { LearningContent } from '@/lib/learning/contentKinds';
import { scenarioContentFingerprint } from '@/lib/learning/contentFingerprint';
import { validateScormScorePolicy } from './projection';
import type { LearningPackageDescriptorV1, PackageAssetManifestV1 } from './types';

export interface LoadedScorm12ScenarioPackage {
  descriptor: LearningPackageDescriptorV1;
  scenario: Scenario;
  assets: PackageAssetManifestV1;
}

export async function loadScorm12ScenarioPackage(
  fetcher: typeof globalThis.fetch = globalThis.fetch.bind(globalThis)
): Promise<LoadedScorm12ScenarioPackage> {
  const descriptor = await fetchJson<LearningPackageDescriptorV1>('content/package.json', fetcher);
  assertDescriptor(descriptor);
  assertScenarioContent(descriptor.content);

  const [receipt, assets] = await Promise.all([
    fetchJson<Scenario>(descriptor.content.entry, fetcher),
    fetchJson<PackageAssetManifestV1>(descriptor.assetsManifest, fetcher),
  ]);
  const validation = validateScenario(receipt);
  if (!validation.ok) throw new Error(`Invalid packaged Scenario: ${validation.errors.join('; ')}`);
  if (
    receipt.id !== descriptor.content.id ||
    receipt.version !== descriptor.content.version ||
    receipt.meta.title !== descriptor.content.title
  ) {
    throw new Error('Packaged Scenario identity does not match the package descriptor.');
  }
  if ((await scenarioContentFingerprint(receipt)) !== descriptor.content.fingerprint) {
    throw new Error('Packaged Scenario fingerprint does not match the package descriptor.');
  }
  const scenario = prepareScenarioForEmission(receipt);
  assertAssets(assets, scenario, new Set(scenario.nodes.map((node) => node.id)));
  return { descriptor, scenario, assets };
}

async function fetchJson<T>(path: string, fetcher: typeof globalThis.fetch): Promise<T> {
  const response = await fetcher(path);
  if (!response.ok) throw new Error(`Could not load ${path} (${response.status}).`);
  try {
    return (await response.json()) as T;
  } catch {
    throw new Error(`Could not parse ${path} as JSON.`);
  }
}

function assertDescriptor(value: LearningPackageDescriptorV1): void {
  if (
    !value ||
    value.format !== 'cynario-learning-package/1' ||
    value.hostProfile !== 'scorm-1.2' ||
    value.adapterVersion !== 1 ||
    value.resumeCodecVersion !== 1 ||
    value.runtime?.kind !== 'cynario-player' ||
    typeof value.runtime.version !== 'string' ||
    value.runtime.version.length === 0 ||
    value.assetsManifest !== 'content/asset-manifest.json' ||
    !value.host ||
    !value.host.scorePolicy ||
    typeof value.host.scorePolicy !== 'object' ||
    !('kind' in value.host.scorePolicy) ||
    validateScormScorePolicy(value.host.scorePolicy) !== null ||
    !value.content ||
    typeof (value.content as { kind?: unknown }).kind !== 'string'
  ) {
    throw new Error('Missing or invalid package descriptor.');
  }
}

function assertScenarioContent(
  content: LearningContent | { kind: string }
): asserts content is LearningContent {
  if (content.kind !== 'scenario') {
    throw new Error(`Unsupported learning content kind: ${content.kind}`);
  }
  const scenario = content as LearningContent;
  if (
    !scenario.id ||
    !scenario.version ||
    !scenario.title ||
    !/^sha256-[0-9a-f]{64}$/.test(scenario.fingerprint) ||
    scenario.entry !== 'content/scenario.json'
  ) {
    throw new Error('Invalid Scenario content descriptor.');
  }
}

const ASSET_FIELDS = new Set(['meta.cover.image', 'video.src', 'video.poster', 'image.src']);

function assertAssets(
  value: PackageAssetManifestV1,
  scenario: Scenario,
  nodeIds: ReadonlySet<string>
): void {
  const contentId = scenario.id;
  if (!value || value.format !== 'cynario-assets/1' || !Array.isArray(value.assets)) {
    throw new Error('Invalid asset manifest.');
  }
  const hashes = new Set<string>();
  for (const asset of value.assets) {
    if (
      !/^[0-9a-f]{64}$/.test(asset.hash) ||
      asset.sha256 !== asset.hash ||
      asset.path !== `content/assets/${asset.hash}` ||
      typeof asset.type !== 'string' ||
      asset.type.length === 0 ||
      asset.type !== asset.type.toLowerCase() ||
      !Number.isSafeInteger(asset.size) ||
      asset.size <= 0 ||
      !Array.isArray(asset.uses) ||
      asset.uses.length === 0 ||
      asset.uses.some(
        (use) =>
          !use ||
          use.contentId !== contentId ||
          typeof use.nodeId !== 'string' ||
          !ASSET_FIELDS.has(use.field) ||
          (use.field === 'meta.cover.image' ? use.nodeId !== contentId : !nodeIds.has(use.nodeId))
      ) ||
      hashes.has(asset.hash)
    ) {
      throw new Error('Invalid asset manifest.');
    }
    hashes.add(asset.hash);
  }

  const required = scenarioAssetDependencies(scenario);
  const expectedUses = new Map<string, Set<string>>();
  for (const dependency of required) {
    const uses = expectedUses.get(dependency.hash) ?? new Set<string>();
    uses.add(`${dependency.nodeId}\0${dependency.field}`);
    expectedUses.set(dependency.hash, uses);
  }
  if (hashes.size !== expectedUses.size) throw new Error('Invalid asset manifest.');
  for (const asset of value.assets) {
    const expected = expectedUses.get(asset.hash);
    const actual = new Set(asset.uses.map((use) => `${use.nodeId}\0${use.field}`));
    if (
      !expected ||
      actual.size !== expected.size ||
      [...actual].some((use) => !expected.has(use))
    ) {
      throw new Error('Invalid asset manifest.');
    }
  }
}
