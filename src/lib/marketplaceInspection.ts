import {
  MarketplaceContentError,
  resolveContentOrThrow,
  type MarketplaceEntry,
  type MarketplaceSource,
} from '@/lib/marketplace';
import { inspectImport, type ImportInspection } from '@/lib/storage';
import type { Scenario } from '@/types/scenario';
import { resolveSourceName } from '@/lib/sourceName';

type PassedImportInspection = Extract<ImportInspection, { ok: true }>;
type RefusedImportInspection = Extract<ImportInspection, { ok: false }>;

export type MarketplaceEntryInspectionResult =
  | {
      status: 'ready';
      scenario: Scenario;
      inspection: PassedImportInspection;
    }
  | {
      status: 'unavailable';
      reason?: string;
    }
  | {
      status: 'refused';
      inspection: RefusedImportInspection;
    };

/**
 * Resolve Marketplace content through its integrity boundary, then inspect the
 * result through the import safety boundary. This helper never persists the
 * sanitized Scenario; callers decide whether an approved in-memory copy should
 * be revealed, saved, or discarded.
 */
export async function inspectMarketplaceEntryScenario(
  entry: MarketplaceEntry,
  source?: MarketplaceSource
): Promise<MarketplaceEntryInspectionResult> {
  let content: Scenario | null;
  try {
    content = await resolveContentOrThrow(entry, source);
  } catch (error) {
    if (!(error instanceof MarketplaceContentError)) throw error;
    return { status: 'unavailable', reason: error.message };
  }
  if (!content) return { status: 'unavailable' };

  const inspection = inspectImport(
    JSON.stringify({ scenario: content }),
    `from ${source ? resolveSourceName(source).displayName : 'a source'}`
  );
  if (!inspection.ok) return { status: 'refused', inspection };

  return {
    status: 'ready',
    scenario: inspection.scenario,
    inspection,
  };
}
