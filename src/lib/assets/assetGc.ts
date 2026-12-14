/**
 * Orphaned-asset collection.
 *
 * Uploaded media lives in IndexedDB keyed by content hash, and `deleteScenario`
 * clears everything else a Scenario owns — body, index entry, play log, origin,
 * provenance, import revision, workspace record, resume pointer — but never its
 * media. `deleteAsset` was only ever called to roll back an asset that had just
 * been created. So deleting a Scenario left its video or images on the device
 * forever, and `preflightAssetStorage` exists precisely because that space runs
 * out.
 *
 * Assets are content-addressed, so two Scenarios that use the same image share
 * one record. Collection therefore has to be by reachability across the WHOLE
 * library, never "delete what this Scenario referenced".
 *
 * ## Only after a delete, never after an edit
 *
 * Deleting a Scenario is explicitly un-undoable ("You can't undo this — export
 * it first"), which is what makes reclaiming its media safe. Removing an image
 * from a Scene inside the editor is the opposite: it is one Ctrl+Z away, and
 * collecting there would make undo restore a Scene pointing at media that no
 * longer exists. This module is deliberately not wired to editing.
 */
import type { Scenario } from '@/types/scenario';
import { deleteAsset, listAssets } from './assetStore';
import { scenarioAssetHashes } from './scenarioBundle';

export interface AssetPruneResult {
  /** Hashes actually removed. */
  deleted: string[];
  /** Hashes left alone because something still points at them. */
  kept: number;
  /** Set when nothing was examined, with the reason. */
  skipped?: 'empty-library' | 'store-unavailable';
}

/**
 * Delete stored assets no Scenario in `scenarios` references.
 *
 * `scenarios` must be the COMPLETE library — anything missing from it looks
 * unreferenced and would be collected.
 */
export async function pruneOrphanedAssets(scenarios: Scenario[]): Promise<AssetPruneResult> {
  // An empty library is far more likely to mean "the library failed to load"
  // than "the author deleted everything" — and it is a reachable corruption
  // state, not a hypothetical: a Scenario id that collided with the index key
  // used to empty `getScenarios()` outright. Treating that as "every asset is
  // an orphan" would turn a recoverable index problem into destroyed media.
  // Refusing to collect costs only some unreclaimed space.
  if (scenarios.length === 0) return { deleted: [], kept: 0, skipped: 'empty-library' };

  let stored: Awaited<ReturnType<typeof listAssets>>;
  try {
    stored = await listAssets();
  } catch {
    // No IndexedDB, or it refused to open. Nothing is safe to conclude.
    return { deleted: [], kept: 0, skipped: 'store-unavailable' };
  }

  const referenced = new Set<string>();
  for (const scenario of scenarios) {
    for (const hash of scenarioAssetHashes(scenario)) referenced.add(hash);
  }

  const deleted: string[] = [];
  let kept = 0;
  for (const asset of stored) {
    if (referenced.has(asset.hash)) {
      kept += 1;
      continue;
    }
    try {
      if (await deleteAsset(asset.hash)) deleted.push(asset.hash);
    } catch {
      // One stubborn record must not abandon the rest of the sweep.
    }
  }
  return { deleted, kept };
}

// ── coalescing ──────────────────────────────────────────────────────────────

let pending = false;

/**
 * Ask for a collection pass without blocking the caller.
 *
 * Bulk delete calls `remove()` once per Scenario in a synchronous loop, so a
 * prune per call would rescan the library N times to the same end. The trailing
 * timeout collapses a burst into one pass that runs after the loop finishes and
 * sees the final library.
 *
 * Fire-and-forget on purpose: reclaiming space must never make a delete appear
 * to fail. A failure here leaves the old behaviour — unreclaimed media — which
 * is exactly what it replaced.
 */
export function scheduleOrphanAssetPrune(readLibrary: () => Scenario[]): void {
  if (pending) return;
  pending = true;
  setTimeout(() => {
    pending = false;
    try {
      void pruneOrphanedAssets(readLibrary()).catch(() => {
        /* space reclamation is best-effort */
      });
    } catch {
      /* reading the library threw — nothing safe to collect */
    }
  }, 0);
}
