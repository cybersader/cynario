/**
 * Client-side Add / Play / Fork wiring for Marketplace cards and detail pages.
 *
 * The source resolver and import gate remain the two fail-closed trust
 * boundaries: resolveContent() verifies fetched bytes, then inspectImport()
 * validates and sanitizes the Scenario before any local persistence.
 */

import {
  getEntry,
  getAllSources,
  getActiveEquivalentSourceIds,
  getOpenedMarketplaceEntryContext,
} from '@/lib/marketplace';
import {
  signatureProofAfterResolution,
  type CheckedMarketplaceSignature,
} from '@/lib/marketplaceProvenance';
import { canonicalizeSourceUrl } from '@/lib/canonicalSourceUrl';
import { inspectMarketplaceEntryScenario } from '@/lib/marketplaceInspection';
import { deleteScenario, getScenarios, saveScenario } from '@/lib/storage';
import { createScenarioOrigin, saveScenarioOrigin } from '@/lib/scenarioOrigin';
import {
  createScenarioImportRevision,
  saveScenarioImportRevision,
} from '@/lib/scenarioImportRevision';
import { selectPlainSavedScenario } from '@/lib/savedScenarioSelection';
import type { Scenario } from '@/types/scenario';
import { createPlayerUrl, type MarketplacePlayerOrigin } from '@/lib/playerLaunch';
import { createBuilderScenarioPath } from '@/lib/builderNavigation';
import { confirmAction } from '@/stores/confirmStore';
import { getSourceLifecycleObservation } from '@/lib/sourceLifecycleObservation';
import { withdrawnLifecycleSentence } from '@/lib/sourceLifecyclePresentation';

let wired = false;
const inFlightCoordinates = new Set<string>();

export const MARKETPLACE_SAVED_COPY_COMPLETE_EVENT = 'cynario:marketplace-saved-copy-complete';

export const MARKETPLACE_ADD_COMPLETE_EVENT = 'cynario:marketplace-add-complete';

export type MarketplaceAction = 'add' | 'play' | 'fork' | 'save-current-revision';

export interface MarketplaceAddCompleteDetail {
  sourceId: string;
  entryId: string;
  result: MarketplaceActionResult;
}

export interface MarketplaceSavedCopyCompleteDetail {
  sourceId: string;
  entryId: string;
  scenarioId: string;
  openedGeneration: number;
  checkedSignature?: CheckedMarketplaceSignature;
}

export interface MarketplaceActionResult {
  scenario: Scenario;
  destination: string | null;
  reusedSavedCopy: boolean;
  checkedSignature?: CheckedMarketplaceSignature;
  openedGeneration?: number;
}

function notify(message: string): void {
  if (typeof alert === 'function') alert(message);
}

function rollbackScenario(scenarioId: string): void {
  deleteScenario(scenarioId);
}

/**
 * Perform one Marketplace action without navigating. Exported for focused tests;
 * the delegated DOM handler below owns navigation and in-place completion.
 */
export async function performMarketplaceAction(
  action: MarketplaceAction,
  id: string,
  sourceId?: string | null,
  expectedOpenedGeneration?: number,
  playerOrigin: MarketplacePlayerOrigin = { kind: 'marketplace-browse' }
): Promise<MarketplaceActionResult | null> {
  const lockKey = JSON.stringify([sourceId ?? '', id]);
  if (inFlightCoordinates.has(lockKey)) return null;
  inFlightCoordinates.add(lockKey);

  try {
    const openedContext = getOpenedMarketplaceEntryContext(id, sourceId);
    if (
      action === 'save-current-revision' &&
      (!openedContext?.publisherIdentity ||
        expectedOpenedGeneration === undefined ||
        openedContext.generation !== expectedOpenedGeneration)
    ) {
      notify('This source view changed. Reopen it before saving another copy.');
      return null;
    }

    const entry = openedContext?.entry ?? (await getEntry(id, sourceId));
    if (!entry) {
      notify('This Marketplace entry is no longer available from that source.');
      return null;
    }
    const source = getAllSources().find((candidate) => candidate.id === entry.source);

    const usesSavedCopy = action === 'play' || action === 'add';
    const reuseSavedCopy = (): MarketplaceActionResult | null => {
      const savedSelection = selectPlainSavedScenario({
        scenarios: getScenarios(),
        sourceId: entry.source,
        entryId: entry.id,
        equivalentSourceIds: getActiveEquivalentSourceIds(entry.source),
        currentPublisherIdentity: openedContext?.publisherIdentity,
      });
      return savedSelection
        ? {
            scenario: savedSelection.scenario,
            destination:
              action === 'play' ? createPlayerUrl(savedSelection.scenario.id, playerOrigin) : null,
            reusedSavedCopy: true,
          }
        : null;
    };
    const existing = usesSavedCopy ? reuseSavedCopy() : null;
    if (existing) return existing;

    if (action !== 'fork') {
      const lifecycle = getSourceLifecycleObservation(source?.url);
      if (lifecycle?.status === 'declared' && lifecycle.state === 'withdrawn') {
        const confirmed = await confirmAction({
          title: 'Add from a withdrawn source?',
          message: withdrawnLifecycleSentence(lifecycle),
          confirmLabel:
            action === 'save-current-revision'
              ? 'Save another copy anyway'
              : action === 'play'
                ? 'Play anyway'
                : 'Add anyway',
          cancelLabel: 'Cancel',
        });
        if (!confirmed) return null;
      }
    }

    const inspection = await inspectMarketplaceEntryScenario(entry, source);
    if (inspection.status === 'unavailable') {
      notify(
        `${inspection.reason ?? 'This scenario is unavailable or is a preview.'} Nothing was saved.`
      );
      return null;
    }
    if (inspection.status === 'refused') {
      notify(`${inspection.inspection.verdictTitle}\n\n${inspection.inspection.verdictBody}`);
      return null;
    }

    const finishSave = (): MarketplaceActionResult | null => {
      // Another tab can save while both downloads are being inspected.
      if (usesSavedCopy) {
        const concurrentCopy = reuseSavedCopy();
        if (concurrentCopy) return concurrentCopy;
      }
      let pendingScenarioId: string | null = null;
      try {
        const saved = saveScenario(inspection.scenario);
        if (!saved.persisted) {
          rollbackScenario(saved.scenario.id);
          notify(
            'This scenario passed the safety checks, but the browser could not save it. Nothing was added.'
          );
          return null;
        }

        pendingScenarioId = saved.scenario.id;
        const relationship = action === 'fork' ? 'fork' : 'saved-copy';
        const origin = createScenarioOrigin({
          scenarioId: saved.scenario.id,
          sourceId: entry.source,
          entryId: entry.id,
          relationship,
        });
        if (!saveScenarioOrigin(origin)) {
          rollbackScenario(saved.scenario.id);
          pendingScenarioId = null;
          notify(
            'This scenario was validated, but its source record could not be saved. Nothing was added.'
          );
          return null;
        }

        if (relationship === 'saved-copy' && openedContext?.publisherIdentity) {
          const companion = createScenarioImportRevision({
            scenarioId: saved.scenario.id,
            ...openedContext.publisherIdentity,
          });
          if (!saveScenarioImportRevision(companion)) {
            rollbackScenario(saved.scenario.id);
            pendingScenarioId = null;
            notify(
              'This scenario was validated, but its source revision record could not be saved. Nothing was added.'
            );
            return null;
          }
        }

        const checkedSignature = signatureProofAfterResolution(entry, source);

        pendingScenarioId = null;
        return {
          scenario: saved.scenario,
          destination:
            action === 'play'
              ? createPlayerUrl(saved.scenario.id, playerOrigin, { marketplaceAddComplete: true })
              : action === 'fork'
                ? createBuilderScenarioPath(saved.scenario.id)
                : null,
          reusedSavedCopy: false,
          ...(checkedSignature ? { checkedSignature } : {}),
          ...(action === 'save-current-revision' && openedContext
            ? { openedGeneration: openedContext.generation }
            : {}),
        };
      } catch (error) {
        // Complete rollback before releasing the browser-wide lock.
        if (pendingScenarioId) rollbackScenario(pendingScenarioId);
        throw error;
      }
    };

    const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
    if (!usesSavedCopy || !locks?.request) return finishSave();
    const canonicalSource = source?.url
      ? ['url', canonicalizeSourceUrl(source.url)]
      : ['id', entry.source];
    return await locks.request(
      `cynario:marketplace-save:${JSON.stringify([canonicalSource, entry.id])}`,
      finishSave
    );
  } catch {
    notify('This scenario could not be verified and added. Nothing was saved.');
    return null;
  } finally {
    inFlightCoordinates.delete(lockKey);
  }
}

async function handle(
  action: MarketplaceAction,
  id: string,
  sourceId: string | null | undefined,
  openedGeneration: number | undefined,
  playerOrigin: MarketplacePlayerOrigin
): Promise<void> {
  const result = await performMarketplaceAction(
    action,
    id,
    sourceId,
    openedGeneration,
    playerOrigin
  );
  if (!result) return;
  if (action === 'save-current-revision' && sourceId && result.openedGeneration !== undefined) {
    document.dispatchEvent(
      new CustomEvent<MarketplaceSavedCopyCompleteDetail>(MARKETPLACE_SAVED_COPY_COMPLETE_EVENT, {
        detail: {
          sourceId,
          entryId: id,
          scenarioId: result.scenario.id,
          openedGeneration: result.openedGeneration,
          checkedSignature: result.checkedSignature,
        },
      })
    );
    return;
  }
  if (result.destination) window.location.assign(result.destination);
}

/** Attach the delegated handler once with an explicit, typed launch origin. */
export function wireMarketplaceActions(playerOrigin: MarketplacePlayerOrigin): void {
  if (wired || typeof document === 'undefined') return;
  wired = true;
  document.addEventListener('click', (event) => {
    const element = (event.target as HTMLElement | null)?.closest<HTMLElement>(
      '[data-mp-play],[data-mp-fork],[data-mp-save-current-revision]'
    );
    if (!element || element.hasAttribute('disabled')) return;
    const playId = element.getAttribute('data-mp-play');
    const forkId = element.getAttribute('data-mp-fork');
    const saveCurrentId = element.getAttribute('data-mp-save-current-revision');
    const sourceId = element.getAttribute('data-mp-source');
    const generationValue = element.getAttribute('data-mp-opened-generation');
    const openedGeneration = generationValue === null ? undefined : Number(generationValue);
    if (playId) {
      event.preventDefault();
      void handle('play', playId, sourceId, undefined, playerOrigin);
    } else if (forkId) {
      event.preventDefault();
      void handle('fork', forkId, sourceId, undefined, playerOrigin);
    } else if (saveCurrentId) {
      event.preventDefault();
      void handle(
        'save-current-revision',
        saveCurrentId,
        sourceId,
        Number.isSafeInteger(openedGeneration) ? openedGeneration : undefined,
        playerOrigin
      );
    }
  });
}
