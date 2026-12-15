import type { Scenario } from '@/types/scenario';

export type AiEditKitMode = 'standard' | 'stale-refresh' | 'next-turn';

export interface AiEditKitRequest {
  scenario: Scenario;
  mode: AiEditKitMode;
  expectedFingerprint?: string;
}
