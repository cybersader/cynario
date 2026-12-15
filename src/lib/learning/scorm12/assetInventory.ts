import type { Scenario } from '@/types/scenario';
import {
  checkMimeAllowed,
  checkSizeAllowed,
  DEFAULT_VIDEO_MAX_BYTES,
  hashBlob,
} from '@/lib/assets/assetRef';
import {
  scenarioAssetDependencies,
  type ScenarioAssetDependency,
} from '@/lib/assets/scenarioBundle';
import {
  MAX_PASSIVE_RASTER_BYTES,
  PASSIVE_RASTER_MIME_TYPES,
  validatePassiveRasterBlob,
  type DecodedRasterDimensions,
} from '@/lib/assets/passiveRaster';
import { packageAssetPath } from './paths';

export interface PackageAssetUse {
  contentId: string;
  nodeId: string;
  field: ScenarioAssetDependency['field'];
}

export interface PackageAssetManifestEntry {
  hash: string;
  path: `content/assets/${string}`;
  type: string;
  size: number;
  sha256: string;
  uses: PackageAssetUse[];
}

export interface PackageAssetManifestV1 {
  format: 'cynario-assets/1';
  assets: PackageAssetManifestEntry[];
}

export interface CollectedPackageAsset {
  manifest: PackageAssetManifestEntry;
  bytes: Uint8Array;
}

export type Scorm12AssetReader = (hash: string) => Promise<Blob | null>;

const PASSIVE_FIELDS = new Set<ScenarioAssetDependency['field']>([
  'meta.cover.image',
  'video.poster',
  'image.src',
]);

export async function collectScorm12Assets(
  scenario: Scenario,
  readAsset: Scorm12AssetReader,
  options: {
    decodeImageDimensions?: (url: string, blob: Blob) => Promise<DecodedRasterDimensions | null>;
  } = {}
): Promise<{ manifest: PackageAssetManifestV1; assets: CollectedPackageAsset[] }> {
  const dependencies = scenarioAssetDependencies(scenario);
  const grouped = new Map<string, ScenarioAssetDependency[]>();
  for (const dependency of dependencies) {
    const current = grouped.get(dependency.hash) ?? [];
    current.push(dependency);
    grouped.set(dependency.hash, current);
  }

  const assets: CollectedPackageAsset[] = [];
  for (const hash of [...grouped.keys()].sort()) {
    const uses = grouped.get(hash) ?? [];
    const blob = await readAsset(hash);
    if (!blob)
      throw new Error(`Required local asset is missing or failed integrity verification: ${hash}`);
    // Share the local upload/ordinary ZIP video policy; other media keep their caps.
    const sizeError = checkSizeAllowed(
      blob.size,
      blob.type.toLowerCase().startsWith('video/') ? DEFAULT_VIDEO_MAX_BYTES : undefined
    );
    if (sizeError) throw new Error(`Asset ${hash}: ${sizeError}`);
    const mimeError = checkMimeAllowed(blob.type);
    if (mimeError) throw new Error(`Asset ${hash}: ${mimeError}`);
    const actualHash = await hashBlob(blob);
    if (actualHash !== hash) throw new Error(`Asset ${hash} does not match its declared SHA-256.`);
    if (uses.some((use) => PASSIVE_FIELDS.has(use.field))) {
      if (
        !PASSIVE_RASTER_MIME_TYPES.includes(blob.type as (typeof PASSIVE_RASTER_MIME_TYPES)[number])
      ) {
        throw new Error(`Asset ${hash} must be a supported passive raster image.`);
      }
      const decoded = await validatePassiveRasterBlob(blob, {
        ...(options.decodeImageDimensions
          ? { decodeDimensions: options.decodeImageDimensions }
          : {}),
        inspectOptions: { maxBytes: MAX_PASSIVE_RASTER_BYTES },
      });
      if (!decoded) throw new Error(`Asset ${hash} failed passive raster validation.`);
    }
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const manifest: PackageAssetManifestEntry = {
      hash,
      path: packageAssetPath(hash),
      type: blob.type.toLowerCase(),
      size: bytes.length,
      sha256: hash,
      uses: uses
        .map((use) => ({ contentId: scenario.id, nodeId: use.nodeId, field: use.field }))
        .sort((left, right) =>
          `${left.nodeId}\0${left.field}`.localeCompare(`${right.nodeId}\0${right.field}`)
        ),
    };
    assets.push({ manifest, bytes });
  }

  return {
    manifest: { format: 'cynario-assets/1', assets: assets.map((asset) => asset.manifest) },
    assets,
  };
}
