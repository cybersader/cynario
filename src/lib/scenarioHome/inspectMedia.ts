import {
  scenarioAssetDependencies,
  type ScenarioAssetDependency,
} from '@/lib/assets/scenarioBundle';
import { getAsset } from '@/lib/assets/assetStore';
import type { Scenario } from '@/types/scenario';

export interface LocalMediaDependency extends ScenarioAssetDependency {
  status: 'verified' | 'missing-or-unverified';
  label: 'Verified local media' | 'Missing or unverified local media';
  type: string | null;
  size: number | null;
}

export interface RemoteMediaDependency {
  nodeId: string;
  field: 'video.src' | 'video.poster' | 'image.src';
  status: 'remote-not-checked';
  label: 'Remote media, not checked';
  protocol: 'https:' | 'http:';
  host: string;
}

export interface ScenarioMediaInspection {
  status: 'none' | 'ready' | 'issues';
  local: LocalMediaDependency[];
  remote: RemoteMediaDependency[];
  verifiedLocalCount: number;
  missingOrUnverifiedCount: number;
  remoteCount: number;
  summary: string;
}

export interface InspectMediaOptions {
  /** Test seam; production always defaults to the integrity-verifying asset-store read. */
  getAsset?: typeof getAsset;
}

function remoteDependency(
  nodeId: string,
  field: RemoteMediaDependency['field'],
  value: unknown
): RemoteMediaDependency | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return {
      nodeId,
      field,
      status: 'remote-not-checked',
      label: 'Remote media, not checked',
      protocol: url.protocol,
      host: url.hostname,
    };
  } catch {
    return null;
  }
}

function remoteDependencies(scenario: Scenario): RemoteMediaDependency[] {
  const dependencies: RemoteMediaDependency[] = [];
  for (const node of scenario.nodes) {
    const image = remoteDependency(node.id, 'image.src', node.data.image?.src);
    if (image) dependencies.push(image);
    const video = remoteDependency(node.id, 'video.src', node.data.video?.src);
    if (video) dependencies.push(video);
    const poster = remoteDependency(node.id, 'video.poster', node.data.video?.poster);
    if (poster) dependencies.push(poster);
  }
  return dependencies;
}

/**
 * Inspect Scenario media without contacting remote providers. Content-addressed
 * local media is read only through getAsset(), which verifies its bytes against
 * the reference hash. A null read is deliberately reported as missing OR
 * unverified because this surface cannot honestly distinguish absence, storage
 * unavailability, and integrity failure after the store's fail-closed cleanup.
 */
export async function inspectMedia(
  scenario: Scenario,
  options: InspectMediaOptions = {}
): Promise<ScenarioMediaInspection> {
  const loadAsset = options.getAsset ?? getAsset;
  const dependencies = scenarioAssetDependencies(scenario);
  const byHash = new Map<string, Blob | null>();

  for (const { hash } of dependencies) {
    if (byHash.has(hash)) continue;
    try {
      byHash.set(hash, await loadAsset(hash));
    } catch {
      byHash.set(hash, null);
    }
  }

  const local: LocalMediaDependency[] = dependencies.map((dependency) => {
    const blob = byHash.get(dependency.hash) ?? null;
    return blob
      ? {
          ...dependency,
          status: 'verified',
          label: 'Verified local media',
          type: blob.type || null,
          size: blob.size,
        }
      : {
          ...dependency,
          status: 'missing-or-unverified',
          label: 'Missing or unverified local media',
          type: null,
          size: null,
        };
  });
  const remote = remoteDependencies(scenario);
  const verifiedLocalCount = local.filter((item) => item.status === 'verified').length;
  const missingOrUnverifiedCount = local.length - verifiedLocalCount;
  const remoteCount = remote.length;
  const status =
    local.length === 0 && remote.length === 0
      ? 'none'
      : missingOrUnverifiedCount > 0
        ? 'issues'
        : 'ready';
  const parts: string[] = [];
  if (verifiedLocalCount > 0) parts.push(`${verifiedLocalCount} verified local`);
  if (missingOrUnverifiedCount > 0) {
    parts.push(`${missingOrUnverifiedCount} missing or unverified`);
  }
  if (remoteCount > 0) parts.push(`${remoteCount} remote, not checked`);

  return {
    status,
    local,
    remote,
    verifiedLocalCount,
    missingOrUnverifiedCount,
    remoteCount,
    summary: parts.length > 0 ? parts.join(', ') : 'No media dependencies',
  };
}
