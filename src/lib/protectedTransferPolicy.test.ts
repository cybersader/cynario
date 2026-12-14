import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyProtectedTransferPolicy,
  inspectProtectedTransferPolicy,
  type ConfirmProtectedTransfer,
} from './protectedTransferPolicy';
import { saveScenarioProvenance } from './scenarioProvenance';

function protect(scenarioId: string): void {
  expect(
    saveScenarioProvenance({
      format: 'scenario-provenance/1',
      classification: 'protected-source',
      scenarioId,
      sourceUrl: 'https://protected.example/source.json',
      sourceId: 'source-1',
      revision: 'revision-1',
      originalScenarioId: 'published-1',
      importedAt: '2026-08-24T00:00:00.000Z',
      publisher: { status: 'unsigned' },
    })
  ).toBe(true);
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('applyProtectedTransferPolicy', () => {
  it('requires fresh dedicated full-audit disclosure without writing provenance', async () => {
    protect('audit-policy');
    const before = localStorage.getItem('cynario_scenario_provenance_audit-policy');
    const confirm = vi.fn<ConfirmProtectedTransfer>(() => true);
    const write = vi.spyOn(Storage.prototype, 'setItem');
    const remove = vi.spyOn(Storage.prototype, 'removeItem');
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await expect(
        applyProtectedTransferPolicy({
          scenarioId: 'audit-policy',
          purpose: 'presentation-audit',
          confirm,
        })
      ).resolves.toMatchObject({ ok: true, protectedSource: true });
    }
    expect(confirm).toHaveBeenCalledTimes(2);
    const disclosure = confirm.mock.calls[0][0];
    expect(disclosure.title).toBe('Download this protected-source audit bundle?');
    for (const phrase of [
      'saved answers',
      'recorded values',
      'notes',
      'unshown branches',
      'lineage',
      'omissions',
      'No assets are fetched',
      'no data is uploaded',
      'no original records are overwritten',
    ]) {
      expect(disclosure.message).toContain(phrase);
    }
    expect(localStorage.getItem('cynario_scenario_provenance_audit-policy')).toBe(before);
    expect(write).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it('inspects provenance without authorizing a protected transfer', () => {
    protect('protected-inspection');

    expect(inspectProtectedTransferPolicy('ordinary-inspection')).toEqual({
      ok: true,
      protectedSource: false,
    });
    expect(inspectProtectedTransferPolicy('protected-inspection')).toEqual({
      ok: true,
      protectedSource: true,
    });
  });

  it('allows an ordinary Scenario without prompting', async () => {
    const confirm = vi.fn();

    await expect(
      applyProtectedTransferPolicy({ scenarioId: 'ordinary', purpose: 'export', confirm })
    ).resolves.toEqual({
      ok: true,
      protectedSource: false,
      allowProtectedDisclosure: false,
    });
    expect(confirm).not.toHaveBeenCalled();
  });

  it('cancels a protected transfer when fresh disclosure is declined', async () => {
    protect('protected');
    const confirm = vi.fn(async () => false);

    await expect(
      applyProtectedTransferPolicy({ scenarioId: 'protected', purpose: 'sharing', confirm })
    ).resolves.toEqual({ ok: false, reason: 'cancelled' });
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Share this protected-source scenario?',
        confirmLabel: 'Create transferable copy',
      })
    );
  });

  it.each([
    'export',
    'lms',
    'sharing',
    'marketplace-artifact',
    'ai-edit-kit',
    'ai-facilitation',
    'facilitator-preparation',
  ] as const)(
    'allows confirmed protected %s preparation with an explicit disclosure flag',
    async (purpose) => {
      protect(`protected-${purpose}`);
      const confirm = vi.fn(async () => true);

      await expect(
        applyProtectedTransferPolicy({ scenarioId: `protected-${purpose}`, purpose, confirm })
      ).resolves.toEqual({
        ok: true,
        protectedSource: true,
        allowProtectedDisclosure: true,
      });
      expect(confirm).toHaveBeenCalledTimes(1);
    }
  );

  it('names embedded media and all facilitation fields in the protected LMS disclosure', async () => {
    protect('protected-lms-disclosure');
    const confirm = vi.fn(async () => true);

    await expect(
      applyProtectedTransferPolicy({
        scenarioId: 'protected-lms-disclosure',
        purpose: 'lms',
        confirm,
      })
    ).resolves.toMatchObject({ ok: true, protectedSource: true });

    expect(confirm).toHaveBeenCalledWith({
      title: 'Export this protected-source scenario for an LMS?',
      message:
        'The LMS package contains plaintext Scenario prose, embedded media assets and references, perspective context, presenter notes, AI guidance, and embedded support documents for the LMS to store and deliver. Anyone with access to the package may be able to inspect or redistribute that content. Only continue if you are allowed to disclose the original protected content.',
      confirmLabel: 'Continue to LMS export',
    });
  });

  it('requires the exact AI edit-kit disclosure freshly for every protected transfer', async () => {
    protect('protected-ai-edit-kit');
    const confirm = vi.fn(async () => true);

    await expect(
      applyProtectedTransferPolicy({
        scenarioId: 'protected-ai-edit-kit',
        purpose: 'ai-edit-kit',
        confirm,
      })
    ).resolves.toMatchObject({ ok: true, protectedSource: true });
    await expect(
      applyProtectedTransferPolicy({
        scenarioId: 'protected-ai-edit-kit',
        purpose: 'ai-edit-kit',
        confirm,
      })
    ).resolves.toMatchObject({ ok: true, protectedSource: true });

    expect(confirm).toHaveBeenCalledTimes(2);
    expect(confirm).toHaveBeenNthCalledWith(1, {
      title: 'Copy or download this protected-source AI edit kit?',
      message:
        'The edit kit contains the complete plaintext Scenario and its structural coordinates, including perspective context, presenter notes, AI guidance, and embedded support documents. Anything you copy or download can be read, retained, edited, and redistributed by the recipient or service. Only continue if you are allowed to disclose the original protected content.',
      confirmLabel: 'Continue with plaintext kit',
    });
  });

  it('describes complete pre-session preparation without claiming live facts or media fetching', async () => {
    protect('preparation-disclosure');
    const confirm = vi.fn<ConfirmProtectedTransfer>(async () => true);
    await expect(
      applyProtectedTransferPolicy({
        scenarioId: 'preparation-disclosure',
        purpose: 'facilitator-preparation',
        confirm,
      })
    ).resolves.toMatchObject({ ok: true, protectedSource: true });
    const disclosure = confirm.mock.calls[0]?.[0];
    expect(disclosure).toMatchObject({
      title: 'Copy this protected-source facilitator preparation context?',
      confirmLabel: 'Copy full facilitator context',
    });
    expect(disclosure?.message).toContain('future reveals');
    expect(disclosure?.message).toContain('excludes live setup selections');
    expect(disclosure?.message).toContain('URLs and local media are not fetched');
    expect(disclosure?.message).toContain('outside Cynario');
  });

  it('preserves a prior protected classification when its record later disappears', async () => {
    protect('protected-removed-after-inspection');
    expect(inspectProtectedTransferPolicy('protected-removed-after-inspection')).toEqual({
      ok: true,
      protectedSource: true,
    });
    localStorage.removeItem('cynario_scenario_provenance_protected-removed-after-inspection');
    const confirm = vi.fn(async () => true);

    await expect(
      applyProtectedTransferPolicy({
        scenarioId: 'protected-removed-after-inspection',
        purpose: 'ai-edit-kit',
        confirm,
        requireProtectedDisclosure: true,
      })
    ).resolves.toEqual({
      ok: true,
      protectedSource: true,
      allowProtectedDisclosure: true,
    });
    expect(confirm).toHaveBeenCalledOnce();
  });

  it('blocks when provenance storage cannot be checked', async () => {
    const confirm = vi.fn(async () => true);
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });

    await expect(
      applyProtectedTransferPolicy({ scenarioId: 'unknown', purpose: 'export', confirm })
    ).resolves.toEqual({ ok: false, reason: 'provenance-check-failed' });
    expect(confirm).not.toHaveBeenCalled();
  });

  it('blocks corrupt provenance and leaves the record in place for recovery', async () => {
    const key = 'cynario_scenario_provenance_corrupt';
    localStorage.setItem(key, '{not-json');

    await expect(
      applyProtectedTransferPolicy({
        scenarioId: 'corrupt',
        purpose: 'marketplace-artifact',
        confirm: async () => true,
      })
    ).resolves.toEqual({ ok: false, reason: 'provenance-check-failed' });
    expect(localStorage.getItem(key)).toBe('{not-json');
  });
});
