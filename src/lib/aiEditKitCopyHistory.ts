import type { ContentFingerprint } from './learning/contentFingerprint';
import { safeSetItem } from './safeStorage';

export interface AiEditKitCopySnapshot {
  scenarioId: string;
  fingerprint: ContentFingerprint;
  scenes: [id: string, digest: string][];
  outputs: [sceneId: string, id: string, digest: string][];
  paths: [id: string, digest: string][];
}

export interface AiEditKitCopyRecord extends AiEditKitCopySnapshot {
  copiedAt: number;
}

const STORAGE_KEY = 'cynario_ai_edit_kit_copies_v1';
// One newest record per Scenario. Keep this optional cache well below the shared browser quota.
const MAX_RECORDS = 12;
const MAX_STORAGE_CHARS = 256 * 1024;
const HEX_DIGEST = /^[a-f0-9]{64}$/;

function isDigestRow(row: unknown, length: number): boolean {
  return (
    Array.isArray(row) &&
    row.length === length &&
    row.slice(0, -1).every((id: unknown) => typeof id === 'string' && id.length > 0) &&
    typeof row[length - 1] === 'string' &&
    HEX_DIGEST.test(row[length - 1])
  );
}

function isCopyRecord(value: unknown): value is AiEditKitCopyRecord {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<AiEditKitCopyRecord>;
  return (
    typeof row.scenarioId === 'string' &&
    typeof row.fingerprint === 'string' &&
    /^sha256-[a-f0-9]{64}$/.test(row.fingerprint) &&
    typeof row.copiedAt === 'number' &&
    Number.isFinite(new Date(row.copiedAt).getTime()) &&
    Array.isArray(row.scenes) &&
    row.scenes.every((item) => isDigestRow(item, 2)) &&
    Array.isArray(row.outputs) &&
    row.outputs.every((item) => isDigestRow(item, 3)) &&
    Array.isArray(row.paths) &&
    row.paths.every((item) => isDigestRow(item, 2))
  );
}

function readRecords(): AiEditKitCopyRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw || raw.length > MAX_STORAGE_CHARS) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isCopyRecord).slice(0, MAX_RECORDS) : [];
  } catch {
    return [];
  }
}

export function readAiEditKitCopy(scenarioId: string): AiEditKitCopyRecord | undefined {
  return readRecords().find((record) => record.scenarioId === scenarioId);
}

/** Store only entity IDs and digests, not copies of historical prose or labels. */
export function writeAiEditKitCopy(
  snapshot: AiEditKitCopySnapshot
): AiEditKitCopyRecord | undefined {
  const record = { ...snapshot, copiedAt: Date.now() };
  const previous = readRecords().filter((candidate) => candidate.scenarioId !== record.scenarioId);
  const records = [record, ...previous].slice(0, MAX_RECORDS);
  let serialized = JSON.stringify(records);
  while (serialized.length > MAX_STORAGE_CHARS && records.length > 1) {
    records.pop();
    serialized = JSON.stringify(records);
  }
  if (serialized.length <= MAX_STORAGE_CHARS && safeSetItem(STORAGE_KEY, serialized)) return record;
  // An old baseline must not masquerade as this latest copy when the update fails.
  clearAiEditKitCopy(record.scenarioId);
  return undefined;
}

export function clearAiEditKitCopy(scenarioId: string): void {
  const records = readRecords();
  const kept = records.filter((record) => record.scenarioId !== scenarioId);
  if (kept.length === records.length) return;
  if (kept.length > 0 && safeSetItem(STORAGE_KEY, JSON.stringify(kept))) return;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Browser storage may be unavailable; this cache must not block Scenario deletion.
  }
}
