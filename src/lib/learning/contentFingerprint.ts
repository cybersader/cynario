import { canonicalJson, jsonValue } from '@/lib/canonicalJson';
import { createIncrementalSha256 } from '@/lib/crypto/incrementalSha256';
import type { Scenario } from '@/types/scenario';

export type ContentFingerprint = `sha256-${string}`;

/** Stable Scenario-content identity that excludes import-local root identity and timestamps. */
export async function scenarioContentFingerprint(scenario: Scenario): Promise<ContentFingerprint> {
  const { id: _id, meta, ...rest } = scenario;
  const { created: _created, modified: _modified, ...stableMeta } = meta;
  const projection = jsonValue({ ...rest, meta: stableMeta });
  const hasher = await createIncrementalSha256();
  hasher.update(new TextEncoder().encode(canonicalJson(projection)));
  return `sha256-${hasher.digestHex()}`;
}
