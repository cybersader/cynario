import { describe, expect, it } from 'vitest';
import { createSampleScenario } from './sampleScenario';
import {
  buildProtectedParticipantInstructions,
  buildProtectedParticipantLink,
  createOpaqueProtectedSourceIdentifiers,
  inspectProtectedSelection,
  protectedPackageFilename,
  protectedPublisherFingerprint,
} from './protectedSourceAuthoring';

describe('protected source authoring helpers', () => {
  it('reports deduplicated media, exact missing fields, and protected provenance', async () => {
    const first = structuredClone(createSampleScenario());
    first.id = 'first';
    first.nodes[0].data.video = {
      src: `asset:sha256-${'11'.repeat(32)}`,
      poster: `asset:sha256-${'22'.repeat(32)}`,
    };
    const second = structuredClone(first);
    second.id = 'second';
    const getAssetFn = async (hash: string) =>
      hash === '11'.repeat(32) ? new Blob([new Uint8Array(17)], { type: 'video/mp4' }) : null;

    await expect(
      inspectProtectedSelection([first, second], {
        getAssetFn,
        getProvenanceFn: (id) => (id === 'second' ? ({} as never) : null),
      })
    ).resolves.toMatchObject({
      scenarioCount: 2,
      assetCount: 1,
      mediaBytes: 17,
      protectedScenarioIds: ['second'],
      missing: [
        { scenarioId: 'first', field: 'video.poster' },
        { scenarioId: 'second', field: 'video.poster' },
      ],
    });
  });

  it('creates opaque identifiers and separate participant links', () => {
    let value = 0;
    const identifiers = createOpaqueProtectedSourceIdentifiers((length) =>
      Uint8Array.from({ length }, () => value++)
    );
    expect(identifiers.sourceId).toBe('source-000102030405060708090a0b');
    expect(identifiers.revision).toBe('revision-0c0d0e0f1011121314151617');
    expect(protectedPackageFilename('Security Awareness 2026')).toBe(
      'security-awareness-2026-protected.zip'
    );
    const link = buildProtectedParticipantLink(
      'https://protected.example/team/index.json',
      'https://cynar.io'
    );
    expect(link).toBe(
      'https://cynar.io/campaign#source=https%3A%2F%2Fprotected.example%2Fteam%2Findex.json'
    );
    expect(link).not.toContain('password');
    expect(link).not.toContain('pin');
  });

  it('targets one Scenario without putting separate secrets in the handoff', () => {
    const link = buildProtectedParticipantLink(
      'https://protected.example/team/index.json',
      'https://cynar.io',
      'scenario-entry-7'
    );
    expect(link).toBe(
      'https://cynar.io/campaign#source=https%3A%2F%2Fprotected.example%2Fteam%2Findex.json&entry=scenario-entry-7'
    );

    const instructions = buildProtectedParticipantInstructions(link);
    expect(buildProtectedParticipantInstructions(link.replace('#', '?'))).toBe(instructions);
    expect(() => buildProtectedParticipantInstructions(link.replace('#', '?extra=1#'))).toThrow();
    expect(instructions).toContain(`1. Open this link: ${link}`);
    expect(instructions).toContain('Enter the password sent separately.');
    expect(instructions).toContain('Choose Open & play');
    expect(instructions).toContain('use Save results to create the result file');
    expect(instructions).toContain('Return that file to the facilitator');
    expect(instructions).not.toContain('correct horse battery staple');
    expect(instructions).not.toContain('publisher-public-key');
  });

  it('refuses to build participant instructions from an untargeted or secret-bearing link', () => {
    const sourceOnly = buildProtectedParticipantLink(
      'https://protected.example/team/index.json',
      'https://cynar.io'
    );
    expect(() => buildProtectedParticipantInstructions(sourceOnly)).toThrow(
      'Scenario-targeted protected link'
    );
    expect(() =>
      buildProtectedParticipantInstructions(`${sourceOnly}&entry=one&password=embedded`)
    ).toThrow('cannot include passwords or publisher pins');
  });

  it('fingerprints the independently shared publisher pin', async () => {
    await expect(protectedPublisherFingerprint('00'.repeat(32))).resolves.toBe(
      '66687aadf862bd776c8fc18b8e9f8e20089714856ee233b3902a591d0d5f2925'
    );
  });
});
