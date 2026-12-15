# Cynario — Product Overview

## What Cynario is

**Cynario** (cynar.io) is a local-first, graph-based scenario creator and player for interactive
learning, practice, tabletop exercises, and branching stories. Authors connect Scenes into a causal
map; participants move through that map, make decisions, and reach outcomes.

Primary uses include:

- cybersecurity awareness and incident-response practice;
- executive tabletop exercises;
- policy, compliance, and workforce development;
- onboarding, knowledge checks, and interactive storytelling.

The core promise is **portable source, local control, and no mandatory service**. The app is static;
a Scenario can be authored, played, exported, imported, and reviewed in a browser without an
account or a Cynario-operated backend.

The public product thesis is founder-led: people can learn by making a choice, seeing its
consequence, returning with knowledge from the first attempt, and comparing another path. Replay is
not repetition for its own sake; the situation may repeat, but the learner's understanding changes.
Branching is therefore more than a graph visualization—the learning mechanism is the relationship
between decisions, consequences, reflection, and replay.

Public use-case pages distinguish three different claims:

- **Playable starter** — an exact source-qualified built-in coordinate resolves to runnable Scenario
  content. The current coordinates are `examples/sample-phishing-demo` and
  `examples/sample-phishing-logic`.
- **Buildable now** — the shipped general Builder and Player support the described Scenario shape,
  but no playable starter is claimed.
- **Scenario idea** — illustrative copy only, not an existing Scenario file or Marketplace entry.

These labels do not expand the release boundary. Ten use-case routes remain, tabletop remains the
first route and sole **Start here** card, and display-only Marketplace previews never receive direct
play or remix actions.

## One Scenario source, six Scene Modes

A Scenario is a graph of **Scenes** and **Paths**. Every Scene chooses one authoring Mode:

| Mode         | Authoring and player projection                                                   |
| ------------ | --------------------------------------------------------------------------------- |
| **Decision** | Narrative or information with zero, one, or many paths; one path becomes Continue |
| **Slides**   | A reveal.js-backed deck inside one Scene, followed by paths out                   |
| **Quiz**     | Decision-shaped choices with grading and feedback                                 |
| **Video**    | Time-based video with regions/hotspots that can reveal or branch                  |
| **Image**    | Spatial image with accessible description and optional interactive hotspots       |
| **Custom**   | Direct, lossless editing of the underlying Scene source                           |

A Scenario may mix all six. Mode is not a Scenario-wide type or a capability tier. Logic,
variables, paths, content blocks, media, and the shared runtime sit beneath the Mode projection.
`type` remains a visual template hint; graph structure determines behavior and terminality.

## Product surfaces

### Create

- visual Svelte Flow graph editor;
- airy Scene editor with Mode-specific authoring and shared Paths, Rules, and Reads lenses;
- readable markup, blocks, variables, computed values, and sandboxed logic;
- content-addressed image/video assets and a Scenario-owned passive-raster cover that travels with portable bundles;
- provider-neutral **Create with AI**: immediate **Copy instructions** works without guidance,
  optional controls shape the context, and **Import AI result** sends the initial complete `.cynario`
  baseline through ordinary untrusted Import. A successful import receives an app-assigned
  continuation target; one or many intent-only `.cynario-change` follow-ups then enter a separate
  local parse, preflight, semantic-preview, confirmation, and atomic-commit gate. Cynario does not
  embed a provider, transmit saved Scenarios, or trust generated output.

### Manage local scenarios

- a My scenarios card body opens `/scenarios/detail?id=<local-id>`, while direct Edit and Play
  shortcuts remain;
- Scenario Home presents local identity, current-run context, a read-only Narrative Map, progressive
  details, transfer actions, duplicate/delete, **Prepare AI edit kit**, and **Apply AI changes**;
- **Prepare AI edit kit** dynamically loads a local-only modal for the exact owned Scenario. Opening it
  checks protected-source provenance and prepares in memory without copying, downloading, calling a
  provider, or changing Scenario/history state;
- **Apply AI changes** opens the Builder-owned review flow; Scenario Home does not contain an inline
  change-review workspace.

### Play

- deterministic navigation and state rebuilt from an append-only local play log;
- decision, slide, quiz, video, image, and custom rendering through registered pipelines;
- scoring, outcomes, captured input, replay, and Test Mode;
- completed-run portable evidence, deliberately projected from—not equal
  to—the private play log.

### Present and facilitate

- **Present** on an owned Scenario Home opens a presenter shell plus one locked same-device
  participant window; the participant remains the only gameplay authority and the presenter sends
  confirmed intents (with a Slides adapter for authored H/V navigation);
- the presenter sees notes, a **World reference** panel, a timer, and compact presentation history;
- a read-only **audience** link (trusted-group pilot) lets remote devices view only the current
  confirmed Slides or Decision surface;
- **Live AI facilitation** prepares the exact current run for a facilitator to copy to an AI tool of
  their choosing; Cynario makes no provider call, and pasted advice never reaches participants;
- **Recover / audit** downloads a local audit bundle and a readable report of a facilitated run.
  These are local records, not attendance or compliance proof.

See [Presentation Event Log](./presentation-event-log.md#explicit-egress-paths) for exactly what can
leave the browser.

### Deliver through an LMS

- **Export for LMS…** builds one self-contained single-SCO SCORM 1.2 ZIP carrying the Player runtime
  and the whole branching Scenario; the host LMS receives completion/status, optional score, time,
  location, and bounded resume data. This is a delivery path, not a Cynario LMS.

### Share and collaborate

- complete `.cynario` export/import as the always-available portability floor;
- `.cynario.zip` as an asset-bearing transport around canonical Scenario JSON, not a second Scenario
  semantic contract;
- intent-only `.cynario-change` input for exact-target continuation, not an independently playable or
  replacement Scenario;
- self-contained AES-256-GCM encrypted snapshot links;
- encrypted desktop live collaboration with presence and bounded hostile-peer handling;
- direct WebRTC where it works, with optional self-hosted signaling/TURN or an encrypted WebSocket
  room relay for harder networks;
- no account-backed roles: a bearer link grants the capability it carries and can be forwarded.

### Discover and distribute

- a federated Marketplace that merges static catalogs from explicit sources;
- spoiler-safe cards that use verified Scenario-owned artwork or an app-owned abstract fallback, with readable structure behind an explicit inspected reveal;
- source trust, key pinning, signatures, hashes, and fail-closed import;
- plaintext public covers fetched without credentials and accepted only after same-index-origin, MIME, magic, size, and SHA-256 checks;
- password-capability protected static sources;
- signed source-level lifecycle (`active`, `deprecated`, `replaced`, `withdrawn`) with inform-only notices, one confirmation before a new withdrawn-source Add, and replacement addresses that are never auto-followed;
- scalable protected image/video chunks, encrypted catalog-v3 cover metadata, author-facing Protect & share, durable protected-source provenance, and explicit participant Add/Play actions. Catalog v1/v2 remain readable.

Marketplace is a content-distribution protocol, not an LMS and not a central Cynario content cloud.
A public signature proves exact bytes were signed by the corresponding key; it does not prove who
controls that key without a separately trusted pin or organizational policy.

### Share results

A participant may explicitly export one `.cynario-result` for a completed run. It contains a Scenario content fingerprint, route, completion/outcome/score summary, client
clock stamps, and an optional self-asserted label. It excludes captured input, runtime variables,
Scenario prose/media, protected-source details, passwords, private keys, and the raw play log.

The included Ed25519 device signature provides tamper evidence relative to the included browser
key. It does **not** verify a person, honest play, trusted time, authorship, facilitator approval, or
anti-cheat compliance. `/results` is a local, memory-only review and CSV workspace—not centralized
result ingestion.

## Storage and privacy posture

- **Scenario JSON and app preferences:** browser local storage today, with export/import as the
  escape hatch.
- **Media bytes:** content-addressed storage; OPFS files where supported, IndexedDB metadata and
  Blob fallback otherwise. Reads re-hash and fail closed.
- **Play logs:** local only; they are not embedded in `.cynario` files.
- **Protected-source provenance:** stored separately from author-editable Scenario JSON; never stores
  passwords or derived decryption capabilities.
- **Current lifecycle observation:** in-memory status for the current browser session, keyed by canonical
  source URL and kept separate from source subscriptions and immutable import lineage.
- **AI Context Pack:** assembled locally. Guidance is not required; only guidance actually entered
  and left selected may be included. Optional seven-day retention stores normalized guidance only,
  not context selection, assembled pack bytes, or returned results.
- **AI edit kit:** assembled locally from the canonical Scenario, including complete Scenario
  plaintext; the exact inclusion and exclusion list is in
  [AI Context Pack and Scenario-change boundary](./architecture.md#ai-context-pack-and-scenario-change-boundary).
  Authored sensitive text and URLs are not scanned or redacted.
- **Presentation history:** kept in local exact-run records outside the Scenario; it leaves the
  browser only through the explicit copy/download paths listed in the
  [Presentation Event Log](./presentation-event-log.md#explicit-egress-paths).

Local-first does not mean device-compromise-proof. Plaintext opened in the browser is available to
the origin, device user, and privileged extensions; browser storage is not a substitute for full-disk
or account security.

## What Cynario deliberately is not

Cynario is not another opaque corporate-LMS package format. The portable source is readable,
diffable JSON; the runtime is the browser; content uses constrained markup; and file portability
remains available even when network services fail.

Cynario may later integrate with learning systems, but the core will not become dependent on them.
The optional future **lightweight LMS** boundary is a service layer for account-backed identity,
assignments, cohorts, centralized completion ingestion, reporting, audit, and server-enforced
authorization. It will consume portable Scenario and evidence contracts rather than redefine their
local-first core.

## Release scope

`main` contains the six-Mode authoring/player foundation, local Scenario Home, encrypted sharing,
live collaboration, Marketplace federation, the complete protected-media flow, AI Context Pack,
portable-result workspace, tabletop-led canonical use-case pages, Scenario-owned portable covers,
spoiler-safe Marketplace presentation with plain and protected cover publication, the Presenter with
audience viewing, AI facilitation copy, and audit reports, and SCORM 1.2 export. Incremental AI
authoring accepts only `scene.add`, `scene.update`, `output.add`, and `path.connect` through
[`cynario-scenario-change/1`](../schemas/cynario-scenario-change-v1.schema.json). Existing owned
Scenarios can prepare a deterministic local AI edit kit from Scenario Home or Builder; broader
operation families remain unshipped. See the
[change-set design contract](./data-model.md#scenario-change-sets-separate-intent-contract)
for the shipped/deferred boundary and [`current-status.md`](./current-status.md) for the exact release
and verification ledger.

## Name origin

**Cynario** combines “cyber” and “scenario” and is pronounced like “scenario.”
