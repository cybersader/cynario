<div align="center">

<img src=".github/assets/cynario-logo.svg" alt="Cynario logo" width="112" height="112" />

# Cynario

### Choose-your-own-adventure, rebuilt for learning.

Author branching scenarios as a graph, play them as a story, and move them between people or organizations without making a hosted LMS the center of the system.

[![CI](https://github.com/cybersader/cynario/actions/workflows/public-ci.yml/badge.svg)](https://github.com/cybersader/cynario/actions/workflows/public-ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](./LICENSE)

[Quick start](#quick-start), [Product flow](#the-product-flow), [Status](#status-without-the-hand-waving), [Self-hosting](#deployment-self-hosting-and-sso), [Documentation](#documentation)

</div>

---

[Open Cynario](https://cynar.io), [Start building](https://cynar.io/builder/), [Browse examples](https://cynar.io/marketplace/), [Explore use cases](https://cynar.io/use-cases/)

## What Cynario is

Cynario is a local-first builder and player for workplace decision scenarios: facilitated tabletops, security practice, onboarding, compliance, teaching, support, safety, and branching stories. A facilitated tabletop is the clearest first example, not the limit of the product. The founder-led [About essay](./src/pages/about.astro) explains the product purpose: people can learn by making a choice, seeing what follows, replaying another path, and comparing the changed result.

- **Builder**: arrange Scenes on a visual graph, write markup, add rules, and connect paths.
- **Player**: run the scenario as a focused narrative with choices, state, scoring, media, and deterministic replay.
- **Scenario**: one complete, canonical portable JSON document, exported as `.cynario` rather than an opaque LMS package.
- **Marketplace**: the built-in Examples source currently contains three playable bundled starters plus four display-only previews. The playable starters are the featured **Technical IR Tabletop**, **Spot the Phish**, and **Phishing Triage: The Monday Inbox**. Independently operated static sources can add more content; only entries with resolvable Scenario content expose Add & play or Fork through the ordinary import gate.

The first workplace loop is simple: a facilitator builds a tabletop, shares a protected Scenario link and password separately, participants play in their browsers, and result files return through a channel the group already uses for local review. No account or hosted LMS is required for that loop.

A Scenario is a graph of Scenes. Each Scene uses one markup-centric source, while authoring Modes provide friendlier projections over it: **Decision, Slides, Quiz, Video, Image, Custom**. Bindings read state; Logic Blocks write it; the playthrough log is the runtime source of truth.

Start with [the mental model](./docs/concepts/00-mental-model.md) or the [architecture](./docs/architecture.md).

## From a branching map to a playable experience

![Cynario Builder showing the fictional Spot the Phish scenario with five scenes, five connected paths, and failure and success endings](.github/assets/builder-overview.png)

**See the whole story.** Connect scenes on the Builder graph and follow how each choice leads to a different outcome.

![Cynario Player showing Monday Morning from Spot the Phish with a split decision layout and two response choices](.github/assets/player-preview.png)

**Focus on the decision.** The Player turns the same scenario into a readable experience, one scene and its choices at a time.

![Cynario Marketplace showing playable starter scenarios, category filters, and source controls](.github/assets/marketplace-preview.png)

**Start from working examples.** Browse bundled starters or connect your own static catalog, then play or fork directly in your browser.

All screenshots show the current public beta (`v0.9.0-beta.1`) with authored, fictional examples rather than a real team or incident.

## The product flow

### 1. Create and validate

Build a scenario on the graph canvas, choose the right Scene Mode, and test individual Scenes or the whole run. Imported content is never trusted because of where it came from: scenario files pass a fail-closed inspection and migration path, logic executes in an allow-listed non-`eval` interpreter, and rendered markup passes through the sanitizing sink.

**Create with AI** is the provider-neutral out-and-back option. **Copy instructions** works immediately with no briefing form; optional guidance and **Choose what to include** can remove or restore context. The capability guide, tested fictional example, and full Scenario JSON Schema are selected by default, while authoritative lifecycle and change-set rules are always included. Cynario prepares everything locally and acts only when you explicitly copy the instructions or export the deterministic AI Context Pack ZIP/directory with its SHA-256 manifest.

The initial return is one complete canonical `.cynario` baseline. **Import AI result** remains independently available and sends it through the ordinary untrusted Import gate. After that baseline is saved, Cynario shows an app-assigned continuation target (exact Scenario ID, schema version, and content fingerprint) to copy into the same conversation. One or many loose `.cynario-change` follow-ups can then enter the separate local review gate; Cynario parses and orders dependencies, preflights against a clone, validates the complete result, previews the semantic changes, asks for confirmation, and saves the whole batch as one undo/redo transaction. This first slice accepts only [`scene.add`, `scene.update`, `output.add`, and `path.connect`](./schemas/cynario-scenario-change-v1.schema.json). A change set is intent for an already-saved Scenario, not a complete Scenario or replacement for `.cynario`.

For an existing owned Scenario, **Prepare AI edit kit** is available from Scenario Home and the Builder app menu. Opening it checks protected-source provenance and prepares one deterministic local snapshot in memory; it does not copy, download, call a provider, or mutate Scenario/history state. The copy payload and ZIP carry the complete canonical plaintext Scenario; the exact inclusion and exclusion list is maintained in [AI Context Pack and Scenario-change boundary](./docs/architecture.md#ai-context-pack-and-scenario-change-boundary). Authored prose, URLs, and asset references are included as written without secret scanning or redaction. Copy and download are separate explicit gestures; each protected-source transfer requires a fresh confirmation. Stale rejection can prepare a fresh current kit, and successful apply can prepare the exact committed result for the next turn. The ZIP is context packaging, not importable `.cynario-changes.zip` input. Cynario does not call a provider, host a chat pane, or grant generated content a privileged path.

### 2. Protect and export

Export a portable `.cynario` file or create an encrypted share link. Share-link encryption happens in the browser with AES-256-GCM; the ciphertext and key live after the URL `#`, so the fragment is not sent to the web server. The recipient decrypts locally, sees the import inspection result, and explicitly chooses whether to save, play, or edit.

An encrypted link is a **bearer capability**: anyone with the complete link can open it. It is not recipient identity, revocation, or DRM.

### 3. Publish a static source

For an organization or community catalog, the shipped publisher turns a directory of `.cynario` exports into a plain source:

```text
index.json
content/<scenario-id>.json
assets/<sha256>.<png|jpg|webp|avif>  # only when a verified Scenario cover is available
```

The canonical signed Scenario JSON remains the signing subject. A `.cynario.zip` is the publisher input/transport that carries available content-addressed assets; public cover bytes are projected separately into the index and are independently bound by MIME, file magic, and SHA-256.

Or, in protected mode, it emits a public bootstrap plus opaque encrypted objects. The legacy scenario-only CLI writes catalog v1; the in-app **Protect & share** workspace writes catalog v3 and includes uploaded media plus Scenario-cover metadata as authenticated encrypted content. Consumers remain compatible with catalog v1 and v2:

```text
index.json
objects/<random-id>.cynenc
objects/<opaque-media-id>/00000000.cynenc
```

Serve either directory over HTTP(S). A source may live on a different origin from the Cynario app, but the browser then needs CORS permission for the index, Scenario files, and public cover assets. A public cover URL must share the index origin; Cynario fetches it without credentials, refuses redirects or origin changes, and requires the declared passive-raster Content-Type, file magic, and SHA-256 before creating a Blob URL. Same-origin app + source hosting avoids CORS and is the recommended private-SSO posture.

Plain remote content files have SHA-256 hashes. Protected sources hash exact ciphertext and keep catalog metadata, Scenario content, cover metadata, and included uploaded media encrypted until unlock. Publishers can sign exact bytes with Ed25519. Recipients may pin the publisher's public key, and self-hosted deployments can require hashes or signatures in `config.json` for normal static sources.

```bash
bun run federation:keygen -- --out org.federation-key.json
bun run federation:publish -- \
  --in ./scenarios \
  --out ./published \
  --base-url https://training.example/scenarios \
  --name "Example Org" \
  --trust org \
  --key org.federation-key.json

# Password-capability campaign source; password is read from a protected file,
# never from an argv value or campaign URL.
bun run federation:publish -- \
  --protected \
  --in ./scenarios \
  --out ./protected-campaign \
  --base-url https://training.example/campaign \
  --source-id example.security-month \
  --revision 2026-10 \
  --name "Security Awareness Month" \
  --trust org \
  --password-file ./campaign-password.txt \
  --key org.federation-key.json
```

Authors can also open **My scenarios → Protect & share** for the guided Choose → Protect → Package → Verify & share workflow. It blocks missing uploads, generates or accepts a password, signs locally, creates a ciphertext-only package, and verifies the hosted source. A one-Scenario flow produces a Scenario-targeted participant link; a multi-Scenario package keeps the package link and exposes one targeted link per Scenario behind **Share one Scenario at a time**. **Copy participant instructions** includes the link and result-return steps, but never the password or publisher pin.

Participants open `/campaign#source=<encoded-index-url>&entry=<scenario-id>` and enter the separately shared password locally. The compatibility route presents a generic Protected source surface, verifies any pinned signature before Argon2id work, decrypts the catalog and selected Scenario under strict size/hash limits, and sends Scenario plaintext through the ordinary import inspection gate. Unknown Scenario targets fail closed without showing or saving another Scenario. **Add to My scenarios** and **Open & play** share the same safe path; catalog-v3 media and covers is authenticated and committed locally before Play. Tab-only unlock is the default; an opt-in browser-profile remember choice stores only a device-key-wrapped root capability in IndexedDB, never the password.

**Manage Sources** recognizes protected bootstrap URLs separately from plaintext Marketplace indexes and opens them through the local unlock flow. Deploy-time URL sources can use `sourceKind: "protected"` with an independently pinned publisher key and integrity policy. Passwords and unlock capabilities are never stored in source configuration. Signatures prove that fetched bytes match a pinned publisher key; they do **not** prove that a Scenario is safe, so the normal import gate still runs. Password-capability sources remain transferable bearer capabilities, not identity, revocation, DRM, assignment, or centralized completion collection.

### 4. Add, trust, play, or fork

In **My scenarios**, a card body opens the local Scenario Home while direct Edit and Play shortcuts remain available. Scenario Home shows local identity, current-run context, a read-only Narrative Map, progressive details, transfer actions, duplicate/delete, **Prepare AI edit kit**, and **Apply AI changes**. Change review remains Builder-owned rather than inline; Scenario Home's edit-kit action prepares current local context only after the explicit click.

A Marketplace source can be added from a URL or file. Adding a source and trusting it are separate actions: trust controls whether its entries appear on the normal shelf, never whether the sandbox or validation rules apply.

Entries are source-qualified so colliding Scenario IDs from different catalogs remain distinct. Cards use the Scenario-owned cover when verified, otherwise a deterministic app-owned abstract fallback based only on listing identity and sanitized Scene-Mode presence. Cards never expose real topology, labels, paths, endings, rules, variables, or structural counts. The detail page resolves and inspects readable structure only after **Reveal Scenario structure (spoilers)**.

**Add & play** resolves the exact source entry, passes it through the ordinary inspection boundary, saves one local copy in **My scenarios**, and opens Player. A later visit offers **Play saved copy** instead of adding a duplicate. **Fork a fresh copy** always creates a new editable local copy. These actions may fetch the selected source but do not upload the local copy; source lineage is a separate sidecar, not a trust or provenance claim.

### 5. Share a result by file

After a real terminal run, the completion surface keeps outcome and replay controls primary, then offers one compact **Share result** action. Inside that reveal, **Download result file** creates one deterministic signed `.cynario-result`; the participant shares the file through a channel they choose, and nothing is uploaded. **Send to facilitator** remains reserved for a future configured destination. Anonymous is the default; **Name or participant code** is optional and explicitly self-asserted. A collapsed **What’s in the result file?** disclosure explains that the file carries a privacy-minimized route and completion/outcome/score summary, client-clock times, a stable Scenario content fingerprint, and a public device-signing key while excluding captured learner input, final variables, Scenario prose/media, protected-source details, and private keys.

A facilitator opens **My scenarios → Review result files**, copies the optional collection message if useful, then chooses or drops several files. Accepted rows stay in import order and group by exact Scenario fingerprint. Each Scenario summary shows accepted and scored counts, the average finite score when available, outcome counts, reviewed count, and results needing attention, without rankings or a leaderboard. The workspace uploads or silently persists nothing, skips duplicate result IDs, clears on reload, and exports formula-safe row-level CSV. A valid device signature means the bytes are unchanged since that included browser key signed them; it does not verify a person, trusted time, honest play, authorship, facilitator approval, or anti-cheat compliance.

### 6. Collaborate live

Encrypted share links and desktop live collaboration are shipped. A session can use direct browser-to-browser WebRTC, a self-hosted signaling/TURN path, or the self-hosted encrypted WebSocket room relay for restrictive networks. Presence, bounded hostile-peer handling, resilient custody/rejoin, graph synchronization, and optional Yjs prose convergence are implemented.

The session content remains end-to-end encrypted, but transport operators can still observe network metadata such as connection times, addresses, room identifiers, and traffic volume. Collaboration links are transferable capabilities, not account-backed authorization.

### 7. Put it on a website; add infrastructure only when needed

Cynario's production artifact is static. Publish `dist/` to a static host with **zero runtime containers**, or run the repository's nginx image as **one app container**. The default container needs no database, environment variables, or mounted config. A deployment platform may build a public website from a private repository through scoped provider access; changing repository visibility is a separate disclosure decision.

A mounted `/config.json` can pin organization sources, public publisher keys, integrity policy, and collaboration endpoints. The browser fetches this file, so it is not a server-side secret store. For coarse access control, put an OIDC-authenticating reverse proxy in front of the app and same-origin private source files. The browser app still has no in-app identity, assignments, per-user ACLs, authenticated completion attribution, or server-enforced no-download policy.

Start with [Production deployment](./docs-site/src/content/docs/guides/self-hosting/production-deployment.mdx), then use the [deployment map](./docs-site/src/content/docs/guides/self-hosting/deployment-map.mdx) only if you need pinned content, SSO, an air gap, or collaboration infrastructure.

## Status, without the hand-waving

Cynario is in public beta (`v0.9.0-beta.1`).

| State                                      | Capability                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Shipped on `main`**                      | Graph Builder and log-as-truth Player; Decision, Slides, Quiz, Video, Image, and Custom Modes; local Scenario Home with current-run context, Narrative Map, transfer and lifecycle actions; logic/effects and computed variables; import hardening; canonical `.cynario` Scenario files and asset-bearing `.cynario.zip` transport; encrypted share links; desktop live collaboration; static federated Marketplace sources; hash and optional pinned-key signature verification; Scenario-owned portable covers; spoiler-safe Marketplace presentation; plain-source verified cover publication; protected catalog-v3 Scenario/media/cover publishing and participant Add/Play; protected-source registration/configuration; provider-neutral **Create with AI** from a complete baseline through exact-target `.cynario-change` follow-ups using only `scene.add`, `scene.update`, `output.add`, and `path.connect`; local-only **Prepare AI edit kit** for owned Scenarios with explicit copy/ZIP transfer, protected-source disclosure, stale refresh, and exact committed-result next-turn handoff; signed `.cynario-result` export and local non-ranked review; **Add & play → Play saved copy** with fresh Fork semantics; signed source-level lifecycle for plain and protected URL sources; inform-only lifecycle notices and withdrawn-Add confirmation; explicit replacement handoff through the ordinary Add/trust/pin flow; compact **Share result → Download result file**; deterministic same-origin Video Mode harness; **Present** with a locked same-device participant window, a Slides adapter, read-only audience viewing (trusted-group pilot), manual **Live AI facilitation** copy with no provider call, and local **Recover / audit** bundles and readable reports; single-SCO **SCORM 1.2** export; self-hosted container/config; reverse-proxy SSO pattern; self-hosted collaboration relays. |
| **Experimental / non-default**             | Mobile authoring variants remain behind settings and are not the primary supported authoring experience.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **Later governance slices**                | Protected rotation actions, publisher-key handover, identity continuity comparison, and broader operator policy controls.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **Future optional authenticated services** | Account-backed identity, assignments, cohorts, centralized result ingestion, reporting, audit, revocation, and per-user/group server authorization. The PlayLog and portable result are useful evidence infrastructure, but Cynario is not yet an LMS.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

See [current status](./docs/current-status.md) for the release-qualified status story.

## Security and trust boundaries

Cynario keeps several ideas deliberately separate:

- **Encryption** protects content from parties that do not hold the capability. It does not stop an authorized browser user from copying, forwarding, inspecting, or photographing plaintext.
- **Hashes** detect changed bytes.
- **Signatures** prove that accepted bytes correspond to a signing key. A separately pinned key can provide publisher-key continuity, but it does not independently prove the human or organization controlling that key, authorship, approval, or safety.
- **Marketplace trust** controls visibility and defaults. It never weakens validation or sandboxing.
- **Reverse-proxy SSO** protects an origin. It does not give the static app a user identity or create per-scenario authorization.
- **Local play logs** support deterministic replay. A completed run can produce a privacy-minimized signed result, but its optional label is self-asserted and its device key does not prove learner identity, honest play, or trusted time. Account-backed attribution and centralized ingestion still require a future authenticated service.

See the [security analysis](./docs/security-analysis.md), [determinism and security guide](./docs-site/src/content/docs/architecture/determinism-and-security.mdx), and [Marketplace trust guide](./docs-site/src/content/docs/guides/marketplace/index.mdx).

## Quick start

Install [Bun](https://bun.sh) and a current version of Node.js. Start from a reviewed checkout of
[cybersader/cynario](https://github.com/cybersader/cynario) for local development.

```bash
cd cynario
bun install
bun run dev
```

Open `http://localhost:4321` and choose **Open playground** for an editable tour of Cynario, or create/import your own Scenario.

```bash
bun run test        # full test suite
bun run build       # type-check + production build
bun run docs:build  # public documentation build
bun run help        # grouped command reference
```

## Deployment, self-hosting, and SSO

The smallest production shape is either a static host serving `dist/` or one app container. Both serve `/LICENSE.txt` and `/THIRD-PARTY-NOTICES.txt`. The nginx image also keeps copies in `/usr/share/doc/cynario/`.

The guided setup is only needed when you want a mounted organization config or generated Docker/TrueNAS artifacts:

```bash
bun run setup:self-host
```

Operator guides:

- [Production deployment](./docs-site/src/content/docs/guides/self-hosting/production-deployment.mdx)
- [Deployment map](./docs-site/src/content/docs/guides/self-hosting/deployment-map.mdx)
- [Docker & Compose](./docs-site/src/content/docs/guides/self-hosting/docker.mdx)
- [Organization content distribution](./docs-site/src/content/docs/guides/enterprise/content-distribution.mdx)
- [Static federation publishing](./docs-site/src/content/docs/guides/enterprise/federation.mdx)
- [SSO gate](./docs-site/src/content/docs/guides/enterprise/sso-gate.mdx)

## Tech stack

Astro, Svelte 5, TypeScript, Svelte Flow, Tailwind CSS, Markdoc, CodeMirror, reveal.js, Web Crypto, Ed25519, Trystero/WebRTC with optional relay, Yjs, localStorage/IndexedDB/OPFS/export-import, static hosting. See [Architecture: Technology stack](./docs/architecture.md#technology-stack) for the maintained table.

## Documentation

- [In-app documentation source](./src/content/docs/)
- [Overview](./docs/overview.md)
- [Concepts](./docs/concepts/)
- [Architecture](./docs/architecture.md)
- [Data model](./docs/data-model.md)
- [Player Modes](./docs/player-modes.md)
- [Create with AI](./docs-site/src/content/docs/guides/ai-context-pack/index.mdx)
- [Marketplace, Protect & share, and source trust](./docs-site/src/content/docs/guides/marketplace/index.mdx)
- [Portable result evidence](./docs-site/src/content/docs/guides/result-evidence/index.mdx)
- [Decisions](./docs/decisions.md)
- [Current status](./docs/current-status.md)

See the [public roadmap](https://cynar.io/roadmap/) for upcoming work.

## Feedback and security

[Report a bug](https://github.com/cybersader/cynario/issues/new?template=bug_report.yml), [Request a feature](https://github.com/cybersader/cynario/issues/new?template=feature_request.yml), [Browse open issues](https://github.com/cybersader/cynario/issues)

[Submit a fictional Scenario for review](https://github.com/cybersader/cynario/issues/new?template=scenario_submission.yml). Posts and attachments are public immediately.

For security concerns, please report privately using [SECURITY.md](SECURITY.md).

> **Issues are public.** Do not include real procedures, sensitive scenario content, share links, room links, or passwords in a report.

## License

The code is licensed under the [Apache License 2.0](./LICENSE). The **Cynario** name, logo, and official marketplace are not granted for branding derived or competing services; fork and self-host the code under your own name.
