# Sharing Strategy

> Current product contract: the file is the permanent floor; every networked rung is an optional
> optimization or distribution tier with an honest fallback.

## Principles

1. **No mandatory account or Cynario service.** Local create/play and file exchange remain complete.
2. **Confidential by default.** Scenario content may contain sensitive procedures, PII, or security
   posture details.
3. **One receive boundary.** File, link, peer, Marketplace, protected source, and generated content
   all enter through bounded, fail-closed validation.
4. **Bearer capabilities are named honestly.** A link or password grants possession-based access; it
   is not identity, revocation, DRM, or server-enforced authorization.
5. **Content confidentiality is separate from metadata privacy.** Encryption can hide payload bytes
   while hosts/relays still observe IPs, timing, sizes, source paths, and opaque routing IDs.
6. **Degrade to something that works.** Never leave a user behind an indefinite connection spinner.

## The current sharing ladder

| Rung                               | Capability                                                                   | Availability                                           | Persistence / infrastructure                                         | Security boundary                                                                                           |
| ---------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------ | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| **0 — Local file floor**           | Export/import `.cynario` through an existing secure channel                  | Shipped on `main`                                      | Permanent as a file; no Cynario infrastructure                       | Plaintext unless the external channel protects it; always validate on import                                |
| **1 — Encrypted snapshot link**    | Self-contained AES-256-GCM snapshot in `https://…/shared#…`                  | Shipped on `main`                                      | Durable only wherever the link is retained; no upload/store          | Link is a transferable bearer capability; fragment is not sent in HTTP but may leak through client surfaces |
| **2 — Desktop live collaboration** | Encrypted multi-peer editing, presence, snapshots, operations, resilience    | Shipped on `main`                                      | Direct WebRTC or optional self-hosted signaling/TURN/WebSocket relay | Relay/signaling sees metadata; peers with the link can edit; no account roles or hard ejection              |
| **3 — Federated Marketplace**      | Browse/import signed static catalogs from multiple sources                   | Shipped on `main`                                      | Static source hosting chosen by publisher/org                        | Signatures bind bytes to keys; independent pins/policy establish trust in a publisher                       |
| **4 — Protected static source**    | Password-capability encrypted catalog and Scenario delivery                  | Catalog-v3 Scenario/media/cover flow shipped on `main` | Any ordinary static host; password distributed separately            | Host sees ciphertext and access metadata; password is capability, not identity or DRM                       |
| **5 — Portable result return**     | Explicit `.cynario-result` file and local facilitator review/CSV             | Shipped on `main`                                      | File exchange; `/results` is memory-only                             | Device signature is tamper evidence, not verified participant identity or honest-play proof                 |
| **6 — Authenticated LMS service**  | Accounts, assignments, centralized ingestion/reporting, audit, authorization | Future                                                 | Requires an optional service                                         | The first rung that can enforce per-user/group policy centrally                                             |

The rungs compose. A protected source may distribute a Scenario; a participant may play it locally
and later return a portable result by file. Marketplace content distribution and LMS identity/results
remain separate product boundaries.

## Rung 0 — file exchange

`.cynario` export/import is the product's universal fallback:

- works offline and through corporate networks;
- can use an organization's existing SharePoint, email, secure transfer, USB, or repository policy;
- is readable and versionable;
- never bypasses the import review gate.

The ordinary `.cynario` artifact is Scenario source, not a result, account, license, or complete media
archive. Media packaging has its own bundle/protected-package contracts.

## Rung 1 — self-contained encrypted snapshot link

Every share creates a fresh encrypted snapshot. The fragment carries both ciphertext and key; the
server receives only the route for the static receiver page.

```text
Scenario
  → AES-256-GCM in the browser
  → base64url(ciphertext + key) in URL fragment
  → recipient decrypts locally
  → fragment stripped promptly
  → plaintext enters ordinary inspectImport()
```

This rung uploads nothing and makes no storage-persistence promise. Its limits are explicit:

- URL length grows with Scenario size;
- QR is offered only below the reliable character budget;
- browser history/history sync, extensions, clipboard tools, screenshots, and recipients may expose
  the complete bearer link;
- there is no revocation after copying;
- whoever has the link can save, play, edit, or forward the snapshot.

For a large Scenario or a channel where bearer-link leakage is unacceptable, use a file or a
protected source rather than pretending the fragment is an identity system.

## Rung 2 — live collaboration

A live invitation is a short `/live#<capability>` room secret, separate from the long self-contained
snapshot link. It carries no Scenario bytes. Opening it strips the fragment immediately and waits for
an explicit **Join live session** action; a ready peer supplies the current Scenario through the same
bounded `inspectImport()` receive boundary. If no ready peer is online, use the independent encrypted
snapshot link or `.cynario` file fallback. Legacy `.live` snapshot links remain readable but are no
longer generated.

The random 256-bit capability derives independent room-routing, transport, and optional relay keys;
the signaling identifier does not reveal the capability.

Live sessions provide:

- short invitations independent of Scenario size;
- explicit peer-supplied bootstrap with persistence before Builder entry;
- real join/leave presence;
- bounded and validated snapshots, operations, and presence messages;
- remote edits through the same reducer as local edits;
- hostile-peer rate/size/session budgets;
- resilient snapshot custody/rejoin;
- optional Yjs convergence for prose.

Live sessions do **not** provide:

- authenticated organizational identities;
- per-node ownership or server-enforced viewer/editor roles;
- guaranteed non-forwardability of the link;
- authoritative global ordering/CRDT semantics for every operation;
- hard peer revocation. Mute/eject is best-effort; rotate the room by ending it and sharing a new
  link.

### Transport degradation

Deployments may use:

1. the default direct Trystero/WebRTC path with public Nostr signaling and ordinary STUN—no custom
   infrastructure required;
2. self-hosted signaling and/or TURN for WebRTC traversal;
3. a self-hosted encrypted WebSocket room relay over `wss://`, which replaces WebRTC for that
   configured session and is the reliable option for restrictive corporate networks;
4. immediate fallback to the independent snapshot link or file when live transport fails or no ready
   peer can supply the Scenario.

The app must name the failure (“the network blocked the live connection”) and offer the fallback.
Relays are zero-knowledge for content, not metadata-blind: operators can observe IP addresses,
opaque room IDs, connection timing, message sizes, and peer counts.

## Rung 3 — federated Marketplace

Marketplace is static federation, not a central app database:

- sources are explicitly added by URL/file or deployment config;
- entries have source-qualified identity;
- catalogs are bounded and treated as hostile input;
- hashes and signatures verify exact fetched bytes;
- an independently pinned public key or deploy policy establishes which key is trusted for a source;
- selected Scenarios still pass ordinary import review before local save/play.

Public catalog metadata is public by design. A signature does not identify a legal person on its own;
it proves only that the matching private key signed exact bytes.

Rung 3 also includes signed source-level lifecycle:

- states are exactly `active`, `deprecated`, `replaced`, and `withdrawn` for the whole source;
- plain publication signs the lifecycle statement separately from Scenario files—the plaintext index
  as a whole is not signed;
- protected publication places the same public signed statement in sibling `lifecycle.json`, leaving
  bootstrap and catalog versions unchanged;
- lifecycle is observed only through existing source-open fetches in the current slice—no polling,
  startup sweep, or dedicated Refresh control;
- notices inform but never restrict: saved copies stay usable, and only a new Add from a withdrawn
  source asks once for confirmation;
- replacement addresses are displayed but never auto-fetched, auto-added, auto-trusted, or followed.

Per-entry yanks, polling, cross-key identity continuity, publisher rotation/handover, person identity,
and authorization are outside this rung.

## Rung 4 — protected static sources and media

Protected sources use static ciphertext plus a separately delivered password:

1. the publisher creates a static package locally;
2. an Ed25519 identity signs the exact bootstrap bytes;
3. the host serves a small bootstrap plus opaque encrypted objects;
4. the participant independently pins/verifies the publisher key before password KDF work;
5. the password unwraps a random root key locally;
6. selected Scenario content decrypts and passes `inspectImport()`;
7. selected media chunks stream, authenticate, stage, and commit to the
   local content-addressed asset store.

The URL contains no password. Link, password, and publisher pin are separate handoff artifacts.

### What protection means

- Static hosts do not receive plaintext Scenario or media content.
- Each media chunk is independently authenticated; final aggregate hash and passive media signatures
  are checked before commit/playback.
- Media is not prefetched during source preparation or catalog browsing.
- OPFS is used for durable, bounded staging/storage where available; IndexedDB carries metadata and
  Blob fallback.
- Protected-source provenance is stored separately and follows explicit duplicates.

### What protection does not mean

- The host still sees IPs, request timing, object paths, object/chunk sizes, and ciphertext.
- A password identifies no person and can be forwarded.
- Once plaintext is imported, the browser origin/device can access it.
- There is no remote revocation, assignment, seat enforcement, or DRM.
- Signatures authenticate bytes relative to a key; independent pinning/policy is what connects that
  key to a publisher expectation.
- Redistribution disclosure is a governance control, not cryptographic prevention.

## Rung 5 — portable result return

A completed real run can explicitly produce one `.cynario-result`. The
artifact is intentionally smaller and less sensitive than a raw play log. It excludes captured input,
final variables, Scenario prose/media, protected-source details, passwords, and private keys.

The recipient can verify exact bytes and, when the matching Scenario exists locally, check structural
route facts. Outcome and score values that depended on private captured input remain signed recorded
claims. The participant controls the browser signing key, so a valid artifact is not proof of a real
person, trusted clock, honest play, or anti-cheat compliance.

The `/results` workspace imports files independently, keeps refusals visible, deduplicates by stable
result ID, optionally matches local Scenarios, and exports formula-safe CSV. Rows and review marks are
memory-only and clear on reload.

## Rung 6 — future LMS boundary

Central identity and policy require a service. Future optional work may add:

- OIDC/SSO-backed people and groups;
- assignments and cohorts;
- centralized result ingestion, retention, and reporting;
- audit trails and server-enforced authorization;
- revocable protected-source access or entitlement policy.

Those features must be described as an optional authenticated tier. They must not redefine current
presence names, bearer links, passwords, publisher keys, Scenario fingerprints, or device signatures
as verified people.

## Adjacent creation flow — AI Context Pack

The AI Context Pack is not a sharing rung or an integrated provider. Cynario
offers immediate provider-neutral **Copy instructions** without requiring guidance; optional controls
shape the context, and ZIP/folder outputs remain secondary. Saved Scenarios, protected content, play
logs, assets, credentials, and provider configuration are excluded. Independent **Import AI result**
sends the returned `.cynario` file through ordinary untrusted Import review.

## What's shipped

`main` includes rungs 0–5, including catalog-v3 protected media/covers and portable result return.
The future authenticated-service rung is not shipped.
