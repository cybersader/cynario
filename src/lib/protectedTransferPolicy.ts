import { readScenarioProvenance } from './scenarioProvenance';

/** Single-Scenario plaintext transfer routes. Bulk selection keeps its own policy. */
export type ProtectedTransferPurpose =
  | 'export'
  | 'authored-scenario-pdf'
  | 'authored-private-handout'
  | 'lms'
  | 'sharing'
  | 'marketplace-artifact'
  | 'ai-edit-kit'
  | 'ai-edit-kit-follow-up'
  | 'ai-facilitation'
  | 'facilitator-preparation'
  | 'presenter-world-reference'
  | 'presenter-confirmed-events'
  | 'presentation-audit'
  | 'presentation-audit-report'
  | 'presentation-audit-observer-report';

export interface ProtectedTransferDisclosure {
  title: string;
  message: string;
  confirmLabel: string;
}

export type ProtectedTransferInspection =
  | { ok: true; protectedSource: boolean }
  | { ok: false; reason: 'provenance-check-failed' };

export type ProtectedTransferPolicyResult =
  | {
      ok: true;
      protectedSource: boolean;
      /** Pass directly to downloadScenario after this fresh decision. */
      allowProtectedDisclosure: boolean;
    }
  | {
      ok: false;
      reason: 'cancelled' | 'provenance-check-failed' | 'confirmation-failed';
    };

export type ConfirmProtectedTransfer = (
  disclosure: ProtectedTransferDisclosure
) => boolean | Promise<boolean>;

const DISCLOSURES: Record<ProtectedTransferPurpose, ProtectedTransferDisclosure> = {
  'presentation-audit': {
    title: 'Download this protected-source audit bundle?',
    message:
      'This local plaintext download includes eligible surviving records from this selected presentation: saved answers and recorded values, shown history, checkpoints and preparation/transfer lineage, plus matching saved Scenario content including notes, support documents and unshown branches. Review all omissions before continuing. Invalid opaque evidence is not validated history. Missing terminal state and historical rendered prose cannot be restored by this bundle; hashes identify captured bytes, not a tamper-proof record. No assets are fetched, no data is uploaded and no original records are overwritten. Anyone receiving the downloaded file can read and redistribute it. Continue only if you are allowed to disclose these exact records and protected content.',
    confirmLabel: 'Download local audit bundle',
  },
  'presentation-audit-report': {
    title: 'Create a full facilitator report from protected content?',
    message:
      'This local plaintext report, shown as a printable page or downloaded as Markdown, includes matching saved Scenario content from this selected presentation: facilitator notes, perspective context, AI guidance, support documents, unshown branches and option destinations, and saved answers and recorded values. Participants may never have seen much of it. The report is a readable summary; the JSON audit bundle it names by fingerprint remains the evidence. Nothing is fetched or uploaded and no original records are changed. Anyone who receives a printed or downloaded copy can read and redistribute it. Continue only if you are allowed to disclose this protected content.',
    confirmLabel: 'Create full facilitator report',
  },
  'presentation-audit-observer-report': {
    title: 'Create an observer-safe report from protected content?',
    message:
      'This local plaintext report, shown as a printable page or downloaded as Markdown, quotes Scene titles, wording and option labels from protected saved Scenario content where the record shows they were presented. Facilitator notes, support documents, unshown branches, destinations and saved answers are excluded. The report is a readable summary; the JSON audit bundle it names by fingerprint remains the evidence. Nothing is fetched or uploaded and no original records are changed. Anyone who receives a printed or downloaded copy can read and redistribute it. Continue only if you are allowed to disclose the presented content.',
    confirmLabel: 'Create observer-safe report',
  },
  'authored-private-handout': {
    title: 'Include private presenter notes in this handout?',
    message:
      'This local PDF will include the current scenario’s presenter and speaker notes, including notes from branches participants may never see. Anyone with the saved or printed handout can read them. Continue only if you may disclose these private notes.',
    confirmLabel: 'Include private notes',
  },
  'authored-scenario-pdf': {
    title: 'Print this protected Scenario?',
    message:
      'The PDF includes the current authored Scenes, slides and choices on every branch, including content participants may never have seen. It excludes presenter notes, support documents and run history. Anyone who receives a printed or saved copy can read and redistribute it. Continue only if you may disclose this protected content.',
    confirmLabel: 'Continue to print',
  },
  export: {
    title: 'Export this protected-source scenario?',
    message:
      'This creates a plaintext copy outside Cynario. It includes authored perspective context, presenter notes, AI guidance, and embedded support documents even though the ordinary Player omits them. Anyone who receives it can read, edit, and redistribute it. Only continue if you are allowed to disclose the original protected content.',
    confirmLabel: 'Export plaintext copy',
  },
  lms: {
    title: 'Export this protected-source scenario for an LMS?',
    message:
      'The LMS package contains plaintext Scenario prose, embedded media assets and references, perspective context, presenter notes, AI guidance, and embedded support documents for the LMS to store and deliver. Anyone with access to the package may be able to inspect or redistribute that content. Only continue if you are allowed to disclose the original protected content.',
    confirmLabel: 'Continue to LMS export',
  },
  sharing: {
    title: 'Share this protected-source scenario?',
    message:
      'This creates a new transferable copy outside the original protected source. The complete Scenario includes authored perspective context, presenter notes, AI guidance, and embedded support documents. Anyone with the resulting copy can inspect or redistribute it. Only continue if you are allowed to disclose the content.',
    confirmLabel: 'Create transferable copy',
  },
  'marketplace-artifact': {
    title: 'Publish this protected-source scenario?',
    message:
      'Publishing prepares a new distributable plaintext-derived artifact containing the complete Scenario, including authored presenter context and embedded support documents. Only continue if you are allowed to republish the original protected content.',
    confirmLabel: 'Continue to publish',
  },
  'ai-edit-kit': {
    title: 'Copy or download this protected-source AI edit kit?',
    message:
      'The edit kit contains the complete plaintext Scenario and its structural coordinates, including perspective context, presenter notes, AI guidance, and embedded support documents. Anything you copy or download can be read, retained, edited, and redistributed by the recipient or service. Only continue if you are allowed to disclose the original protected content.',
    confirmLabel: 'Continue with plaintext kit',
  },
  'ai-edit-kit-follow-up': {
    title: 'Copy this protected-source follow-up?',
    message:
      'This plaintext copy includes the Scenario fingerprint, authored titles and labels, structural coordinates, and a change summary if this browser remembers a previous copy. It does not include the complete Scenario. A recipient or service can retain and redistribute what you send. Only continue if you are allowed to disclose this protected content.',
    confirmLabel: 'Continue with follow-up',
  },
  'facilitator-preparation': {
    title: 'Copy this protected-source facilitator preparation context?',
    message:
      'This pre-session transfer contains the complete plaintext authored Scenario: every path, future reveals, perspective context, presenter notes, guidance, inline support documents, and authored asset references. It excludes live setup selections, decisions, inputs, shown history, and participant knowledge. URLs and local media are not fetched; authored data URIs remain text. The recipient, clipboard history, synced devices, and backups may retain or redistribute it. Only continue if you are allowed to disclose the original protected content outside Cynario.',
    confirmLabel: 'Copy full facilitator context',
  },
  'presenter-world-reference': {
    title: 'Copy this protected-source World Reference?',
    message:
      'This plaintext transfer includes all authored support documents, including collapsed and empty documents, and only the current confirmed Scene perspective and facilitation guidance represented by World reference. It may reveal future events. It does not include the complete Scenario, other Scene notes, or a session transcript. Recipients, clipboard history, synced devices and backups may retain it. Continue only if you are allowed to disclose these exact reference bytes outside Cynario.',
    confirmLabel: 'Copy World Reference',
  },
  'presenter-confirmed-events': {
    title: 'Copy these protected-source Confirmed Events?',
    message:
      'This plaintext transfer includes all available durable validated shown events from the selected current run. History may be incomplete. Scene titles are resolved from the current authored Scenario, not captured historical wording. This is not a selected-answer transcript, historical prose or proof of participant knowledge. Recipients, clipboard history, synced devices and backups may retain it. Continue only if you are allowed to disclose these exact event bytes outside Cynario.',
    confirmLabel: 'Copy Confirmed Events',
  },
  'ai-facilitation': {
    title: 'Copy this protected-source AI facilitation context?',
    message:
      'This transfer contains the complete plaintext Scenario for a base context, or exact run updates derived from it. Authored perspective context, presenter notes, AI guidance, support documents, and participant-visible run facts may be included. The receiving service, clipboard history, synced devices, and backups may retain it. Only continue if you are allowed to disclose the original protected content.',
    confirmLabel: 'Copy facilitation context',
  },
};

/**
 * Read only the protected-source classification for a prospective transfer.
 * This does not authorize a transfer and never prompts. Callers may use it to
 * fail closed before preparing or exposing transfer controls.
 */
export function inspectProtectedTransferPolicy(scenarioId: string): ProtectedTransferInspection {
  const provenance = readScenarioProvenance(scenarioId);
  if (provenance.status === 'storage-unavailable' || provenance.status === 'corrupt') {
    return { ok: false, reason: 'provenance-check-failed' };
  }
  return { ok: true, protectedSource: provenance.status === 'ready' };
}

/**
 * Apply the shared protected-source disclosure gate for one Scenario.
 * Provenance that cannot be read or validated blocks transfer rather than being
 * treated as absent. A protected Scenario always requires a fresh confirmation.
 */
export async function applyProtectedTransferPolicy(options: {
  scenarioId: string;
  purpose: ProtectedTransferPurpose;
  confirm?: ConfirmProtectedTransfer;
  /** Preserve a prior protected classification across a later missing record. */
  requireProtectedDisclosure?: boolean;
}): Promise<ProtectedTransferPolicyResult> {
  const inspection = inspectProtectedTransferPolicy(options.scenarioId);
  if (!inspection.ok) return inspection;
  const protectedSource = inspection.protectedSource || options.requireProtectedDisclosure === true;
  if (!protectedSource) {
    return { ok: true, protectedSource: false, allowProtectedDisclosure: false };
  }
  if (!options.confirm) return { ok: false, reason: 'confirmation-failed' };

  try {
    const confirmed = await options.confirm(DISCLOSURES[options.purpose]);
    if (!confirmed) return { ok: false, reason: 'cancelled' };
    return { ok: true, protectedSource: true, allowProtectedDisclosure: true };
  } catch {
    return { ok: false, reason: 'confirmation-failed' };
  }
}
