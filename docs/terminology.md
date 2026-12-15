# Cynario Terminology

> Canonical product vocabulary. The conceptual taxonomy also lives in
> [concepts/README](./concepts/README.md); this page fixes the words used across product contracts.

## Scenario model

### Scenario

A complete portable interactive experience: metadata, Scenes, Paths, variables, logic, settings,
and references to local assets. A Scenario is the unit exported in a `.cynario` file.

### Scene

One authored point in the Scenario graph. **Scene** is the product word; `ScenarioNode` / node are
implementation and canvas words.

A Scene carries one readable source and chooses one **Mode**. Its legacy `type` (`start`,
`decision`, `info`, `outcome`, `node`, `custom`) is a visual template hint, not a behavioral rule.
A Scene is terminal when it has no usable paths out, regardless of type.

### Mode

A per-Scene authoring projection paired with a player presentation. The six Modes are:

- **Decision** — content plus zero, one, or many choices/paths;
- **Slides** — a deck within one Scene;
- **Quiz** — graded choices and feedback;
- **Video** — time-based media with regions/hotspots;
- **Image** — a still image with an accessible description and optional interactive hotspots;
- **Custom** — direct, lossless source editing.

Mode is not Scenario-wide and is not a permission, difficulty, or feature tier. Legacy `basic`
loads as Decision.

### Render pipeline

The registered runtime path that turns Scene substrate into the player view. **Mode and pipeline are
separate axes**: several Modes may share a pipeline, while Video uses a specialized pipeline.

### Path (or Branch)

The cross-cutting word for a connection from one Scene to the next. A path is stored as an item in
the source Scene's `outputs[]` and connected by an edge. In Decision and Quiz, the player-facing
pick is a **choice**; choice is not the general word for every connection.

A path connects to at most one target Scene. Several paths may converge on the same target.

### Output

The data-model record for a Scene's path/connection point. Use **path** in reader-facing product
copy; use `output` when discussing the schema or API.

### Edge

The graph record that connects a source Scene/output to a target Scene. On the canvas it is the
visible arrow for a path.

### Handle

The canvas interaction point used to create an edge from an output or receive an incoming edge.

### Endpoint (or Leaf)

A Scene with no usable path out. Endpoint is inferred from graph structure; it is not synonymous
with the visual `outcome` type.

### Block

Anything inserted into Scene content. A block may have a **SHOWS** face (rendered content) and/or a
**DOES** face (logic/effect). “Block” is the author-facing word; “construct” is an internal registry
term where needed.

### Logic block

The author-facing rule primitive: **WHEN** a trigger occurs, **IF/WHILE** a condition holds,
**DO** an effect. Effects change one of Content, Context, or Memory.

### Capture

The explicit act of recording participant input into Memory. Capture is a logic capability, not a
Mode or a fixed section of a Scene.

## Play and evidence

### Playthrough

One run through a Scenario from its configured start Scene. Player state is rebuilt from its local
append-only play log.

### Play log

The private, replayable local record of visited Scenes, selected paths, and record-once values such
as captured input. It is the source of truth for runtime state. It is not embedded in a Scenario and
is not the portable completion artifact.

### Portable result

A `.cynario-result` privacy-minimized projection created explicitly from one completed run. It may
carry a route, completion/outcome/score claims, a Scenario content fingerprint, client-clock stamps,
and an optional self-asserted participant label. It excludes the raw play log, captured input,
runtime variables, Scenario content/media, credentials, and protected-source details.

### Participant claim

An optional label such as a name or code with `basis: self-asserted`. It is supplied by the
participant and is not authenticated identity.

### Device signature

An Ed25519 signature made by a browser-profile key over exact portable-result bytes. It detects
later byte changes relative to the included public key. It does not prove a person, honest play,
trusted time, or anti-cheat compliance.

### Scenario content fingerprint

A SHA-256 identifier over a stable Scenario-content projection. It supports exact local Scenario
matching after import-local ID/timestamp rewrites. It is content identity, not Scenario authorship,
publisher provenance, or a person identifier.

### Facilitator

A person who distributes Scenarios and reviews returned evidence. Today this describes behavior,
not a server-enforced role.

## Sharing and collaboration

### Snapshot share link

A self-contained URL whose fragment contains an AES-256-GCM encrypted Scenario snapshot and the
bearer key. Nothing is uploaded by Cynario. The receiver decrypts locally and routes the plaintext
through ordinary `inspectImport()` review.

The link is a transferable capability: anyone who obtains it can decrypt the snapshot. The fragment
is absent from HTTP requests but can be exposed to browser history, history sync, extensions, the
clipboard, screenshots, and recipients.

### Live session

Encrypted desktop collaborative editing joined through a live bearer link. Peers exchange bounded,
validated snapshots, operations, and presence. Live presence is not authenticated organizational
identity, and best-effort mute/eject is not revocation.

### Presence

A display name/color associated with a live transport peer. It is cosmetic session information,
not an identity or authorization boundary.

### Room ID

A high-entropy routing identifier derived independently from the live share secret. Signaling or
relay infrastructure can see it and connection metadata but cannot derive the decryption key from
it.

### Relay

Optional infrastructure that forwards encrypted live-session payloads. A relay cannot read Scenario
content but can observe metadata such as IP addresses, opaque room IDs, timing, message sizes, and
peer counts. A WebSocket room relay replaces WebRTC for the full configured session; TURN relays
WebRTC traffic.

## Marketplace and protected distribution

### Marketplace

The federated browse, trust, import, and publish surface over static catalogs. Marketplace is a
protocol and UI, not a Cynario-owned central database.

### Marketplace source

A catalog location added by URL, file, or deployment configuration. Sources are namespaced; source
identity is part of entry identity.

### Source lifecycle

The publisher's source-level statement that a URL source is **active**, **deprecated**, **replaced**, or
**withdrawn**. It applies to the source as a whole, never to one entry or one revision. Lifecycle is
informational: it does not delete, disable, or rewrite copies already saved on a device.

### Current lifecycle observation

The latest successfully processed lifecycle result for one canonical source URL in the current browser
session. It is mutable operational state kept separately from persisted source subscriptions and from
the immutable origin/provenance recorded when a Scenario is imported. A failed request does not erase
the last successful observation; a malformed, replayed, or conflicting statement can instead produce
**Status unreadable**.

### Replacement pointer

A validated HTTP(S) address carried only by a `replaced` lifecycle statement. Cynario shows it to the
user but never treats it as a redirect. **Open replacement** prefills the ordinary Add-from-URL flow;
the user must still explicitly add, trust, and optionally pin the new source.

### Publisher key

An Ed25519 public key used to verify exact signed bytes. A valid signature says “the holder of the
matching private key signed these bytes.” Calling that key a person or organization requires a
separate trust decision, such as an independently pinned key or deploy policy.

### Publisher fingerprint

A display/check value derived from a publisher public key. It helps compare pins; it is not a legal
identity or reputation score.

### Protected source

A static Marketplace-compatible source whose catalog and objects are encrypted under a password-
capability design. The password is entered locally and distributed separately from the source URL.
The static host receives ciphertext and observes access metadata.

A password grants decryption capability. It does not identify the participant, create a revocable
account, enforce per-user policy, or prevent a recipient from redistributing plaintext.

### Protected media

Images/video published as opaque, independently authenticated encrypted chunks and fetched only
when a participant explicitly selects a Scenario. Imports stage and verify
chunks incrementally, then commit content-addressed plaintext assets for local playback.

### Protected-source provenance

A non-author-editable local record kept separately from Scenario JSON: source URL, opaque source
and revision IDs, original Scenario ID, import time, and honest publisher-pin status. It never stores
passwords, root keys, or derived capabilities. It is handling metadata, not DRM.

## Creation transport

### AI Context Pack

A deterministic, provider-neutral instruction bundle assembled locally without requiring a brief.
Authoritative instructions and return rules are always present; guidance is optional; compact
capabilities and a fictional example default on; the full JSON Schema is opt-in. Clipboard, ZIP, and
directory transports use the same selected context.

The pack excludes saved Scenarios, protected-source content, play logs, assets, credentials, and
provider configuration. Returned content is untrusted; **Import AI result** sends it through the
ordinary Import review before save.

## Local storage

### OPFS

Origin Private File System. Where available, Cynario stores large content-addressed media bytes in
durable hash-named files without buffering the entire asset in JavaScript memory.

### IndexedDB

The browser database used for media metadata and Blob fallback, and for narrowly scoped local
capabilities such as an explicitly remembered wrapped protected-source root key. IndexedDB is local
persistence, not server storage and not automatically encrypted against device/origin compromise.

### `localStorage`

Small origin-local records such as Scenario JSON, settings, provenance, and on-demand browser
signing identity. It is not suitable for large media and is not a secure enclave.

## Future service boundary

### Lightweight LMS

A future optional authenticated service layer for identity, assignments, cohorts, centralized result
ingestion, reporting, audit, and server-enforced per-user/group authorization. The current local
player, Marketplace, protected sources, collaboration, and portable results are substrate—not an
LMS claim.

## Deprecated or narrowed terms

| Old or ambiguous term                 | Current term                   | Rule                                                |
| ------------------------------------- | ------------------------------ | --------------------------------------------------- |
| Basic Mode                            | Decision                       | Legacy `basic` is coerced on load                   |
| Choice as the general connection word | Path                           | Choice is a Decision/Quiz player pick               |
| Output in reader copy                 | Path                           | Output remains the schema term                      |
| Node as the primary author word       | Scene                          | Node remains an implementation/canvas term          |
| Signature proves author/person        | Publisher/device key signature | Signature proves exact bytes relative to a key only |
| Encrypted means metadata-private      | Encrypted content              | Hosts/relays still see stated transport metadata    |
| Result equals play log                | Portable result                | Result is a privacy-minimized projection            |
