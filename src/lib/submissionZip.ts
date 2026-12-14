import { strToU8, zipSync } from 'fflate';
import type { CynarioFile, Scenario } from '@/types/scenario';
import {
  ASSET_BUNDLE_IMPORT_LIMITS,
  isUnpackError,
  unpackScenarioBundle,
} from './assets/scenarioBundle';
import { confirmAction } from './confirmation';
import { acquireTransfer, prepareConsentedBundle } from './exportConsent';
import {
  applyProtectedTransferPolicy,
  inspectProtectedTransferPolicy,
} from './protectedTransferPolicy';
import { validateCurrentScenarioContract } from './scenarioChanges/validation';
import {
  exportScenario,
  MAX_IMPORT_TEXT_LENGTH,
  ProtectedScenarioDisclosureError,
} from './storage';

// Ordinary downloads deliberately use JSON when there are no asset references.
// The submission form needs a ZIP in both cases. Store the two small members
// uncompressed so even repetitive text stays inside the import ratio limit.
function textOnlyBundle(content: string): Blob {
  const bytes = zipSync(
    { 'scenario.json': strToU8(content), 'manifest.json': strToU8('{"assets":{}}') },
    { level: 0 }
  );
  return new Blob([bytes], { type: 'application/zip' });
}

/** Download a local, unsigned review copy. The caller hosts the shared ConfirmDialog. */
export async function downloadSubmissionZip(
  scenario: Scenario
): Promise<'downloaded' | 'cancelled'> {
  const release = acquireTransfer();
  if (!release) return 'cancelled';
  try {
    // Snapshot before the first prompt, including when the caller passes a Svelte proxy.
    const snapshot = JSON.parse(JSON.stringify(scenario)) as Scenario;
    const policy = await applyProtectedTransferPolicy({
      scenarioId: snapshot.id,
      purpose: 'export',
      confirm: (disclosure) => confirmAction({ ...disclosure, explicitActivation: true }),
    });
    if (!policy.ok) {
      if (policy.reason === 'cancelled') return 'cancelled';
      throw new ProtectedScenarioDisclosureError();
    }

    const content = exportScenario(snapshot);
    const emitted = (JSON.parse(content) as CynarioFile).scenario;
    // Ordinary export tolerates extra fields. Refuse a nonstandard public copy
    // rather than silently removing data or distributing attached runtime state.
    if (content.length > MAX_IMPORT_TEXT_LENGTH || !validateCurrentScenarioContract(emitted).ok) {
      throw new Error('This scenario does not fit the current submission format.');
    }
    const result = await prepareConsentedBundle(emitted, content);
    if (result.outcome === 'cancelled') return 'cancelled';
    const blob = result.bundle ?? textOnlyBundle(content);
    if (result.bundle) {
      // The backup exporter permits archives beyond the receiving app's limits.
      if (blob.size > ASSET_BUNDLE_IMPORT_LIMITS.compressedBytes) {
        throw new Error('This ZIP is too large to import.');
      }
      const check = unpackScenarioBundle(new Uint8Array(await blob.arrayBuffer()));
      if (isUnpackError(check) || check.skipped || check.scenarioText !== content) {
        throw new Error('This ZIP could not be imported with its included media.');
      }
    }

    // Another tab may have changed the classification while consent was open.
    const fresh = inspectProtectedTransferPolicy(snapshot.id);
    if (!fresh.ok || (fresh.protectedSource && !policy.allowProtectedDisclosure)) {
      throw new ProtectedScenarioDisclosureError();
    }
    const base = emitted.meta.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    const anchor = document.createElement('a');
    const url = URL.createObjectURL(blob);
    try {
      anchor.href = url;
      anchor.download = `${base.slice(0, 80) || 'scenario'}.cynario.zip`;
      document.body.appendChild(anchor);
      anchor.click();
      return 'downloaded';
    } finally {
      anchor.remove();
      URL.revokeObjectURL(url);
    }
  } finally {
    release();
  }
}
