# Architecture

> Stable technical architecture and trust-boundary contract for Cynario.

## System shape

Cynario's core is a static Astro application with Svelte islands. Authoring, play, validation,
encryption, persistence, import/export, and evidence generation run in the browser. Optional external
systems distribute static ciphertext or relay encrypted collaboration messages; they are not required
for ordinary local creation and play.

```text
Static Astro shell
├── Builder (Svelte + Svelte Flow)
│   ├── graph canvas
│   ├── airy Scene editor
│   └── Decision, Slides, Quiz, Video, Image, Custom projections
├── Player (Svelte)
│   ├── registered render pipelines
│   ├── sandboxed logic/runtime
│   └── append-only local play log
├── Scenario Home (Svelte)
│   └── local read-only detail, Narrative Map, run context, and navigation/actions
├── Presenter (Svelte)
│   ├── persistent presenter shell
│   ├── one same-origin, same-device participant window
│   ├── command intents out; confirmed participant projections back
│   ├── optional read-only audience viewers (/audience, encrypted room)
│   └── manual AI facilitation context copy + optional advice return
├── Presentation recovery (/scenarios/recovery)
│   └── local audit bundle download + readable report
├── Shared contracts
│   ├── complete Scenario schema + ordinary import gate
│   ├── intent-only Scenario change schema + separate review/apply gate
│   ├── markup/block registry + sanitizer
│   ├── operations/replay
│   └── hashes, signatures, encryption
└── Local persistence
    ├── localStorage: Scenarios, settings, small records
    ├── IndexedDB: asset metadata/Blob fallback, wrapped remembered capability
    ├── OPFS: large content-addressed media bytes where available
    └── files: .cynario, .cynario.zip, .cynario-change, protected packages,
        AI Context Pack, .cynario-result, SCORM 1.2 ZIP, presentation audit bundle
```

**Builder and Player are surfaces, not Modes.** A Mode is selected per Scene and chooses an
authoring projection. Mode is separate from the runtime render pipeline; multiple Modes may use the
same pipeline.

## Technology stack

| Layer            | Technology                                                                         | Contract                                                                                  |
| ---------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Static framework | Astro                                                                              | Static deployment and routed shells                                                       |
| UI               | Svelte 5                                                                           | One interactive UI framework                                                              |
| Graph            | Svelte Flow + Narrative Map (ELK; Dagre fallback)                                  | Visual authoring, semantic tidy, and routed layout                                        |
| Language         | TypeScript                                                                         | Shared schema/runtime types                                                               |
| Styling          | Tailwind CSS                                                                       | App-owned tokens and components; no arbitrary author CSS                                  |
| Markup           | CommonMark pipeline; Markdoc (default), legacy, and remark engines behind one seam | Constrained source; sanitized at the render sink                                          |
| Slides           | reveal.js                                                                          | Slides render pipeline                                                                    |
| Source editor    | CodeMirror 6                                                                       | Custom Mode source editing                                                                |
| Logic            | Allow-listed expression/runtime modules                                            | No `eval`; bounded parse/evaluation                                                       |
| Collaboration    | Trystero/WebRTC, Yjs option, encrypted WebSocket relay                             | Live desktop collaboration and read-only audience viewing; optional deploy infrastructure |
| Cryptography     | Web Crypto + Ed25519                                                               | AES-256-GCM, HKDF/PBKDF/Argon2id where specified, hashes/signatures                       |
| Persistence      | localStorage + IndexedDB + OPFS + files                                            | Local-first storage by data size and durability need                                      |
| Hosting          | Static hosts / container                                                           | Cloudflare Pages or self-hosted nginx/container                                           |

## Source and runtime model

A Scenario is one JSON document containing metadata, Scenes, Paths, variables, logic, and settings.
The complete canonical portable form is `.cynario`; `.cynario.zip` carries that canonical JSON plus
referenced local assets and is not a competing Scenario contract. Media remains outside JSON as
content-addressed assets. The source of a Scene is shared across its friendly Mode and Custom
projection.

A `.cynario-change` document is different: it contains external authoring intent for an already-saved
Scenario identified by exact Scenario ID, schema version, and content fingerprint. It is neither
Scenario storage nor an independently playable source. Filename extensions aid routing, but parsed
JSON `format` and target fields are authoritative.

Player state is reconstructed from a `PlayLog`. Record-once values are captured during live play and
replayed rather than recomputed; linear Back may truncate that gameplay route. In a facilitated run,
the participant window owns the only `ScenarioPlayer`, `PlayLogSession`, facilitated PlayLog writer,
Mode-state writer, and Presentation Event Log recorder. The presenter sends only narrow intents and
updates its visible state only from participant-confirmed semantic snapshots; an ACK alone never
changes the visible projection, and the presenter does not replay or predict runtime state.

The append-only Presentation Event Log records factual participant-surface commitments, so Back cannot
erase what was already displayed. Versions 1 and 2 remain read-compatible historical evidence; new runs
write version 3, which keeps the version 2 events (including factual Slides `slide.shown` H/V positions)
and adds truthful `docked` placement for standard Decision routing choices. A separate exact-run Mode-state
sidecar stores the participant-owned resumable Slides position rather than overloading PlayLog or using
presentation history as state. For Slides, exact authored `node.data.content` is the H/V topology
authority; ordinary and facilitated Player rendering share the
[Slides topology invariant](./data-model.md#slides-topology-invariant).
The current-run pointer, facilitated PlayLog, timer, Mode state, and presentation history are local runtime
sidecars, not Scenario authoring data. A portable result is a separate, privacy-minimized projection and
cannot resume play or reproduce presentation history.

All imported, decrypted, fetched, generated, or peer-supplied content is untrusted. The same import
gate and sink-level security rules apply regardless of transport:

1. bound bytes before expensive work;
2. parse and validate exact supported shapes;
3. migrate only through known schema rungs;
4. sanitize rendered markup at the sink;
5. evaluate logic through the bounded interpreter;
6. fail closed without partially applying data.

Encryption authenticates ciphertext; it does not make decrypted Scenario content trusted.

## Local persistence

### Small structured state

Scenario JSON, settings, ordinary PlayLog records, facilitated-run pointers and PlayLogs, presenter
timers, exact-run Presenter Mode state, explicitly activated Presentation Event Logs, protected-source
provenance, and the explicitly created browser signing key use origin-local browser storage.
Presentation runs are revision-bound, capped, and cleared with Scenario deletion; they are not copied
by duplicate, fork, or import.
Export/import remains the recovery and portability escape hatch. Browser storage is not a secure enclave and may be cleared or inspected by
the device user, browser profile, or privileged extensions.

### Media

Media references use content hashes. The asset store keeps:

- large bytes in OPFS hash-named files where available;
- metadata in IndexedDB;
- an IndexedDB Blob fallback where OPFS is unavailable.

Writes enforce MIME/size policy and optional expected hashes at the storage sink. Reads re-hash and
delete/refuse corrupted records before object-URL playback. Ordinary uploads retain a bounded
product limit; authenticated protected-media transfers can stream without a universal product-size
ceiling while remaining subject to browser quota, capability, and per-chunk bounds.

### Remembered protected-source access

Tab-only access is the default. If a participant explicitly chooses Remember, Cynario stores a
random root key wrapped by a non-extractable origin key in IndexedDB and binds it to source URL/ID/
revision as authenticated data. It does not store the password. This is device convenience, not an
account, recovery system, revocation system, or protection against a compromised origin/profile.

## Sharing and collaboration architecture

The sharing ladder degrades toward the file floor:

1. `.cynario` export/import;
2. self-contained encrypted snapshot link (ciphertext and bearer key in the fragment; no upload);
3. encrypted desktop live collaboration over direct WebRTC or optional deploy-configured relay;
4. federated static Marketplace sources, including password-capability protected sources;
5. portable result-file return and local review;
6. future authenticated LMS services where centralized policy is genuinely required.

See [Sharing Strategy](./sharing-strategy.md) for the user-facing contract.

### Snapshot links

A fresh AES-256-GCM encrypted Scenario snapshot is encoded in the URL fragment. The origin server
does not receive the fragment, but browsers, history sync, extensions, clipboard tools, and link
recipients can expose it. The link is a bearer capability. The receiver decrypts locally, strips the
fragment promptly, and routes plaintext through `inspectImport()` before save/play/edit.

### Live collaboration

The live secret derives independent high-entropy room-routing and transport credentials using HKDF.
Inbound snapshots, operations, and presence are bounded and validated. Remote operations use the
same reducer as local operations. The consistency model is bounded last-writer-wins/operation order,
with optional Yjs prose convergence—not a universal CRDT claim.

Transport is deployment-selectable:

- direct WebRTC via Trystero for compatible networks;
- optional self-hosted signaling/TURN for WebRTC traversal;
- optional encrypted WebSocket room relay for ordinary `wss://` reachability, replacing WebRTC for
  that session.

Relays/signaling cannot decrypt content but observe connection metadata. Presence peer IDs and
display names are not account identity. Eject/mute is best-effort; only ending the room and creating
a fresh link rotates access.

## Marketplace and protected-source architecture

Marketplace is federated static content distribution:

```text
source URL/file/deploy config
  → bounded catalog fetch/parse
  → source-qualified entry identity
  → hash/signature/trust inspection
  → ordinary Scenario import gate
  → local save/play
```

Public source metadata is discoverable by design. A Scenario may project its content-addressed
passive-raster cover into that metadata as an absolute URL, SHA-256, MIME type, and optional focal
point. The cover URL must share the index origin. The browser fetches it without credentials, refuses
redirects/origin changes, bounds bytes, checks exact response MIME plus file magic and SHA-256, then
renders only an owned Blob URL. Missing or refused art uses an app-owned fallback derived only from
listing identity and sanitized Mode presence. Browse never derives cover geometry or copy from real
Scenario topology.

Publisher signatures bind canonical Scenario JSON bytes to an Ed25519 public key. Public cover/media
assets are separate content-addressed objects bound by their hashes rather than embedded in the signed
JSON. Trust in a named person or organization comes from an independent key pin or deployment policy,
not from the signature alone. Cross-origin app/source deployments require CORS for index, Scenario,
and cover fetches; same-origin hosting avoids that requirement.

Protected sources add a password-capability layer:

- a small signed public bootstrap exposes opaque source/revision identifiers and cryptographic
  framing;
- catalog v3 keeps listing cover metadata inside the encrypted catalog; Scenarios, cover/media descriptors, and media objects remain encrypted at the static host (v1/v2 remain readable);
- signature verification happens before expensive password KDF work;
- the password unwraps a random root key; object keys are independently derived;
- protected media uses opaque authenticated chunks, fetched lazily and staged incrementally;
- plaintext Scenarios still pass the ordinary import gate, and plaintext media still passes the
  asset-store sink;
- protected-source provenance is stored separately from author-editable Scenario JSON.

The host sees request metadata, paths, sizes, timing, and ciphertext. Encryption does not conceal
those facts. Password possession is access capability, not a person, license seat, or non-forwardable
entitlement. Once imported, plaintext is locally available; fresh disclosure is required before
redistribution, but this is governance UX rather than DRM.

## General facilitation metadata boundary

Scenario 3 optionally stores taxonomy-free facilitation authoring in two places:

- each Scene may carry `perspectiveContext`, `presenterNotes`, and separate `aiGuidance`;
- `scenario.facilitation` version 1 may carry up to 32 UUID-addressed inline support documents and an
  author default for future runtime sharing (`none`, `participant-visible`, or `full`). An absent
  default resolves to `participant-visible` without materializing an empty container.

The Airy Inspector's universal **Facilitation** lens writes Scene fields through the ordinary
field-level `node:update` operation path. Builder Settings writes Scenario-owned documents/defaults
through stable-ID `facilitation:*` operations, so undo/redo and P2P use the same operation log rather
than direct mutation. Collaboration protocol v3 is required for these operation families.

These fields store authored intent only. Presenter Slice 3 adds a separate browser-local facilitated
run with one locked participant Player and one presenter shell. The participant owns gameplay and the
Presentation Event Log; the presenter owns window lifecycle, timer, local Notes/Perspective lookup, and
confirmed-state display. Exact same-origin `postMessage` exchanges narrow commands and bounded semantic
snapshots. This separation is a usability and spoiler boundary, not a confidentiality boundary.

The Slides adapter extends that run without adding another runtime. The participant host owns a
zero-based horizontal/vertical position, renders only the requested valid target in an opaque
`sandbox="allow-scripts"` iframe, persists exact-run Mode state, records one target-only `slide.shown`, and
only then confirms the projection. Persistence failure gates later navigation and exit commands. The
Presenter offers Grid/List over every authored H/V coordinate, participant-confirmed Current/Next markers,
absolute target selection, and at most 12 mounted scriptless media-free thumbnails. Presenter previews are
formatting-only semantic HTML with media placeholders; current subslide notes remain separate from
whole-Scene presenter notes. Ordinary and controlled Reveal transitions use a strict allowlist, and inline
script data is serialized safely across the HTML boundary. The controlled document uses one canonical
CSP-hashed Reveal script body; authored/runtime section payloads cannot add topology, and ordinary
dynamically initialized full-deck documents remain unauthorized by production `script-src`.

Presentation state never enters the Scenario or ordinary Player launches. The ordinary Player omits
facilitation fields, while complete Scenario transports intentionally preserve authored fields and
exclude facilitated PlayLogs, timers, Mode-state records, launch/session records, and presentation
history. Image/Video position adapters and automatic runtime transfer remain deferred.

### Audience viewing

The presenter can share a read-only participant link to `/audience` so remote devices watch the current
confirmed view. The invite (session, epoch, capability, and the host's ECDSA P-256 public key) travels in
the URL fragment; the audience page scrubs the fragment from the address bar before joining. HKDF over
the capability derives the room credentials and AES-256-GCM keys, and the host signs each view. The room
uses the same Trystero/relay transport selection as live collaboration, with no fallback attempt.

What is sent is only the current supported view: a Slides surface (title, allowlist-validated body
HTML, theme, logical size) or a Decision surface (title, allowlist-validated body HTML, choice labels
with availability), bounded to 256 KiB per view and 24 peers. Viewers cannot navigate, choose, or control the run, and they never receive the
Scenario, notes, PlayLog, or event history. Protected-source Scenarios cannot be shared this way. Viewers
may adjust only their own display (fit, zoom, reading text size). Anyone holding the link can view and
reshare it; replacing or stopping the link ends access for new joins but cannot recall what viewers
already saw, and peers and connection operators can observe connection metadata. This is a
trusted-group pilot, not anonymous sharing.

### AI facilitation

The Presenter **Live AI facilitation** panel prepares a provider-neutral package locally from the exact
current run. A base package or a current-state update includes the authored context plus a
`cynario-facilitation-run-context/1` member: resolved variables/setup, the retained PlayLog with
selected choices and submitted inputs, recorded capture/random/timer values, computed values, and the
full durable shown history. The facilitator reviews the exact disclosure, ticks consent, and copies it;
Cynario records the transfer lineage but makes no provider or network call. The facilitator may paste
back a strict `cynario-facilitation-response/1`, which only updates in-memory Presenter advice and a
participant-safe draft; it never edits the Scenario or reaches the participant window. See
[Presentation Event Log contract](./presentation-event-log.md#explicit-egress-paths) for every path by
which presentation history can leave the browser.

## AI Context Pack and Scenario-change boundary

**Create with AI** offers immediate **Copy instructions** and independent **Import AI result**
actions. The provider-neutral pack is deterministic for the same normalized guidance and effective
selection:

- authoritative lifecycle instructions, return rules, and the Scenario change-set schema are always
  included;
- separately labeled untrusted guidance is included only when entered and selected;
- compact current capabilities, a fictional valid example, and the full Scenario JSON Schema are
  selected by default and may be deselected;
- the manifest records effective selection, byte counts, SHA-256 values, roles, media types, and the
  payload fingerprint.

Clipboard, AI Context Pack ZIP, and directory transports use the same selected creation context; ZIP
and folder output add only packaging metadata. The creation pack excludes saved Scenarios,
protected content, play logs, assets, credentials, browser data, and provider configuration.

For an existing owned Scenario, Scenario Home and Builder dynamically load **Prepare AI edit kit** only
after the user chooses it. The modal first reads the separate protected-source classification and
fails closed if that record is corrupt or inaccessible. It then clones and canonicalizes the supplied
Scenario value, computes the exact app-owned ID/schema/fingerprint, projects structural entity
coordinates, and assembles one deterministic in-memory package. Preparation performs no copy,
download, provider/network call, asset-store read, Scenario/history mutation, or modal-owned storage
write. Builder's sole permitted preparation-time mutation is an explicit successful save when the open
Scenario is dirty or new; a clean saved Scenario is not re-saved.

The edit kit's `COPY-PASTE.txt` and ZIP are logically identical and include the complete canonical
plaintext Scenario—including perspective context, presenter notes, AI guidance, and embedded support
documents—authored asset references, `target.json`, `scenario/entity-index.json`, exact
Scenario and standalone change-set schemas, edit-only instructions, a schema-valid example, and a
hashed manifest. They exclude asset binary bytes, provenance and Marketplace sidecars, play logs,
current-run/runtime/learner/result data, browser-storage contents, provider configuration/settings,
chat history, credentials read from the app or browser, and unrelated local data. Authored sensitive
text and secret-bearing URLs remain included as written; Cynario does not scan or redact them. Copy
and ZIP download are separate explicit gestures. A protected source requires a fresh disclosure
confirmation for every transfer; cancellation transfers nothing and retains the prepared kit.

Both packs are context-packaging transports, not applicable Scenario-change batches.
`.cynario-changes.zip` import is not shipped, and the edit-kit ZIP itself is not importable. Cynario
does not call an AI provider or create a privileged whole-file import path.

**Import AI result** sends an initial complete `.cynario` baseline through the ordinary untrusted
Import review. After that baseline is saved, Create with AI derives an app-assigned continuation
target from its local Scenario ID, current schema version, and canonical content fingerprint. One or
many loose `.cynario-change` files may then be selected from Scenario Home or Builder through
**Apply AI changes**.

The separate change gate:

1. parses the exact `cynario-scenario-change/1` wire contract and orders explicit dependencies;
2. rejects target, schema, fingerprint, operation, reference, collaboration, and size violations;
3. compiles external intent against a clone while deriving internal IDs, timestamps, actor sequence,
   and inverses locally;
4. requires the complete result to pass the current Scenario JSON Schema, canonical writer, and
   runtime semantic validation;
5. shows one semantic preview and requires confirmation;
6. re-preflights the retained wire data at commit time, detects races, persists first, then publishes
   one locally stamped undo/redo transaction and returns the result fingerprint.

A stale-fingerprint rejection may hand off the exact Scenario currently open in Builder to a fresh edit
kit; it does not rebase or force the rejected batch. After a successful commit, **Prepare next-turn
context** packages the exact committed Scenario snapshot and result fingerprint retained by the commit
receipt. Handoff failures leave the stale rejection or committed result intact.

External wire operations are never trusted internal operation payloads; wire `operationId` values are
correlation IDs only. The shipped schema accepts only `scene.add`, `scene.update`, `output.add`, and
`path.connect`. `scene.update` is limited to visual type, position, title, content, content type, Scene
Mode, and visual preset. `path.connect` creates a new Path only from a currently unconnected Output;
it cannot update or rewire an existing Path. Stale or invalid batches fail closed without partial
mutation. See the [authoritative change schema](../schemas/cynario-scenario-change-v1.schema.json),
[wire types](../src/types/scenarioChange.ts), and
[design contract](./data-model.md#scenario-change-sets-separate-intent-contract).

## Portable SCORM 1.2 export

**Export for LMS…** in the Builder app menu opens the SCORM export sheet and builds one deterministic,
self-contained single-SCO SCORM 1.2 ZIP (`src/lib/learning/scorm12/`). The package carries a prebuilt
Cynario Player runtime (`public/scorm12-runtime/`, regenerated by `bun run build:scorm12-runtime`), the
canonical Scenario JSON, package-relative resources, and one copy of each content-addressed asset.
The manifest lists `LICENSE.txt` and `THIRD-PARTY-NOTICES.txt` at the ZIP root, covering the Player,
its dependencies, the four Inter and JetBrains Mono files and fonts embedded in Slides themes.
The whole branching graph stays inside one activity; Scenes are not flattened into separate SCOs. A strict
once-only lifecycle adapter projects completion/status, optional score, time, location, and bounded
resume to the host API. `bun run test:scorm12` rebuilds the package and runs the local API emulator
journeys; this is local conformance evidence, not a named-LMS compatibility claim.

## Portable result boundary

A completed run can create one `cynario-result/1` file containing a stable
Scenario content fingerprint, route and completion claims, outcome/score summary, client-clock
stamps, optional self-asserted label, and an Ed25519 device signature.

The signature detects byte changes relative to the included browser public key. It does not verify a
person, trusted time, honest play, Scenario authorship, publisher provenance, facilitator approval,
or anti-cheat compliance. A matching local Scenario permits structural route checks; captured-input-
dependent claims cannot be independently replayed because private input is deliberately excluded.

The `/results` workspace is memory-only local review and formula-safe CSV export. It is not a result
server.

## Future authenticated-service boundary

The core remains usable without accounts or a backend. A future optional lightweight-LMS service may
add:

- account-backed identity and groups;
- assignments/cohorts;
- centralized result ingestion and reporting;
- audit and retention policy;
- server-enforced source, Scenario, or result authorization.

That service must consume versioned Scenario/result contracts, keep file portability available, and
must not retroactively describe bearer links, device signatures, Marketplace keys, or self-asserted
labels as authenticated people.

## Current implementation truth

`main` includes the six Modes, deterministic runtime, local Scenario Home, encrypted snapshot links,
desktop live collaboration, Marketplace federation, protected media with OPFS/IndexedDB storage,
Protect & share catalog v3, AI Context Pack and AI edit kit, portable results, SCORM 1.2 export,
Scenario-owned covers, plaintext cover publication, spoiler-gated Marketplace structure, and the
Presenter: the same-device two-window core (PR #14), the Slides adapter (PR #17), run-aware AI
facilitation (PR #23), read-only audience viewing (PR #26), participant recovery and audit evidence
(PR #27), and the readable audit report (PR #28). Markdoc withholds any body that would print a tag
literally (PR #30). See [`current-status.md`](./current-status.md) for the verified ledger.
