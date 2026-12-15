/**
 * One place that knows which network path each sharing feature is using right
 * now, so a later status surface can tell people the truth ("Relayed, still
 * encrypted" or "Direct") instead of guessing.
 *
 * Each consumer reports when its room becomes ready and clears its entry when
 * it leaves:
 *   'live'      live co-editing (`liveSession.ts`)
 *   'handoff'   QR device handoff, either side (`handoffSession.ts`)
 *   'audience'  participant links, presenter or participant
 *               (`presentation/audience/transport.ts`)
 *
 * Reporting is metadata about this device's own connection. Nothing here is
 * sent anywhere.
 */
import { readable, type Readable } from 'svelte/store';
import type { TransportPathInfo } from './collabTransport';

export type TransportConsumer = 'live' | 'handoff' | 'audience';
export type ActiveTransportPaths = Partial<Record<TransportConsumer, TransportPathInfo>>;

let current: ActiveTransportPaths = {};
const listeners = new Set<(value: ActiveTransportPaths) => void>();

/** Record (or clear, with `null`) the path a consumer is using. */
export function reportTransportPath(
  consumer: TransportConsumer,
  info: TransportPathInfo | null
): void {
  const next = { ...current };
  if (info) next[consumer] = { ...info };
  else delete next[consumer];
  current = next;
  for (const listener of listeners) listener(current);
}

export function getTransportPaths(): ActiveTransportPaths {
  return current;
}

export const activeTransportPaths: Readable<ActiveTransportPaths> = readable(current, (set) => {
  set(current);
  listeners.add(set);
  return () => listeners.delete(set);
});
