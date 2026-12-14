# Security Analysis: Content, Sharing, and Evidence

> Product-wide security contract. For live-transport details, read
> [`p2p-threat-model.md`](./p2p-threat-model.md); for untrusted Scenario rendering and logic, read
> [`security-risks.md`](./security-risks.md).

## Security posture

Scenarios may contain incident-response procedures, company-specific workflows, defense gaps,
regulatory/legal material, or PII. Treat Scenario content and media as **confidential by default** and
every imported/received/generated artifact as **hostile until validated**.

Cynario separates five security questions that are often collapsed:

1. **Confidentiality** — who can read payload content?
2. **Integrity** — were these exact bytes changed?
3. **Provenance/trust** — which key was expected to sign them?
4. **Identity/authorization** — which person may do what?
5. **Metadata privacy** — what can infrastructure infer without plaintext?

No one mechanism answers all five.

## Threat surfaces

### Untrusted content

Files, decrypted share links, peer snapshots/operations, Marketplace catalogs, protected-source
plaintext, AI-generated returns, result files, and remote metadata are untrusted. The transport or a
successful decryption/signature check does not make semantic content safe.

Required controls:

- cap ciphertext/archive/text/message sizes before expensive work;
- parse exact supported versions and shapes;
- route Scenario plaintext through the ordinary import gate;
- sanitize rendered markup at the sink;
- withhold a whole Markdoc body behind the fail-closed notice when a malformed conditional tag would
  otherwise print literally (see [Security Risks](./security-risks.md#21-xss--arbitrary-code-execution-from-an-imported-or-shared-file));
- run logic through the bounded no-`eval` interpreter;
- enforce MIME/hash/storage policy at the asset-store sink;
- fail closed with no partial application.

### Device/browser compromise

After a participant decrypts or imports content, plaintext exists in the browser. The origin, device
user, browser profile, devtools, and sufficiently privileged extensions may access it. localStorage,
IndexedDB, and OPFS are local persistence—not hardware-backed secret storage and not a substitute for
full-disk/browser-account security.

### Capability forwarding

Snapshot/live links and protected-source passwords are bearer capabilities. Anyone who obtains them
may forward them. Current core features provide no central revocation or non-forwardability.

### Network and host metadata

New participant links put the bootstrap address and optional Scenario target after `#` (`/campaign#source=…&entry=…`). The app host receives neither in the campaign request. Older `?source=` links still open, but the app host and its access gate receive their query **before** the browser clears it. Reissue old links if the address is sensitive; clearing the URL cannot retract an earlier request or log entry. The source host necessarily sees the bootstrap URL (including its query), requests for encrypted objects, sizes and timing. A fragment is not protection against the link recipient, their sharing channel, or scripts running in the app origin.

Cynario clears the visible address only after the page responds and its JavaScript runs. With JavaScript disabled the fragment stays visible. Chromium can retain the originally opened URL in its own session history even when Back shows a clean address; Cynario cannot erase browser history or history sync. The source host receives the bootstrap path and query (including any tokens), and cross-origin fetches disclose the app’s Origin. Managed source IDs can be operator-chosen labels.

Opening a protected source from Sources uses a button, not a link containing the stored source ID. On activation the address travels in a fragment, just as it does in a participant link. Legacy Campaign links containing a registration ID are accepted on arrival, but new links do not emit one. Until a Scenario is saved, refresh uses an opaque history reference to a short-lived sessionStorage checkpoint (up to 15 minutes, eight pending arrivals). Expired records cannot be used and are pruned on regular app loads. A browser-duplicated tab or same-origin window created with an opener can inherit a separate copy; this is not strict tab isolation. An ordinary tab close ends its storage session, but browser session restore can retain data. A saved Scenario returns through its existing local provenance, not that temporary checkpoint.

Encryption hides content bytes, not all metadata. Depending on the transport, an operator may see:

- IP addresses and user agents;
- source URL, opaque room/source/revision IDs, and requested object paths;
- connection/fetch timing and duration;
- ciphertext/message/chunk sizes and counts;
- peer counts or peer graph;
- success/failure patterns at the HTTP/transport layer.

Do not call a system metadata-private merely because it is zero-knowledge for content.

## Security claims by product surface

| Surface            | Content confidentiality                                                | Integrity/provenance                                                        | Identity/authorization                                      | Metadata exposure                                                 |
| ------------------ | ---------------------------------------------------------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------- |
| `.cynario` file    | Depends on external channel; ordinary file is readable JSON            | Import validation; no inherent publisher identity                           | None                                                        | External channel controls it                                      |
| Snapshot link      | AES-256-GCM; ciphertext/key in fragment                                | GCM detects tamper; import validates plaintext                              | Transferable bearer link                                    | Browser/client surfaces see full link; origin gets receiver route |
| Live collaboration | End-to-end encrypted messages                                          | Derived room credentials + bounded validated protocol                       | Link possession; presence peer IDs are not people           | Signaling/relay sees IPs, room ID, timing, sizes, peers           |
| Public Marketplace | Usually public content/metadata                                        | Hash/signature over exact bytes; trust via independent pin/policy           | No participant identity                                     | Static host sees ordinary fetch metadata                          |
| Protected source   | Encrypted catalog/objects; password unwraps root key locally           | Signature-before-KDF; authenticated objects/chunks; pinned publisher status | Password is capability, not person/seat/DRM                 | Host sees IPs, paths, sizes, timing, ciphertext                   |
| AI Context Pack    | Only explicitly assembled pack leaves Cynario                          | Manifest hashes/fingerprint identify pack bytes                             | No provider identity or approval claim                      | Chosen external transport/provider governs exposure               |
| Portable result    | Excludes high-risk local data by construction; file itself is readable | Body hash + Ed25519 device signature                                        | Optional label is self-asserted; device key is not a person | External return channel sees result file/metadata                 |

## Snapshot-link security

Current self-contained links place AES-256-GCM ciphertext and a fresh key in the fragment. The
fragment is not included in HTTP requests or Referer headers to the origin. This provides
zero-knowledge content handling for the static origin because nothing is uploaded.

The narrower, honest limits:

- browser history/history sync may capture the full URL;
- extensions with tab/history access can read it;
- clipboard managers, screenshots, messaging platforms, recipients, and backups may retain it;
- prompt fragment stripping reduces persistence but cannot undo an exposure that already happened;
- there is no revocation after sharing;
- link possession grants decryption and local save/edit/play.

Large or highly sensitive material should use an organization's secure file channel or a protected
source with separately delivered password/publisher pin rather than relying on a very large fragment.

## Live-collaboration security

Live sessions use a short independent 256-bit bearer capability containing no Scenario bytes. The
receiver strips it before an explicit Join action; a ready peer supplies a bounded snapshot that must
cross `inspectImport()` and persist successfully before Builder opens. With no ready peer, use the
separate snapshot link or file fallback. Labeled HKDF outputs derive an unguessable routing identifier
and independent transport/relay credentials; infrastructure cannot reverse the routing value into the
room capability. Inbound snapshots, operations, presence, and prose updates are size/rate/shape
bounded, and pre-snapshot operations/prose are dropped. Remote operations use the shared reducer.

A legitimate peer can still edit any shared content. Bounded-trust limits denial-of-service volume;
it cannot determine whether valid edits are malicious. Per-connection peer IDs are not durable
identity, reconnecting can produce a new ID, and best-effort eject cannot cryptographically revoke a
bearer secret. End the session and create a new link to rotate access.

The default path uses public Nostr signaling plus STUN and needs no custom infrastructure. Direct
WebRTC, optional TURN, and the encrypted WebSocket room relay have different connectivity properties
but the same content/metadata distinction. The room relay is the reliable restrictive-network option;
it is blind to plaintext, not to connection metadata.

## Marketplace signature and publisher boundaries

An Ed25519 signature verifies **exact bytes against a public key**. It does not, by itself, establish:

- a legal person or organization;
- authority to publish a Scenario;
- content accuracy or safety;
- reputation, approval, or moderation;
- continued control of an uncompromised private key.

Trust comes from a separate expectation: an independently supplied pin, deployment configuration, or
organizational policy saying which key should sign which source. Verification must happen before
expensive password work for protected sources.

A public-key fingerprint is a comparison aid, not a person ID. `keyId`, source ID, revision ID,
Scenario ID, and content fingerprint are identifiers in different namespaces and must not be merged
into one “identity” claim.

The remote official catalog is off by default. If enabled, every downloaded Scenario must match
its listing’s SHA-256 digest over the exact file bytes (including any UTF-8 byte order mark).
A pinned curator key would additionally require an Ed25519 signature over those same bytes.
No curator key ships today: a matching hash detects a file changed independently of the listing,
not a host that replaced both. Only Examples bundled in the build are trusted as app content.

Plaintext listing titles, authors, content URLs and entry-to-file associations are not signed.
Authenticating them **before display** requires a publisher/consumer contract for signing the
complete index (which bytes, signature location and key distribution), plus an explicit freshness
or rollback policy if replay of an older valid index must be detected. Neither a signed content
file nor a signed lifecycle statement binds that file to a particular listing.

### Signed lifecycle statements

A verified `source-lifecycle/1` statement authenticates that the independently pinned publisher signed
one exact source-level status statement, including its source ID, carrier revision, monotonic sequence,
and optional reason/date/replacement address. It does **not** prove that the status is wise, safe,
current beyond the publisher-managed sequence, or issued by a particular legal person. For plain
sources, this signature covers the lifecycle statement only; it does not turn `index.json` into a
complete signed index. Scenario content remains separately hashed and optionally signed.

A replacement pointer is attacker-useful if a source or signing identity is compromised. Cynario
therefore validates the URL but performs no request, add, trust grant, or pin change merely because the
pointer exists. The user must choose **Open replacement**, which only prefills the ordinary untrusted
Add-from-URL flow.

Current lifecycle observations are in-memory operational state keyed by canonical source URL. They are
kept outside persisted source subscriptions, `scenario-origin/1`, and `scenario-provenance/1`. Invalid
or withdrawn metadata is never authority to disable a source or a saved copy. A transport failure
preserves the last successful observation; a successfully processed legacy source can report no
lifecycle unless verified lifecycle support had already been observed in the session.

## Protected-source and media security

Protected packages use a signed small bootstrap, a password KDF, a wrapped random root key, and
independently derived object keys. Media is split into opaque independently
authenticated chunks, streamed under bounds, checked against final hashes and passive media
signatures, staged via OPFS where available, and committed through the ordinary content-addressed
asset sink.

Security properties:

- the static host receives ciphertext, not Scenario/media plaintext;
- the URL contains no password;
- publisher signature is checked before Argon2id password work;
- wrong passwords, tampered chunks, wrong final hashes, malformed Scenarios, and unsupported media
  fail closed;
- source/revision/original-ID/import-time and publisher-pin status persist separately as provenance;
- passwords, root keys, and derived object keys are absent from provenance.

Residual boundaries:

- the host sees network/request metadata and ciphertext sizes;
- password sharing grants the same decryption capability to the next holder;
- plaintext is locally accessible after import;
- a participant can redistribute plaintext despite warning/disclosure UX;
- remembered access is a wrapped local device convenience, not account recovery or remote revocation;
- no universal product media ceiling means environmental quota/capability failures remain possible;
  it does not mean unbounded allocations or messages.

## Facilitation metadata security

Perspective context, presenter notes, AI guidance, and embedded support documents are ordinary authored
Scenario content—not secrets, credentials, or an access-controlled presenter channel. The ordinary
Player omits them, but complete `.cynario`/ZIP/source/federation/Marketplace/SCORM artifacts and the
existing-Scenario AI edit kit preserve them. Anyone who receives a complete Scenario can inspect them.

Support documents are bounded Markdown-compatible inert text: no binary attachments, file paths, Blob
URLs, executable packages, or privileged rendering path. AI guidance is untrusted creator-authored
reference data and cannot override a future facilitation protocol or authorize transfer. Runtime-sharing
defaults are inert author intent; no PlayLog/runtime collection or transfer exists in this slice.

Protected-source export, sharing, Marketplace, LMS, and AI edit-kit routes name this complete-content
boundary in a fresh disclosure. Result files, PlayLogs, ordinary Player output, public listing metadata,
and creation AI Context Packs exclude facilitation bodies. Omission from those projections is data
minimization, not confidentiality.

## Presentation Event Log security

Presentation history is a separate browser-local operational sidecar. Recording activates only through
an explicitly injected Player recorder; ordinary Player, Builder tests, previews, package/SCORM play,
and learning hosts do not discover it through URLs, storage, origin, or mode.

The initial log stores stable Scene/Output IDs, persisted Mode, enabled/control/placement facts,
sequence/occurrence identity, timestamps, and a SHA-256 hash of non-sensitive PlayLog route identity.
It does not store Scenario prose or labels, PlayLog payloads, captured inputs, variables, presenter
notes, AI guidance, or support-document bodies. Runs bind to one Scenario revision and refuse later
appends after a revision mismatch.

The log is append-only across Back, strictly capped, and marked incomplete rather than sampled,
evicted, partially written, compacted, or silently truncated. Corrupt and future-version bytes are
preserved until explicit deletion. Scenario deletion clears indexed and prefix-matching history,
including records that cannot be parsed.

Presentation history may reveal which content a group encountered, so it remains out of Scenario
exports, results, LMS resume/SCORM, Marketplace/federation, collaboration, Create with AI Context
Packs, AI edit kits, and audience transport. Cynario sends no presentation history to a provider or the
network on its own. It leaves the browser only through explicit, separately disclosed facilitator
actions:

- **Live AI facilitation → Copy context** copies `cynario-facilitation-run-context/1` to the clipboard
  after the facilitator reviews the exact transfer disclosure and ticks consent. It contains the full
  durable shown history plus the retained PlayLog (selected choices and submitted inputs), resolved
  variables/setup, and recorded capture/random/timer values. The disclosure records no provider access
  and no network use.
- **Copy Confirmed Events** copies every available validated shown event of the current run to the
  clipboard after a separate disclosure and confirmation.
- **Recover / audit** on Scenario Home downloads a local plaintext `cynario-presentation-audit/1` JSON
  bundle (capped at 16 MiB) and, optionally, a readable Markdown report derived from the same capture.
  A bundle that includes saved answers or the matching Scenario is sensitive; the full-facilitator
  report requires confirmation, and download is blocked when protected-source permissions cannot be
  verified.

Clipboard history, synced devices, backups, downloaded files, and recipients may retain these bytes,
and Cynario cannot recall them. Audience viewers receive only the current confirmed view, encrypted
end to end, never the event history. A viewer may look back, in memory, at views already delivered to
that device until the session ends; nothing new is sent for this. See
[Presentation Event Log contract](./presentation-event-log.md#explicit-egress-paths).

Presentation history and its audit artifacts prove only that Cynario committed a participant-facing
projection—not attendance, attention, understanding, learning, compliance, trusted time, honest
facilitation, or authenticated audit evidence.

## AI Context Pack security

The Create with AI Context Pack is assembled locally and provider-neutral. Authoritative
instructions and return rules are always included. User guidance is optional and explicitly labeled
untrusted; compact capabilities, one fictional example, and the full generated schema default on. The
hashed manifest records the effective selection.

The creation pack excludes saved Scenarios, protected-source content/provenance, play logs, assets,
credentials, passwords, private keys, provider settings, chat history, and unrelated browser data.
Optional seven-day retention stores only non-empty normalized guidance—not selection, pack bytes, or
results. Returned output is not trusted, approved, or authenticated; **Import AI result** sends it
through the ordinary Import review and it still requires human review for factual and operational
safety.

The existing-Scenario AI edit kit has a deliberately different disclosure boundary. It includes the
complete canonical plaintext Scenario, including perspective context, presenter notes, AI guidance,
embedded support documents, authored prose and URLs, authored asset references, exact
identity/fingerprint, entity coordinates, schemas, instructions, and example. It does not read or
serialize asset binary bytes, provenance or Marketplace sidecars, play/runtime/learner/result data,
browser-storage contents, provider settings, chat history, credentials from the app/browser, or
unrelated local data. Cynario does not claim secret scanning or redaction: sensitive authored text and
secret-bearing URLs inside the Scenario leave exactly when the user copies or downloads the kit.

Preparation itself performs no transfer or provider call. Corrupt or inaccessible protected-source
provenance blocks transfer controls. Every protected-source copy and every protected-source ZIP
download requires a fresh plaintext-disclosure confirmation; cancellation transfers nothing and keeps
the in-memory package available. The edit-kit ZIP is context packaging, not importable Scenario-change
batch input.

## Portable-result security

`.cynario-result` deliberately minimizes disclosure. It excludes raw play-log
payloads, captures, final variables, Scenario content/media, protected-source details, passwords,
and private keys.

The artifact includes a body hash and domain-separated Ed25519 signature. A valid signature means
accepted bytes are unchanged since the included browser key signed them. It does **not** prove:

- the participant's real identity (the optional label is self-asserted);
- that the run happened honestly or only once;
- trusted time;
- Scenario authorship or publisher approval;
- anti-cheat compliance;
- independently verified outcome/score when private captured input affected them.

A Scenario content fingerprint supports exact local matching and structural route validation. It is
content identity, not a publisher/person identity. `/results` review marks are facilitator-local UI
state outside participant-signed bytes and clear on reload.

## Future LMS boundary

Authenticated people, assignments, centralized completion records, retention policy, audit, and
server-enforced per-user/group authorization require an optional service. These are future
lightweight-LMS capabilities, not properties of current bearer links, passwords, presence names,
publisher keys, device signatures, or portable files.

A future service must continue to treat uploaded Scenarios/results as hostile, preserve the local/file
floor, and state which new server metadata and plaintext (if any) it receives.

The shipped SCORM 1.2 export is not that service. It packages the Scenario and Player runtime for an
LMS the organization already runs; that LMS then hosts the Scenario plaintext and receives the tracked
completion/status, optional score, time, location, and bounded resume data under its own policies.

## What's shipped

`main` ships encrypted snapshot links, desktop live collaboration, Marketplace federation, scalable
protected media, AI Context Pack, portable results, SCORM 1.2 export, and the Presenter with read-only
audience viewing, Live AI facilitation copy, and local audit bundles/reports. Signed source lifecycle and its inform-only
consumer are shipped too — a publisher can declare a source active, deprecated, replaced, or
withdrawn, and Cynario shows that status without hiding content or disabling a saved local copy.
