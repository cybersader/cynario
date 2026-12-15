import type { ImageRegionV2, ImageSceneConfig, Output, ScenarioNode } from '@/types/scenario';
import { getNodeOutputs } from '@/types/scenario';
import { parseAssetRef } from '@/lib/assets/assetRef';
import type { AssetResolver } from '@/lib/learning/assetResolver';
import { putAsset, type PutErr, type PutOk } from '@/lib/assets/assetStore';
import { coerceSpatialGeometry } from '@/lib/spatial/spatialGeometry';
import {
  MAX_PASSIVE_RASTER_BYTES,
  PASSIVE_RASTER_MIME_TYPES,
  inspectPassiveRaster,
  resolvePassiveRaster,
  type OwnedPassiveRasterObjectUrl,
} from '@/lib/assets/passiveRaster';

export type ResolvedImageScene = OwnedPassiveRasterObjectUrl;

export const MIN_IMAGE_REGION_SIZE = 0.03;

export function imageConfigFor(node: ScenarioNode | null | undefined): ImageSceneConfig | null {
  const raw = node?.data.image as unknown;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const image = raw as Record<string, unknown>;
  if (!Object.keys(image).every((key) => key === 'v' || key === 'src' || key === 'accessibility')) {
    return null;
  }
  if (image.v !== 1 || !parseAssetRef(image.src)) return null;
  const accessibility = image.accessibility;
  if (!accessibility || typeof accessibility !== 'object' || Array.isArray(accessibility))
    return null;
  const a11y = accessibility as Record<string, unknown>;
  if (a11y.kind === 'decorative' && Object.keys(a11y).every((key) => key === 'kind')) {
    return {
      v: 1,
      src: image.src as ImageSceneConfig['src'],
      accessibility: { kind: 'decorative' },
    };
  }
  if (
    a11y.kind === 'described' &&
    typeof a11y.description === 'string' &&
    a11y.description === a11y.description.trim() &&
    a11y.description.length > 0 &&
    a11y.description.length <= 1000 &&
    Object.keys(a11y).every((key) => key === 'kind' || key === 'description')
  ) {
    return {
      v: 1,
      src: image.src as ImageSceneConfig['src'],
      accessibility: { kind: 'described', description: a11y.description },
    };
  }
  return null;
}

export function imageRegionFor(output: Output | null | undefined): ImageRegionV2 | null {
  if (!output || (output.type ?? 'button') !== 'button') return null;
  const raw = output.presentations?.image as unknown;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const region = raw as Record<string, unknown>;
  if (!Object.keys(region).every((key) => key === 'v' || key === 'geometry')) return null;
  if (region.v !== 2) return null;
  const geometry = coerceSpatialGeometry(region.geometry, MIN_IMAGE_REGION_SIZE);
  return geometry ? { v: 2, geometry } : null;
}

export function imageRegionsFor(node: ScenarioNode | null | undefined): Map<string, ImageRegionV2> {
  const regions = new Map<string, ImageRegionV2>();
  if (!node) return regions;
  for (const output of getNodeOutputs(node)) {
    const region = imageRegionFor(output);
    if (region) regions.set(output.id, region);
  }
  return regions;
}

export async function putImageSceneRaster(blob: Blob): Promise<PutOk | PutErr> {
  const inspected = await inspectPassiveRaster(blob);
  if (!inspected.ok) return { error: inspected.error, code: 'invalid' };
  return putAsset(blob, { allow: PASSIVE_RASTER_MIME_TYPES, maxBytes: MAX_PASSIVE_RASTER_BYTES });
}

export async function resolveImageScene(
  config: ImageSceneConfig | unknown,
  assetResolver?: AssetResolver
): Promise<ResolvedImageScene | null> {
  const ref = (config as { src?: unknown } | null)?.src;
  if (!assetResolver) return resolvePassiveRaster(ref);
  return resolvePassiveRaster(ref, {
    getAssetFn: async () => {
      const resolved = await assetResolver.resolve(ref, {
        types: PASSIVE_RASTER_MIME_TYPES,
        maxBytes: MAX_PASSIVE_RASTER_BYTES,
      });
      if (!resolved) return null;
      // resolvePassiveRaster creates and owns the decoded object URL; release the
      // resolver's transport URL immediately and hand only its verified bytes on.
      resolved.revoke();
      return resolved.blob;
    },
  });
}
