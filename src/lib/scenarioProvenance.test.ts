import { beforeEach, describe, expect, it } from 'vitest';
import {
  copyScenarioProvenance,
  createProtectedScenarioProvenance,
  getScenarioProvenance,
  removeScenarioProvenance,
  saveScenarioProvenance,
  validateProtectedScenarioProvenance,
} from './scenarioProvenance';
import type { EncryptedCampaignSession } from './encryptedMarketplaceConsumer';
import {
  ProtectedScenarioDisclosureError,
  createScenario,
  deleteScenario,
  downloadScenario,
  duplicateScenario,
  saveScenario,
} from './storage';

function session(): EncryptedCampaignSession {
  return {
    prepared: {
      sourceUrl: 'https://protected.example/source/index.json',
      sourceHost: 'protected.example',
      origin: 'https://protected.example',
      bootstrap: {
        format: 'encrypted-marketplace/1',
        sourceId: 'protected.source',
        revision: 'r2',
      },
      provenance: {
        status: 'verified-pinned-signature',
        keyId: 'publisher-key',
        publicKey: '11'.repeat(32),
        fingerprint: '22'.repeat(32),
      },
    },
  } as EncryptedCampaignSession;
}

beforeEach(() => localStorage.clear());

describe('protected Scenario provenance', () => {
  it('stores strict origin metadata separately without any password material', () => {
    const record = createProtectedScenarioProvenance(
      session(),
      'local-scenario',
      'published-scenario',
      '2026-07-23T12:00:00.000Z'
    );
    expect(saveScenarioProvenance(record)).toBe(true);
    expect(getScenarioProvenance('local-scenario')).toEqual(record);
    const serialized = localStorage.getItem('cynario_scenario_provenance_local-scenario') ?? '';
    expect(serialized).not.toContain('password');
    expect(serialized).not.toContain('passphrase');
    expect(serialized).toContain('protected-source');
  });

  it('fails closed for invalid requested IDs and removes key-mismatched records', () => {
    const record = createProtectedScenarioProvenance(session(), 'record-id', 'original');
    localStorage.setItem(
      'cynario_scenario_provenance_record-id',
      JSON.stringify({ ...record, scenarioId: 'different-id' })
    );

    expect(getScenarioProvenance('record-id')).toBeNull();
    expect(localStorage.getItem('cynario_scenario_provenance_record-id')).toBeNull();
    expect(getScenarioProvenance('bad\nid')).toBeNull();
  });

  it('rejects unknown fields, credentialed URLs, and unverified key claims', () => {
    const record = createProtectedScenarioProvenance(session(), 'local', 'original');
    expect(() => validateProtectedScenarioProvenance({ ...record, password: 'secret' })).toThrow(
      /unsupported field/
    );
    expect(() =>
      validateProtectedScenarioProvenance({
        ...record,
        sourceUrl: 'https://user:secret@protected.example/index.json',
      })
    ).toThrow(/source URL/);
    expect(() =>
      validateProtectedScenarioProvenance({
        ...record,
        publisher: { ...record.publisher, status: 'unsigned' },
      })
    ).toThrow(/cannot carry/);
  });

  it('propagates provenance to duplicates and removes it with the Scenario', () => {
    const scenario = saveScenario(createScenario('Protected copy source')).scenario;
    const record = createProtectedScenarioProvenance(session(), scenario.id, 'published-scenario');
    expect(saveScenarioProvenance(record)).toBe(true);

    const copy = duplicateScenario(scenario);
    expect(getScenarioProvenance(copy.id)).toMatchObject({
      scenarioId: copy.id,
      originalScenarioId: 'published-scenario',
      derivedFromScenarioId: scenario.id,
      classification: 'protected-source',
    });

    expect(deleteScenario(copy.id)).toBe(true);
    expect(getScenarioProvenance(copy.id)).toBeNull();
  });

  it('blocks plaintext download unless the caller records fresh disclosure', async () => {
    const scenario = saveScenario(createScenario('Protected export')).scenario;
    saveScenarioProvenance(
      createProtectedScenarioProvenance(session(), scenario.id, 'published-scenario')
    );
    await expect(downloadScenario(scenario)).rejects.toBeInstanceOf(
      ProtectedScenarioDisclosureError
    );
  });

  it('copies and removes records idempotently', () => {
    const record = createProtectedScenarioProvenance(session(), 'source-local', 'original');
    saveScenarioProvenance(record);
    expect(copyScenarioProvenance('source-local', 'copy-local')).toBe(true);
    expect(getScenarioProvenance('copy-local')?.derivedFromScenarioId).toBe('source-local');
    removeScenarioProvenance('copy-local');
    removeScenarioProvenance('copy-local');
    expect(getScenarioProvenance('copy-local')).toBeNull();
  });
});
