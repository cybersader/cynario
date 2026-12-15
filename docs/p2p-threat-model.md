# Live Collaboration Threat Model

> **Current build gate and shipped-contract review.** Desktop live collaboration is implemented on
> `main`. This document replaces the original “designed, not built” status while preserving its
> dated decisions and residual risks.

## 1. Current implementation status

Shipped live collaboration includes:

- short random bearer live capabilities that contain no Scenario bytes;
- explicit Join plus validated peer-supplied bootstrap persisted before Builder entry;
- HKDF-derived independent room-routing and transport credentials;
- Trystero/WebRTC with public Nostr signaling and default STUN;
- optional self-hosted signaling/TURN;
- optional encrypted WebSocket room relay that replaces WebRTC for the configured session;
- bounded validation of snapshots, operations, presence, and prose messages;
- Scenario snapshots routed through the ordinary import gate;
- real presence, operation sync, session resilience/rejoin, and optional Yjs prose convergence;
- hostile-peer rate, byte, count, and session budgets;
- best-effort mute/eject with explicit limits.

The feature is desktop collaboration, not identity-backed authorization, DRM, or a universal CRDT.
Mobile authoring UX is experimental and incomplete and requires substantial dedicated work.

## 2. Assets and adversaries

### Assets

- Scenario source and local media references;
- in-session edits and snapshots;
- participant display names/colors;
- the live bearer secret and derived credentials;
- availability and responsiveness of each client;
- local unsaved work and session custody.

### Adversaries

1. **Network/signaling observer** — operates or monitors Nostr/trackers/STUN/TURN/relay infrastructure.
2. **Link thief** — obtains the complete live link from history, sync, extensions, clipboard,
   screenshots, a recipient, or another channel.
3. **Authorized-but-hostile peer** — legitimately holds the link, joins the room, then floods,
   poisons content, impersonates cosmetically, or reconnects.
4. **Malicious/corrupted payload sender** — sends malformed, oversized, future-version, or hostile
   Scenario/operation data.
5. **Compromised browser/device** — can inspect plaintext and local credentials after decryption.

## 3. Security invariants

### 3.1 Room ID is not the key

The independent 256-bit live capability derives labeled HKDF outputs. The signaling/relay routing ID
is opaque, high-entropy (128-bit), and one-way relative to the bearer capability. Never use
human-readable Scenario IDs, titles, the raw capability, or a snapshot decryption key as a room name.

This prevents room enumeration from directly yielding the content key. It does not protect a complete
link that has already leaked.

### 3.2 Fragment handling is a mitigation, not a secrecy proof

The live capability arrives in the URL fragment, which is absent from HTTP requests. The receiver
reads and strips it promptly with `history.replaceState` before any explicit Join action; the Builder
handoff strips its temporary room-key fragment as well.

Residual exposure remains: browser history/history sync may act before stripping; extensions can read
tabs/history; clipboard and recipients can retain/forward the link. The link is access control by
possession.

### 3.3 Every inbound message is hostile

Before parse/application:

- bound serialized bytes;
- enforce exact message type/version/shape;
- validate IDs, timestamps, colors, arrays, and transaction counts;
- rate-limit before expensive validation where possible;
- route snapshots through the same `inspectImport()` gate as files/share links;
- apply remote operations through the same reducer as local operations;
- fail closed and do not partially apply invalid data.

Encryption proves a sender knew room capability material; it does not make their content benign.

### 3.4 Relays are content-blind, not metadata-blind

Trystero signaling, TURN, and the WebSocket room relay cannot decrypt Scenario payloads. Operators may
observe:

- client IPs and connection timing/duration;
- opaque room IDs;
- message sizes, frequencies, and direction;
- peer IDs/counts/graph, depending on transport;
- traffic volume.

The WebSocket relay stores no Scenario content and broadcasts opaque encrypted blobs within a room,
but it is still infrastructure with availability, abuse, and metadata responsibilities.

The self-hosted Bun relay omits client addresses, room IDs and peer IDs from its application logs.
Reverse proxy and hosting logs have separate retention policies. The current encrypted room
protocol does not guarantee freshness or exactly-once delivery. A previously valid message can
be received again. Do not treat message arrival as proof of a new action.

### 3.5 Presence is not identity

Transport peer IDs authenticate only the current connection endpoint. Display names/colors are
self-selected cosmetic presence. Duplicate names/colors are allowed and do not imply impersonation
of an account because no account identity is claimed.

Current live collaboration does not bind the on-demand Ed25519 browser publisher/result identity to a
peer. Even if such binding is added later, a public key would identify key continuity, not a legal
person without an external identity assertion.

## 4. Transport posture

### Direct WebRTC

Trystero/WebRTC is the zero-configuration default, using public Nostr signaling and ordinary STUN.
It may fail behind strict NAT, blocked UDP, or corporate proxies. The UX must time out honestly and
offer the independent snapshot/file fallback rather than spin indefinitely.

### Self-hosted TURN/signaling

A deployment can configure signaling/tracker and TURN services. TURN improves traversal but relays
traffic volume and exposes metadata. It is optional operator infrastructure, not a core-product
zero-infrastructure guarantee.

### Encrypted WebSocket room relay

A configured `collab.relayUrl` takes precedence for the entire session. Clients use ordinary
`wss://`; WebRTC/ICE is not attempted. Payloads use a relay key independently derived from the live
capability. This addresses many corporate-network failures without claiming the relay is metadata-blind.

### Degradation floor

When live connection fails, offer:

1. the non-live encrypted snapshot link;
2. `.cynario` file download/import.

The file floor must never depend on signaling, TURN, relay, or a Cynario account.

## 5. Hostile peer inside the room

A peer who legitimately holds the link can edit any shared node, edge, output, variable, computed
value, and prose field. There is no per-node ACL. That broad edit capability is the feature; share the
link only with intended collaborators.

### Defended threats

| Threat                         | Mitigation                                                           | Remaining boundary                                                        |
| ------------------------------ | -------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Operation flood                | Per-peer token bucket before expensive validation                    | A patient attacker may stay under rate limits                             |
| Snapshot spam                  | Separate snapshot rate limit before size/shape/import inspection     | Legitimate large snapshots still consume bounded work                     |
| Presence churn                 | Presence rate limit; identity tied to connection peer ID             | Names/colors remain cosmetic and duplicateable                            |
| Sustained valid-message damage | Per-peer and whole-session byte/op-count budgets; sticky local block | Reconnect with a fresh peer ID can reset per-peer identity                |
| Future timestamp manipulation  | Reject timestamps beyond allowed future clock skew                   | Local clocks remain imperfect; current apply model is receipt/order based |
| Malformed/oversized messages   | Byte caps and exact validators                                       | No semantic judgment of “bad but valid” content                           |
| Pathological prose conflicts   | Optional Yjs convergence is bounded/validated                        | Yjs is not a claim that all graph operations form a CRDT                  |

### Residual semantic poisoning

A hostile peer can remain within all budgets and make valid but destructive edits: delete useful
Scenes, add garbage, change outcomes, or rewrite prose. Rate limiting bounds resource damage; it does
not infer intent. Undo/history and offline copies are recovery aids, not authorization.

### Reconnect identity gap

Trust budgets and mute state are connection-scoped. A blocked participant who still holds the live
link can reconnect with a new peer ID. Closing this would require durable authenticated peer identity
and a revocation authority, which are not current core features.

## 6. Mute/eject contract

The session starter's eject action:

1. locally mutes the current peer ID so this client ignores later messages; and
2. sends an advisory request asking cooperative peers to do the same.

It is not hard ejection:

- a malicious client may ignore the advisory;
- other peers may continue exchanging with the target;
- the target may reconnect under a fresh peer ID;
- the target still knows plaintext already received.

To rotate access, end the live session and issue a fresh link to the intended participants.

## 7. Consistency and integrity limits

- Graph operations follow the documented operation-order/last-writer model, not a globally ordered
  transactional database.
- Undo/redo remains local rather than a synchronized authoritative history.
- Optional Yjs handles prose convergence only; it does not change every Scenario operation into a
  CRDT.
- Live encryption protects transport content; it does not provide non-repudiation or an authoritative
  audit log.
- Presence and operation origin identify a transport peer for that connection, not a verified person.

A future authenticated collaboration tier could bind sessions to OIDC/service identities and enforce
roles centrally, but that is an optional LMS/enterprise service boundary with new infrastructure and
metadata costs.

## 8. Build and change gate

Any change to live collaboration must preserve:

- [ ] independent high-entropy room/key derivation;
- [ ] prompt fragment removal and honest bearer-link disclosure;
- [ ] byte caps before parse/decrypt/expensive validation;
- [ ] exact message validators and fail-closed behavior;
- [ ] snapshots through the ordinary import gate;
- [ ] one shared operation reducer for local and remote edits;
- [ ] per-peer plus whole-session abuse budgets;
- [ ] explicit transport precedence and working snapshot/file fallback;
- [ ] metadata disclosure for every signaling/relay option;
- [ ] no claim that presence, device keys, or peer IDs identify a person;
- [ ] adversarial tests for malformed, oversized, flood, reconnect, and transport paths;
- [ ] real-network or relay E2E evidence for the transport being shipped.

## 9. Dated implementation amendments

### 2026-07-12 — live collaboration shipped

The original pre-build gate was cleared for encrypted desktop collaboration: high-entropy derived
rooms, import-gated snapshots, bounded protocol validation, presence, and operation sync. A new threat
class—authorized hostile peers inside the room—was added and bounded.

### 2026-07-13 — WebSocket room relay shipped

The original TURN/no-TURN fork was incomplete. A third path now exists: an encrypted zero-storage
WebSocket room relay over `wss://` that replaces WebRTC for the configured session. This improves
corporate reachability while preserving content confidentiality and explicitly retaining metadata
exposure.

### Current release boundary — 2026-07-24

Live collaboration, protected-source media, AI Context Pack, and portable results are on `main`.
The latter capabilities do not alter this transport threat model. Account-backed identity, hard role
enforcement, durable peer revocation, assignments, and centralized audit remain future optional
service work.
