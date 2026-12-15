import { hashBlob, parseAssetRef } from '@/lib/assets/assetRef';
import {
  assetMatchesExpectation,
  type AssetResolver,
  type ResolvedAsset,
} from '@/lib/learning/assetResolver';
import type { PackageAssetManifestV1 } from './types';

export interface PackageAssetResolverOptions {
  baseUrl?: string | URL;
  fetch?: typeof globalThis.fetch;
}

/** Closed, package-relative resolver for content-addressed SCORM assets. */
export function createScorm12PackageAssetResolver(
  manifest: PackageAssetManifestV1,
  options: PackageAssetResolverOptions = {}
): AssetResolver {
  const fallbackBase = typeof document === 'undefined' ? 'http://localhost/' : document.baseURI;
  const baseUrl = new URL(options.baseUrl ?? fallbackBase);
  const fetcher = options.fetch ?? globalThis.fetch.bind(globalThis);
  const entries = new Map(manifest.assets.map((asset) => [asset.hash, asset]));
  const blobCache = new Map<string, Promise<Blob | null>>();
  const owned = new Set<ResolvedAsset>();

  return {
    resolve(ref, expected) {
      const parsed = parseAssetRef(ref);
      if (!parsed) return Promise.resolve(null);
      const entry = entries.get(parsed.hash);
      if (
        !entry ||
        entry.sha256 !== parsed.hash ||
        entry.path !== `content/assets/${parsed.hash}`
      ) {
        return Promise.resolve(null);
      }
      let pending = blobCache.get(parsed.hash);
      if (!pending) {
        pending = loadBlob(entry, baseUrl, fetcher);
        blobCache.set(parsed.hash, pending);
      }
      return pending.then((blob) => {
        if (!blob || !assetMatchesExpectation(blob, expected)) return null;
        return createOwnedAsset(entry, blob, owned);
      });
    },
    dispose() {
      for (const asset of [...owned]) asset.revoke();
      owned.clear();
      blobCache.clear();
    },
  };
}

async function loadBlob(
  entry: PackageAssetManifestV1['assets'][number],
  baseUrl: URL,
  fetcher: typeof globalThis.fetch
): Promise<Blob | null> {
  try {
    const response = await fetcher(new URL(entry.path, baseUrl));
    if (!response.ok) return null;
    const responseType = response.headers
      .get('content-type')
      ?.split(';', 1)[0]
      ?.trim()
      .toLowerCase();
    if (
      responseType &&
      responseType !== entry.type &&
      responseType !== 'application/octet-stream'
    ) {
      return null;
    }
    const bytes = await response.arrayBuffer();
    // Static package hosts frequently serve extensionless hashed assets as
    // application/octet-stream. The closed manifest is the MIME authority after
    // byte length + SHA-256 verification; a conflicting specific MIME still fails.
    const blob = new Blob([bytes], { type: entry.type });
    if (
      blob.size !== entry.size ||
      blob.type !== entry.type ||
      (await hashBlob(blob)) !== entry.hash
    ) {
      return null;
    }
    return blob;
  } catch {
    return null;
  }
}

function createOwnedAsset(
  entry: PackageAssetManifestV1['assets'][number],
  blob: Blob,
  owned: Set<ResolvedAsset>
): ResolvedAsset | null {
  try {
    const url = URL.createObjectURL(blob);
    let revoked = false;
    const asset: ResolvedAsset = {
      hash: entry.hash,
      blob,
      url,
      type: blob.type,
      size: blob.size,
      revoke: () => {
        if (revoked) return;
        revoked = true;
        owned.delete(asset);
        URL.revokeObjectURL(url);
      },
    };
    owned.add(asset);
    return asset;
  } catch {
    return null;
  }
}
