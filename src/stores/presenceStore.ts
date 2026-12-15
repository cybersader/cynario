/**
 * Presence store (dd-2026-07-12) — "who's on the document."
 *
 * The local participant is derived from device settings. Live collaboration
 * adds validated remote participants through `upsertParticipant` and removes
 * them on peer leave/session teardown. The public list stays local-first and
 * deterministic so compact avatar stacks and the full Share roster consume the
 * same source of truth.
 */

import { derived, writable, get } from 'svelte/store';
import { settings } from './settingsStore';

export interface Participant {
  /** Stable per-device id. Local participant persists across sessions;
   * remote participants are keyed by the live transport peer id. */
  id: string;
  displayName: string;
  /** Hex color for the avatar background — see PRESENCE_COLORS. */
  color: string;
  /** True for the single local participant; false for live peers. Lets the UI
   * distinguish "you" from collaborators without guessing from names. */
  isLocal: boolean;
}

const LOCAL_ID_KEY = 'cynario_local_participant_id';

/** A stable anonymous id for "you" on this device/browser. Not the Ed25519
 * identity (src/lib/identity.ts) — this is presence-UI scoped, not a
 * cryptographic actor, and carries no signing capability. */
function getOrCreateLocalId(): string {
  if (typeof window === 'undefined') return 'local';
  try {
    const existing = localStorage.getItem(LOCAL_ID_KEY);
    if (existing) return existing;
    const id = crypto.randomUUID();
    localStorage.setItem(LOCAL_ID_KEY, id);
    return id;
  } catch {
    return 'local';
  }
}

let localId: string | undefined;
function localParticipantId(): string {
  if (!localId) localId = getOrCreateLocalId();
  return localId;
}

/** Remote participants populated by the active live-collaboration session. */
const remoteParticipants = writable<Map<string, Participant>>(new Map());

/** A blank name from an older client was historically broadcast as “You”,
 * which made another person appear to be the local user. Keep the distinction
 * honest and stable without inventing an identity claim. */
export function remoteParticipantName(id: string, displayName: string): string {
  const trimmed = displayName.trim();
  if (trimmed && trimmed.toLowerCase() !== 'you') return trimmed;
  const suffix = id
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(-4)
    .toUpperCase();
  return suffix ? `Guest ${suffix}` : 'Guest';
}

/**
 * The full presence list: local participant first, then any remote
 * participants (sorted by id for a stable order). Reactive on settings
 * (display name / color) and on remote roster changes.
 */
export const participants = derived([settings, remoteParticipants], ([$settings, $remote]) => {
  const local: Participant = {
    id: localParticipantId(),
    displayName: $settings.displayName.trim() || 'You',
    color: $settings.avatarColor,
    isLocal: true,
  };
  const remotes = [...$remote.values()].sort((a, b) => a.id.localeCompare(b.id));
  return [local, ...remotes];
});

/** Called by live collaboration when a peer joins or updates presence. Never
 * called for the local participant, which is derived from settings above. */
export function upsertParticipant(participant: Omit<Participant, 'isLocal'>): void {
  remoteParticipants.update((map) => {
    const next = new Map(map);
    next.set(participant.id, {
      ...participant,
      displayName: remoteParticipantName(participant.id, participant.displayName),
      isLocal: false,
    });
    return next;
  });
}

/** Called by live collaboration when a peer leaves. */
export function removeParticipant(id: string): void {
  remoteParticipants.update((map) => {
    if (!map.has(id)) return map;
    const next = new Map(map);
    next.delete(id);
    return next;
  });
}

/** Called on disconnect/session end so stale peers never survive a room. */
export function clearRemoteParticipants(): void {
  remoteParticipants.set(new Map());
}

/** Snapshot helper for non-reactive contexts (e.g. tests). */
export function getParticipants(): Participant[] {
  return get(participants);
}
