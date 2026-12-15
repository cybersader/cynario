import { get, writable } from 'svelte/store';
import { activeConfirm, confirmAction } from './confirmation';
import {
  ASSET_BUNDLE_WARN_BYTES,
  authorizeIncompleteMedia,
  finalizeScenarioBundle,
  prepareScenarioBundle,
} from './assets/scenarioBundle';
import { formatBytes } from './formatBytes';
import type { Scenario } from '@/types/scenario';

/** Shared by refresh and export: no competing action may start mid-consent. */
export const transferBusy = writable(false);
export function acquireTransfer(): (() => void) | null {
  if (get(transferBusy) || get(activeConfirm)) return null;
  transferBusy.set(true);
  return () => transferBusy.set(false);
}

export type ConsentedBundle =
  | { outcome: 'prepared'; bundle: Blob | null }
  | { outcome: 'cancelled' };

/** Caller holds the transfer lease until it has downloaded (or cancelled). */
export async function prepareConsentedBundle(
  scenario: Scenario,
  content: string,
  largeSizeAcknowledged = false
): Promise<ConsentedBundle> {
  const prepared = await prepareScenarioBundle(scenario, content);
  if (!largeSizeAcknowledged && prepared.estimatedBytes > ASSET_BUNDLE_WARN_BYTES) {
    const ok = await confirmAction({
      title: 'This export includes media',
      message: `This bundle is large (${formatBytes(prepared.estimatedBytes)}) because it packs your uploaded video/images alongside the scenario. It may take a moment to save.`,
      confirmLabel: 'Export anyway',
    });
    if (!ok) return { outcome: 'cancelled' };
  }
  let authorization;
  if (prepared.omissions.length) {
    const ok = await confirmAction({
      title: 'Some media is unavailable on this device',
      message: `“${scenario.meta.title}” references ${prepared.omissions.length} unavailable media file${prepared.omissions.length === 1 ? '' : 's'}. The ZIP will retain these references but will not contain these files. Cancel to keep your backup complete, or deliberately export without them.`,
      details: prepared.omissions.map(
        (item) => `${item.references.join('; ')}: Unavailable on this device (${item.hash})`
      ),
      confirmLabel: 'Export without these files',
      cancelLabel: 'Cancel',
      explicitActivation: true,
    });
    if (!ok) return { outcome: 'cancelled' };
    authorization = authorizeIncompleteMedia(prepared);
  }
  return { outcome: 'prepared', bundle: finalizeScenarioBundle(prepared, authorization) };
}
