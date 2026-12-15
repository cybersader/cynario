import type { Scenario } from '@/types/scenario';

export const AUDIENCE_LIMITS = Object.freeze({
  viewBytes: 262_144,
  titleBytes: 8_192,
  labelBytes: 8_192,
  choices: 64,
  bodyNodes: 4_096,
  bodyDepth: 32,
  classes: 4,
  minViewport: 128,
  maxViewport: 4_096,
  payloadBytes: 263_168,
  packetBytes: 263_313,
  requestBytes: 1_024,
  requestPacketBytes: 1_101,
  peers: 24,
  inboundQueue: 8,
  cryptoWorkers: 4,
  challengeEveryMs: 5_000,
  challengeTimeoutMs: 10_000,
  leaseMs: 15_000,
});
export type AudienceTheme = 'briefing-v1' | 'black' | 'white' | 'simple' | 'night' | 'league';
export type AudienceView =
  | Readonly<{
      version: 1;
      kind: 'slides';
      sceneTitle: string;
      bodyHtml: string;
      theme: AudienceTheme;
      logicalWidthPx: number;
      logicalHeightPx: number;
    }>
  | Readonly<{
      version: 1;
      kind: 'decision';
      sceneTitle: string;
      bodyHtml: string;
      choices: readonly Readonly<{ label: string; availability: 'available' | 'unavailable' }>[];
    }>
  | Readonly<{ version: 1; kind: 'unavailable'; reason: 'pending' | 'unsupported' | 'oversized' }>;
/** An invite is created only by the strict codec; never put it in persisted state. */
declare const inviteBrand: unique symbol;
export type AudienceInvite = string & { readonly [inviteBrand]: true };
export type AudienceBlockedReason =
  | 'protected-source'
  | 'source-unavailable'
  | 'runtime-unavailable';
export type AudienceFailureReason =
  | 'invalid-invite'
  | 'connection-failed'
  | 'capacity'
  | 'counter-exhausted';
export type AudienceStartResult =
  | Readonly<{ ok: true }>
  | Readonly<{ ok: false; reason: AudienceBlockedReason | AudienceFailureReason | 'disposed' }>;
export type AudienceHostState =
  | Readonly<{ status: 'idle' }>
  | Readonly<{ status: 'starting' }>
  | Readonly<{ status: 'sharing'; participantConnections: number }>
  | Readonly<{ status: 'blocked'; reason: AudienceBlockedReason }>
  | Readonly<{ status: 'ended' }>
  | Readonly<{ status: 'error'; reason: AudienceFailureReason }>;
export type AudienceViewerState =
  | Readonly<{ status: 'idle' }>
  | Readonly<{ status: 'connecting' }>
  | Readonly<{ status: 'live'; view: AudienceView }>
  | Readonly<{ status: 'stale' }>
  | Readonly<{ status: 'ended' }>
  | Readonly<{ status: 'error'; reason: AudienceFailureReason }>;
export interface AudienceHostContext {
  scenario: Scenario;
  runId: string;
  nonce: string;
  participantWindow: Window | null;
}
export interface AudienceHostSession {
  subscribe(listener: (state: AudienceHostState) => void): () => void;
  start(): Promise<AudienceStartResult>;
  replaceLink(): Promise<AudienceStartResult>;
  handleParticipantMessage(event: MessageEvent): boolean;
  invalidateSource(): void;
  stop(): Promise<void>;
  dispose(): Promise<void>;
  getInvite(): AudienceInvite | null;
}
export interface AudienceViewerSession {
  subscribe(listener: (state: AudienceViewerState) => void): () => void;
  join(): Promise<void>;
  dispose(): Promise<void>;
  getInvite(): AudienceInvite | null;
}
export type AudienceViewTuple =
  | readonly ['slides', string, string, AudienceTheme, number, number]
  | readonly [
      'decision',
      string,
      string,
      readonly (readonly [string, 'available' | 'unavailable'])[],
    ]
  | readonly ['unavailable', 'pending' | 'unsupported' | 'oversized'];
/** target is the peer selected by the viewer, not an SDK-global identity. */
export type AudienceRequestTuple = readonly ['challenge', string, string];
/** target is echoed; recipient is the host's observed request peer. */
export type AudienceHostTuple =
  | readonly ['proof', string, string, string, string, string, AudienceViewTuple]
  | readonly ['update', string, string, string, string, AudienceViewTuple]
  | readonly ['end', string, string, string];
// proof: target, recipient, viewer instance, challenge, revision, view.
// update: target, recipient, viewer instance, revision, view.
// end: target, recipient, viewer instance.
export interface AudienceInviteParts {
  session: Uint8Array;
  epoch: Uint8Array;
  capability: Uint8Array;
  publicKey: Uint8Array;
}
export interface AudiencePacketHeader {
  role: 0 | 1;
  session: Uint8Array;
  epoch: Uint8Array;
  sender: Uint8Array;
  counter: bigint;
}
export const AUDIENCE_MAX_COUNTER = (1n << 64n) - 1n;
