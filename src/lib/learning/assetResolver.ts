import { parseAssetRef } from '@/lib/assets/assetRef';
import { getAsset } from '@/lib/assets/assetStore';

export interface AssetExpectation {
  types?: readonly string[];
  maxBytes?: number;
}

export interface ResolvedAsset {
  hash: string;
  blob: Blob;
  url: string;
  type: string;
  size: number;
  revoke: () => void;
}

/** Injectable asset boundary shared by normal application and packaged players. */
export interface AssetResolver {
  resolve(ref: unknown, expected?: AssetExpectation): Promise<ResolvedAsset | null>;
  dispose?(): void;
}

function ownsObjectUrl(hash: string, blob: Blob): ResolvedAsset | null {
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return null;
  let url: string;
  try {
    url = URL.createObjectURL(blob);
  } catch {
    return null;
  }
  let revoked = false;
  return {
    hash,
    blob,
    url,
    type: blob.type,
    size: blob.size,
    revoke: () => {
      if (revoked) return;
      revoked = true;
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Best-effort release after the consuming media element is gone.
      }
    },
  };
}

export function assetMatchesExpectation(blob: Blob, expected?: AssetExpectation): boolean {
  if (expected?.maxBytes !== undefined && blob.size > expected.maxBytes) return false;
  if (expected?.types && !expected.types.includes(blob.type)) return false;
  return true;
}

/** Normal application adapter over the existing integrity-verified asset store. */
export function createApplicationAssetResolver(): AssetResolver {
  return {
    async resolve(ref, expected) {
      const parsed = parseAssetRef(ref);
      if (!parsed) return null;
      const blob = await getAsset(parsed.hash);
      if (!blob || !assetMatchesExpectation(blob, expected)) return null;
      return ownsObjectUrl(parsed.hash, blob);
    },
  };
}
