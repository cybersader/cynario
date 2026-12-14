# Zero-Knowledge Sharing

> Current encryption and transport contract. “Zero-knowledge” here means an intermediary cannot
> decrypt protected content; it does not mean the intermediary sees no metadata or that a bearer
> secret cannot leak from the client.

## Content boundary

Cynario uses client-side authenticated encryption before protected bytes cross an untrusted transport
or static host. The invariant is:

```text
plaintext Scenario/media
  → encrypt in the browser/publisher process
  → transport/store ciphertext
  → decrypt in the recipient browser
  → validate plaintext through the ordinary trust boundary
```

Encryption provides confidentiality and integrity for bytes. It does not validate Scenario shape,
sanitize markup, establish publisher/person identity, enforce licenses, or hide all traffic metadata.

## Shipped forms

### Self-contained snapshot link

A fresh Scenario snapshot is encrypted with AES-256-GCM. The ciphertext and random key are encoded in
the URL fragment:

```text
https://cynar.io/shared#<encrypted-snapshot>.<bearer-key>
```

Nothing is uploaded. The static origin receives `GET /shared` without the fragment. The receiver:

1. reads the fragment into memory;
2. removes it from the visible URL promptly with `history.replaceState`;
3. decrypts locally;
4. submits the plaintext to `inspectImport()`;
5. saves/plays/edits only after the normal review gate passes.

This is zero-knowledge for the origin server, not a secrecy guarantee for the complete URL. Browser
history/history sync, extensions, clipboard managers, screenshots, messaging systems, and recipients
may retain or forward the bearer link. Fragment stripping is a mitigation, not revocation or a cure for
an exposure that already occurred.

The format is self-contained, so URL/QR size grows with Scenario size. The UI refuses unreliable QR
payloads and always offers `.cynario` export.

### Encrypted live collaboration

A new live invitation is a short, independent room capability:

```text
https://cynar.io/live#<random-256-bit-capability>
```

It contains no Scenario ciphertext and no snapshot password. The receiver strips the fragment
immediately and does not contact signaling until the person explicitly chooses **Join live session**.
A ready peer then supplies the current Scenario through the bounded snapshot validator and
`inspectImport()` boundary; the receiver persists it before entering Builder. With no ready peer, the
compact invitation cannot reconstruct content—the separate encrypted snapshot link or `.cynario`
file is the honest fallback. Legacy `.live` snapshot links remain readable but are no longer generated.

The capability derives independent values with HKDF labels:

- a high-entropy opaque room ID for routing;
- transport/password material;
- where configured, a distinct relay encryption key.

Routing credentials do not reveal the live capability. Snapshots, operations, presence, and optional
prose-convergence messages remain encrypted in transit. Inbound data is bounded and validated.

Transport options:

- by default, Trystero/WebRTC with public Nostr signaling and ordinary STUN discovery;
- optional self-hosted signaling tracker and TURN for WebRTC;
- optional encrypted WebSocket room relay over `wss://`, replacing WebRTC for that session.

No custom collaboration infrastructure is required for the default path. Restrictive networks can
still block the later WebRTC connection; the encrypted WebSocket room relay is the reliable
corporate-network option. Signaling/TURN/room-relay infrastructure may see IPs, opaque room IDs,
timing, duration, message sizes, and peer counts. It cannot decrypt content. This is a zero-knowledge
content claim, not a metadata-anonymity claim.

### Share a copy by QR code

A QR code contains only a short `/receive#<capability>` link, not scenario content. The recipient
must choose **Receive copy** before connecting. The handoff derives different HKDF credentials and
uses a different transport namespace from live collaboration. It exchanges no editing messages.
The receiver checks the complete snapshot against the 12 MB message limit and the normal import
gate before saving a new local copy with its own ID. Uploaded media is not included.

The sender must keep the room open. It closes after 10 minutes unless extended or closed sooner.
No server stores the scenario. The same encrypted WebRTC or configured relay transport and metadata
limits apply. The count reflects acknowledgements from devices, not verified identities. Anyone
with the code while it is open can receive a copy or pretend to be the sender; the displayed title
is a label, not proof of identity. Closing the room stops the sender from offering new copies and
cannot recall a copy that has already been saved.

### Protected static sources

Protected sources support persistent publisher-hosted ciphertext without requiring the host to know
the password or plaintext:

```text
publisher
  → create random root key
  → encrypt catalog/Scenario/media objects with independently derived keys
  → wrap root key with password-derived key
  → sign exact public bootstrap bytes
  → publish static bootstrap + opaque ciphertext

participant
  → obtain source URL, password, and publisher pin separately
  → fetch bounded bootstrap
  → verify expected publisher signature before KDF
  → derive password key locally and unwrap root key
  → decrypt selected objects
  → validate Scenario/media through ordinary sinks
```

New participant links put the bootstrap address and optional Scenario target after `#` (`/campaign#source=…&entry=…`). The app host receives neither in the campaign request. Older `?source=` links still open, but the app host and its access gate receive their query **before** the browser clears it. Reissue old links if the address is sensitive; clearing the URL cannot retract an earlier request or log entry.

Cynario clears the visible address only after the page responds and its JavaScript runs. With JavaScript disabled the fragment stays visible. Chromium can retain the originally opened URL in its own session history even when Back shows a clean address; Cynario cannot erase browser history or history sync. The source host receives the bootstrap path and query (including any tokens), and cross-origin fetches disclose the app’s Origin. Managed source IDs can be operator-chosen labels. Duplicated or opener-created tabs may inherit pending browser-session data.

The source host receives the bootstrap path and query even if it is also the app host. The recipient and the delivery channel can read the link. Keep the password separate. The static host sees requested paths, IPs, timing, sizes, and
ciphertext. Password possession grants decryption capability; it is not a person, seat, account,
revocable entitlement, or DRM control.

Protected image/video bytes are published as opaque independently
authenticated chunks. They are not prefetched during catalog browsing. Explicit Scenario selection
streams and verifies bounded chunks, checks final content hash and passive media signature, stages
through OPFS where available, and commits through the content-addressed asset store with IndexedDB
metadata/Blob fallback.

## Key and signature boundaries

### Encryption key or password

A key/password answers “can this holder decrypt?” It does not answer “who is this holder?” Bearer
secrets can be copied. Current local-first sharing has no central revocation service.

### Publisher public key

An Ed25519 signature answers “were these exact bytes signed by the private key corresponding to this
public key?” It does not identify a person or organization by itself. Trust requires an independent
pin or deploy policy that says which key is expected for the source.

Verification order for protected sources is security-relevant: verify the signed bootstrap against
the independently pinned key before running Argon2id. This prevents unauthenticated input from
forcing expensive password work and prevents a source from choosing its own trust root.

### Device result key

Portable results also use Ed25519, but in a different domain and trust model.
The included browser public key makes later byte changes detectable; it is not a publisher key,
participant identity, trusted device attestation, or anti-cheat proof.

### Scenario fingerprint

The portable-result Scenario fingerprint identifies a stable content projection. It is not an
encryption key, publisher identity, author identity, source revision, or access capability.

## Content versus metadata

| Observer                            | Can read protected content?                     | Can observe metadata?                                  |
| ----------------------------------- | ----------------------------------------------- | ------------------------------------------------------ |
| Static app origin for snapshot link | No upload; fragment absent from request         | Receiver route request, IP/timing                      |
| Browser/profile/extensions          | Yes after decryption if sufficiently privileged | Full URL and local storage may be visible              |
| Trystero signaling service          | No                                              | IPs, opaque room ID, timing, peer graph                |
| TURN/WebSocket relay operator       | No                                              | IPs, room ID, timing, sizes, message counts            |
| Protected static host               | No                                              | Source/object paths, IPs, timing, ciphertext sizes     |
| Recipient                           | Yes                                             | Receives/creates local content and may redistribute it |

Do not describe “server sees ciphertext” as “server learns nothing.”

## Receive-path contract

Every decrypted payload remains untrusted:

- bound ciphertext before decryption;
- bound plaintext before parsing;
- refuse unsupported versions and malformed exact shapes;
- route Scenario JSON through `inspectImport()` / schema validation;
- route media through MIME/hash/size/quota-aware asset sinks;
- sanitize markup at rendering;
- fail closed without partial state or asset commit.

Successful AES-GCM authentication proves only that ciphertext/key/tag agree. A malicious authorized
sender can encrypt a hostile but authentic payload.

## Local persistence after decryption

- Scenario JSON and small records may persist in localStorage.
- Large media uses OPFS bytes where supported plus IndexedDB metadata/Blob fallback.
- Protected-source provenance is a separate non-author-editable record and excludes passwords/root
  keys/derived capabilities.
- Optional Remember stores a wrapped random root key in IndexedDB, bound to source identity/revision;
  it does not store the password and does not create account recovery.

These stores are origin-local, not automatically encrypted against device/browser-profile compromise.

## Revocation and redistribution

Current zero-knowledge sharing is capability-based:

- a copied snapshot link cannot be revoked; create a fresh snapshot and stop using the old link;
- live-room rotation requires ending the session and issuing a fresh compact capability;
- protected-source passwords cannot revoke plaintext already obtained;
- best-effort live-session eject cannot prevent a holder from reconnecting with a fresh peer ID;
- provenance disclosure before export/share/publish is governance UX, not cryptographic DRM.

Future server-backed entitlement/revocation belongs to the optional authenticated LMS/enterprise
service boundary and must be named as infrastructure with its own metadata and trust costs.

## What is not a zero-knowledge transport

- ordinary plaintext `.cynario` files sent through an untrusted channel;
- raw Scenario JSON in URL/query/path;
- unencrypted public Marketplace entries;
- AI Context Pack content intentionally sent to a chosen external provider/tool;
- readable `.cynario-result` files returned through a chosen channel.

Those artifacts have separate minimization, signature, validation, and channel contracts.

## What's shipped

Snapshot links, live collaboration, Marketplace verification, and scalable protected sources are
shipped on `main`. Portable results and AI Context Pack have separate security contracts and are not
zero-knowledge sharing mechanisms.
