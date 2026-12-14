# Current Status: read this first

> **Last updated:** 2026-09-28, **Current `main` merge:** `b1f05b55` (merged 2026-09-28; Markdoc literal-tag withholding). Several changes landed after the previous baseline; see section 1 and the roadmap Changelog for their evidence. **Previous baseline:** `1908764` (merged 2026-09-05T15:43:43Z from candidate `f5ba1801`; 53/53 checks PASS; postmerge CI PASS). Prior baseline: `7ad10da`. Presenter Slice 4 remains at `27df593`. Full ledger: the living roadmap's Changelog.
>
> **Historical release baseline:** Scenario 3.0 spatial-authoring Release B remains implemented and deployed at `3cf96b4`; Scenario 2.1 remains preserved at rollback commit `5e74e2b`. Release B is shipped and published. Exact-head CI run passed, sensitive-content guard run passed, and Cloudflare Pages deployed exact commit `3cf96b4`. That evidence remains valid historical proof for `3cf96b4`, not equivalent deployment proof for current HEAD.
>
> **Production proof (`1908764`, historical):** A Cloudflare check (via GitHub Checks API, not the direct Cloudflare env API) confirms deployment at 15:46:09Z serves the exact merge; canonical `cynar.io` Home/Builder hashed JS/CSS asset paths and SHA256 bytes match. Desktop/touch-mobile Home, Open Playground, direct Builder, and desktop Marketplace fork pass with zero errors; the external-URL Presenter gate passes at 1280/390.
>
> **Current phase:** After `1908764`, `main` added run-aware Live AI facilitation and the public flagship tabletop, improved tabletop facilitation and slide display, the reusable `briefing-v1` tabletop briefing, read-only audience viewing and Presenter context copy, audit-evidence and participant recovery, the readable audit report, and Markdoc literal-tag withholding. The previous baseline shipped Decision presentation defaults/Scene overrides, local Display width/density, Preview zoom/Fit, a refreshed Playground, safe-operation AI import with one Undo/Redo and normal Back/result feedback (shared Lite/full), exact presentation-run End/Remove/invalidation, and manual provider-neutral facilitator context transfer with strict response checks. Safe-import real-UI Apply/Back/result/Undo/Redo/reload passes at 1280/900/390 touch (390 deliberately routes through the existing More → Full editor). Persisted-state equality intentionally excludes only the autosave `meta.modified` stamp; default-Lite notice coverage is CI/local only, not yet a proven live transaction journey. **Not yet shipped:** Full Scenario edit (the separate destructive Scene/Path add-update-delete format) remains design-complete but not built; Image/Video Presenter adapters, provider integrations, ZIP context download, response-file intake, and full-runtime export remain deferred; StyleX migration remains the confirmed midterm direction, not started. Maintainer acceptance on real devices and in tabletop exercises remains unconfirmed.

This is the “drop a fresh agent here and they go the same direction” handoff. Pointers over prose; historical commit-level detail stays in the living-roadmap Changelog.

---

<a id="0-immediate-release-and-owner-queue"></a>

## 0. Immediate release and maintainer priorities

1. **Complete Player presentation and Preview zoom.** _(Decision width/density/choice placement and local Preview zoom/Fit shipped.)_ Review the full-background/full-bleed design with maintainers before adding layout vocabulary beyond the approved Decision width, density, and choice placement controls; then implement the product → user → Scenario-per-Mode → Scene cascade and local Preview zoom.
2. **Make facilitation ready for first practice.** _(Shipped: exact presentation-run End/Remove, run-aware Live AI facilitation, facilitator context and section copy, recovery and audit evidence.)_ Add confirmed exact-run revoke/delete on Scenario Home and expose the provider-neutral base-context plus deliberate in-run facilitator AI update workflow without automatic transfer or participant display.
3. **Verify safe and full AI-edit paths.** Browser-prove the existing `cynario-scenario-change/1` Builder importer, keep it frozen as the safe format, and freeze a separate public name/version before implementing destructive Scene/Path deletion and rewiring.
4. **Do not begin the first in-practice tabletop yet.** Preserve the flagship privacy boundary: do not copy private source notes, inventories, names, incidents, systems, or procedures into the repository.
5. **Keep Presenter Slice 2 release evidence exact.** Implementation `f22f58b` merged at `b63c33b`; local verification and independent review pass. GitHub-hosted CI/guard jobs did not start because of the account billing/spending-limit block, so they provide no code conclusion. Cloudflare Pages deployment passed for the exact merge.
6. **Keep `5e74e2b` as the Scenario 2.1 rollback floor.** Release B is intentionally breaking; do not rewrite or squash the stable rollback point into the schema-major release.
7. **Keep continuing validation bounded.** The production YouTube-provider CSP policy was resolved on 2026-08-16 (`07ffe4ed` allows `https://www.youtube.com` and `https://www.youtube-nocookie.com` behind the **Load video** consent gate). Run one real-LMS validation when feasible, and have maintainers test Marketplace before choosing the next improvement.

Likely Marketplace candidates after the shakedown:

- real default catalog supply;
- exact per-entry release and update identity;
- a trust-complete whole-index signature/sequence/last-good boundary;
- publisher/project/version surfaces;
- moderation and organization curation.

Separate decisions for maintainers: Marketplace collection naming; raw/Custom wording; LICENSE copyright line; mobile variant decisions.

### Public About and use-case truthfulness slice

- The founder-led `/about` essay and public use-case cleanup shipped (`f98f1bc`, merged at `f0628ab`).
- All ten canonical routes remain generated from `src/pages/use-cases/[slug].astro`, with tabletop first and marked **Start here** rather than “Lead use case.” No slug, redirect, or URL changed.
- Public availability uses exactly **Playable starter**, **Buildable now**, and **Scenario idea**. Only `security-drills` and `gamified-learning` expose direct starter actions.
- The two verified starter coordinates are `examples/sample-phishing-demo` (**Spot the Phish**) and `examples/sample-phishing-logic` (**Phishing Triage: The Monday Inbox**). Display-only onboarding, safety, compliance, and communication previews remain non-runnable.
- The homepage and `/use-cases` share one card projection. Fictional ready-made Remix cards and generic Marketplace CTAs were removed; every detail route now separates shipped support from what remains external.
- Permanent browser proof runs at **1280×900**, **900×900**, **768×900**, **390×844**, and **375×812** across About, home, the hub, and all ten detail routes, and the gate is included in the CI browser matrix. It verifies route/status truthfulness, light/dark substantive-text and availability-label contrast, visible focus, mobile 44px key targets, reduced-motion-safe static About art, no horizontal overflow, exact Play saved-copy reuse, exact Marketplace-detail return coordinates, and fresh-fork Remix behavior with no console/page/same-origin resource failures.
- This slice reuses the existing Marketplace inspection, persistence, lineage sidecar, rollback, Player-origin, and fork paths. It does **not** redesign Marketplace cards, detail pages, shelves, filters, sources, or trust presentation; it adds no Marketplace entries and does not enable the dormant official source.

### Release B shipped boundary

- `SCHEMA_VERSION` and the generated current contract are `3.0`; frozen `schemas/cynario-v2.schema.json` remains the historical 2.x contract and rollback companion.
- Image and Video share normalized `0..1` rectangle/polygon geometry. Polygons contain 3 to 64 object points, derive their bounds, and keep geometry presentational to the ordinary Output → Rules/effects → Path/runtime → PlayLog pipeline.
- Both spatial Modes expose **Browse, Rectangle, Polygon, Lasso**, deliberate touch, keyboard point completion/cancel/undo, settled pointer vertex movement, Arrow/Shift+Arrow nudging, and precise numeric rectangle/vertex editing.
- Valid 1.x/2.x receipts migrate through the version ladder; malformed current geometry and future major 4+ fail closed. New saves and plain, ZIP, source-bundle, federation, protected, AI Context Pack, and SCORM emissions are canonical Scenario 3.
- Fresh-Scenario canvas-card **Add path** arms the existing click-to-connect state immediately, so the next node click completes the Path.
- Final local evidence at `3cf96b4`: **268/268 Vitest files**, **4,121 passed**, **19 expected failures**, **39 skipped**; Astro check **522 files, 0 errors, 13 established hints**; schema sync, ESLint, changed-file formatting, diff checks, **59-page** production build, native/Starlight docs verification, and sensitive scan over **1,306 tracked files**; Image, Video, desktop, mobile, Protect, protected-media, federation, AI Context Pack, and SCORM browser/E2E gates green. Mobile reported **0 hard failures** with the six established authoring tap-target allowlists.
- Current local SCORM 1.2 proof: deterministic ZIP `sha256-02351d143a70c72f77ae7b1e5bd16b14d5123032e812fd6655c0d72b1f128c36`; canonical Scenario fingerprint `sha256-e3fe5b4c62770b033b37a783958591b56c517ee2c748407698c738b0633a6b66`. This remains local emulator evidence, not Moodle, SCORM Cloud, commercial-vendor, or production-suitability proof.

---

## 1. Current shipped baseline

### Authoring and runtime

- **Six Scene Modes:** Decision, Slides, Quiz, Video, Image, Custom.
- One graph runtime owns Outputs, gates, ordered effects, edge resolution, typed input, variables, computed values, loops, once behavior, PlayLog, Back, and replay.
- Markdoc is the default declared authoring engine; legacy and remark remain supported where selected.
- **Image and Video spatial authoring:** normalized rectangles and polygons, click-point and lasso creation, accessible stage/numeric vertex editing, shared Output behavior, ordinary-control fallback, and portable assets under Scenario 3.0.
- **General facilitation metadata:** every Scene Mode can author free-form perspective context, presenter notes, and separate AI guidance from a universal Inspector lens. Builder Settings manages bounded inline support documents and a future runtime-sharing default. Ordinary Player output omits these fields, but complete Scenario artifacts preserve them.
- **Presenter Slice 3 shipped core:** owned Scenario Home keeps ordinary Play separate and adds Present. One persistent shell controls one named same-origin participant window by narrow intents; the locked participant Player remains the sole gameplay/recording authority. Exact-run sidecars preserve facilitated play, timer, and append-only history without changing Scenario JSON.
- **Presenter Slice 4 shipped (`694dac5`, merge `27df593`):** Slides adds participant-owned H/V Mode state, authored Slide grid/list collection, confirmed Previous/Next plus direct authored-coordinate selection, Event Log v2 target-only `slide.shown`, target-only opaque rendering, resolved current/next semantic previews, current subslide notes, and a final-only zero/one exit. Authored source alone defines fixed topology. Legacy/remark conditionals may span separators before their output is bucketed into those surfaces; Markdoc Slides conditionals remain unsupported. Runtime bindings are literal inert text, authored Markdown stays active, and no authored/runtime section payload can add Reveal topology. Slice 4 itself excluded remote participants, voting/input, fragment stepping, Image/Video adapters, media commands, runtime/AI transfer, and AI responses; later changes added read-only audience viewing and manual AI facilitation copy (below), while voting/input, fragment stepping, Image/Video adapters, and media commands remain excluded.
- **Run-aware Live AI facilitation (`e83b2b1b`, refined in `c936a0bf`):** the Presenter **Live AI facilitation** panel prepares a `cynario-facilitation-run-context/1` package from the exact current run (setup, retained PlayLog, captured/computed values, timer, and full durable shown history). The facilitator reviews the disclosure, consents, and copies it; Cynario makes no provider or network call. An optional pasted `cynario-facilitation-response/1` updates only in-memory advice and a participant-safe draft. **Prepare facilitator context** copies authored context only, and the **World reference** panel shows support documents and current Scene guidance.
- **Reusable tabletop briefing (`aa5e6561`):** the public flagship tabletop uses the versioned `briefing-v1` Slides preset (`src/lib/slides/briefingTheme.ts`).
- **Read-only audience viewing (`511a2534`):** a trusted-group pilot `/audience` link lets remote devices view only the current confirmed Slides or Decision surface over the collaboration transport, encrypted and host-signed, with viewer-local fit/zoom/text size. Protected-source Scenarios are blocked. **Copy Confirmed Events** copies the current run's durable shown events.
- **Recovery and audit evidence (`35c9b41e`, `9e81364a`):** participant recovery, persisted transitions, audience end delivery, and a **Recover / audit** page (`/scenarios/recovery`) that downloads a local `cynario-presentation-audit/1` bundle and a readable `cynario-presentation-audit-report/1` Markdown report (observer-safe by default; full-facilitator requires confirmation). These are local records, not attendance or compliance proof.
- **Markdoc literal-tag withholding (`b1f05b55`):** a malformed conditional-family Markdoc tag that would print literally now withholds the whole body behind the fail-closed notice; authors see **Malformed tags** in the Adoption panel.
- **Release verification:** The maintainers' release procedure covers CI and documentation checks.

### Local authoring and library navigation

- **Scenario Home is shipped at `05f034d`.** A My scenarios card body opens `/scenarios/detail?id=<local-id>` while direct Edit and Play shortcuts remain.
- The local detail surface shows local identity, cover and facts, current-run context, read-only Narrative Map, progressive content/state/origin/technical details, transfer actions, duplicate, delete, and explicit missing/corrupt/storage/run states.
- **Prepare AI edit kit** dynamically loads the local packaging modal from Scenario Home or the Builder app menu. **Apply AI changes** launches the Builder-owned review modal. Scenario Home still does not contain inline change review, opening-Scene preview, multi-run analytics, or source polling.

### Distribution, Marketplace, and collaboration

- A complete `.cynario` file is the canonical portable Scenario document.
- A `.cynario.zip` is an asset-bearing transport bundle around canonical Scenario JSON plus referenced local assets. It is not a second Scenario semantic contract.
- A `.cynario-change` file is intent-only input targeting an already-saved Scenario by exact Scenario ID, schema version, and content fingerprint. It is not complete, independently playable, or a replacement for `.cynario`.
- Encrypted snapshot links, compact ready-peer live invitations, named presence, resilient P2P collaboration, and optional operator-run relay/signaling/TURN paths are shipped with bounded metadata claims.
- Federated and protected sources support trust/pins, protected media/covers, source lifecycle, exact saved-copy revision comparison, protected handoff, and local saved-copy ownership.
- **Marketplace storefront v1:** Featured, New, Updated, Browse-all, categories, publisher tags, Mode/Trust/Duration filters, merged-source badges, Scenario covers, and Marketplace ↔ My scenarios cross-links.
- Marketplace distribution/acquisition and storefront discovery are shipped; the broader maturation program is not complete.

### Creation and portable evidence

- **Create with AI** remains provider-neutral and local-first. Cynario prepares context on the device and makes no provider call; copying or exporting is always explicit.
- The capability guide, valid baseline example, and full Scenario JSON Schema are selected by default and may be deselected. The deterministic AI Context Pack ZIP/directory packages instructions, schemas, examples, and a manifest; it is not a `.cynario-change` batch transport.
- The initial lifecycle step returns one complete canonical `.cynario` baseline through the ordinary untrusted Import gate. After that baseline is saved, the workspace presents the app-assigned Scenario ID, schema version, and current content fingerprint for continuation in the same external conversation.
- One or many loose `.cynario-change` files may be selected together. `cynario-scenario-change/1` still accepts only `scene.add`, `scene.update`, `output.add`, and `path.connect`; `scene.update` may now set or explicitly clear the three bounded Scene facilitation fields, while support documents/defaults remain read-only.
- Dependencies are explicit and ordered. Cynario parses the selected batch, preflights it locally against a clone, validates the complete current Scenario, shows a semantic preview, asks for confirmation, persists the result, and records one undo/redo transaction. Commit-time re-preflight closes races and success returns the result fingerprint.
- Stale fingerprints, malformed contracts, unsupported operations, invalid final Scenarios, live collaboration, and commit-time races fail closed without partial mutation. There is no force, partial apply, last-write-wins, automatic rebase, or `.cynario-changes.zip` import.
- **Prepare AI edit kit** packages any existing owned Scenario from Scenario Home or Builder. It uses the exact app-owned ID, current `3.0` schema, canonical fingerprint, complete canonical plaintext Scenario (including authored facilitation context), entity coordinates, authoritative schemas/instructions, and valid example. Copy and ZIP share the same logical payload.
- Preparation checks protected-source provenance and builds in memory without transfer, provider calls, asset-byte reads, modal storage writes, or Scenario/history mutation. Builder saves only when the open Scenario is dirty or new and stops if persistence fails.
- The kit excludes asset bytes, provenance/Marketplace sidecars, PlayLogs, presentation-event history, runtime/learner/result data, browser-storage contents, provider settings/chat history, app/browser credentials, and unrelated local data. Authored text, URLs, and asset references remain included without secret scanning or redaction.
- Copy and download are separate explicit gestures; protected-source copy and download each require a fresh confirmation. Cancellation retains the prepared kit. Stale rejection offers a fresh current kit, and successful apply offers exact committed-result next-turn context.
- The edit-kit ZIP is context packaging, not an import artifact or `.cynario-changes.zip` batch. A later complete `.cynario` remains a whole-file replacement candidate for ordinary Import review, never a silent merge; Cynario does not ship a dedicated in-place replacement flow.
- `cynario-result/1` provides a privacy-minimized local result file, optional self-asserted label, and device signature without uploading PlayLogs or captured answers.
- Local facilitator review supports multi-file validation and non-ranked per-Scenario summaries without becoming a centralized result service.

### Portable SCORM delivery

- **Export for LMS…** builds one deterministic, self-contained single-SCO SCORM 1.2 export.
- The package carries the existing Cynario Player/runtime, canonical Scenario JSON, package-relative resources, and one copy of each content-addressed asset.
- Cynario keeps branching, convergence, loops, state, ordered effects, typed input, Image, Video, Back, and replay inside one activity. Scenes are not flattened or duplicated into separate SCOs.
- The host adapter projects completion/status, optional score, time, location, and strict bounded resume.
- Portable SCORM export is a delivery capability. Cynario is not an account-backed LMS and does not yet provide rosters, assignments, centralized ingestion/reporting, or learner administration.

---

## 2. Evidence and open validation

| Capability                                     | Evidence held                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Open boundary                                                                                                                                                                                      |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Scenario Home**                              | Implementation `05f034d`, merged at `063c0b3`; local lint, Astro/build, full Vitest, Player-launch, desktop/mobile smoke, Scenario Home E2E, and diff checks recorded in the roadmap Changelog                                                                                                                                                                                                                                                                                                                                                                                     | Inline change review, opening-Scene preview, multi-run analytics, source polling, and broader maintainer feedback                                                                                       |
| **Scenario change sets**                       | Implementation `94832f6`, merged at `274809e`; focused 151/151, Astro/build, full Vitest, AI Context Pack E2E, Scenario change-set E2E at three viewports, Scenario Home E2E, mobile/desktop smoke, lint, formatting, and diff proof                                                                                                                                                                                                                                                                                                                                               | Broader approved operation vocabulary; current-head GitHub jobs blocked before start by account billing; Pages deployed, but no equivalent current-head route/header/version/product smoke proof   |
| **Owned-Scenario AI edit kit**                 | Shipped (`13a2cad`); dedicated E2E, stale and committed-result handoffs, AI Context Pack continuity, schema/build/docs/lint/format proof recorded in the roadmap Changelog                                                                                                                                                                                                                                                                                                                                                                                                         | No embedded provider or privileged whole-file merge path; provider retention and disclosure remain user-governed                                                                                   |
| **General facilitation metadata**              | Implementation `7953b37`, merged at `2bf560e`; schema/validators synced; lint passed; focused 22 files / 410 tests and full Vitest 337 files / 4,740 tests passed; 60-page production static build passed; permanent authoring/no-leak browser gate passed at 1280×900 and 390×844; independent review completed and its four confirmed defects were repaired with focused regression proof                                                                                                                                                                                        | Root Astro diagnostics repeatedly hang beyond ten minutes; GitHub-hosted jobs were blocked before startup by account billing/spending limits; exact production deployment proof tracked separately |
| **Presentation event foundation**              | Implementation `f22f58b`, merged at `b63c33b`; full split Vitest 340 files / 4,766 passed, post-review 7 files / 69 passed, lint, 60-page build, desktop/phone presentation-event browser proof, affected browser gates, docs, sensitive scans, diff/privacy review, and independent re-review; exact Cloudflare deployment passed                                                                                                                                                                                                                                                 | No Mode-specific telemetry, runtime/AI transfer, or structured world model; hosted GitHub jobs did not start                                                                                       |
| **Presenter Slice 3 shipped core**             | Implementation `7344b5d`, merged at `3cce901`; complete Vitest, production CSP/COOP, Presenter/affected browser gates, docs/privacy checks, maintainer acceptance in a real browser, and exact-merge Cloudflare deployment passed; closeout merged at `866aad8`                                                                                                                                                                                                                                                                                                                            | GitHub-hosted jobs remained account-billing blocked before startup; no hosted-job code conclusion exists.                                                                                          |
| **Presenter Slice 4 shipped Slides adapter**   | Implementation `694dac5`, status `f79e5af`, release-gate repair `8097d3a`, merged at `27df593`; local focused repair 4 files / 721 passed and complete Vitest 357 files / 5,152 passed; PR core, guard, complete browser matrix, and final sentinel passed; Cloudflare deployment passed for exact merge; seven core production routes, production headers, byte parity, desktop smoke, and production Presenter two-window proof passed                                                                                                                                           | Image/Video Presenter adapters, fragment/media controls, manual AI facilitation, remote participants, and integrated cross-Mode hardening remain separate.                                         |
| **Public-alpha Slides/progress stabilization** | Implementation `c4c696d`, acceptance status `7dcc653`, merged at `3f1d3f0`; focused 18 files / 234 tests and complete Vitest 230 files / 1,436 tests passed; ordinary Slides desktop/touch, Presenter desktop/mobile, Astro 656/0, production-CSP 62-page build/browser, SCORM, lint/format, sensitive, and diff gates passed. Exact-head PR CI passed every gate; merged-main CI passed after one unrelated Video-authoring timeout cleared on its single rerun. Cloudflare deployment, seven routes, headers, byte parity, and production Presenter desktop/mobile proof passed. | Player-presentation/full-background controls, Preview zoom, facilitated-run revocation, facilitator AI context, full structural AI edits, and real-LMS validation remain separate.                 |
| **Image/Video spatial authoring**              | Scenario 3.0 shipped at `3cf96b4`; exact-head CI/deployment; complete local Image/Video and final-origin Image rectangle/polygon/lasso proof; same-origin final-origin Video spatial/runtime path passed                                                                                                                                                                                                                                                                                                                                                                           | Broader alpha feedback from maintainers; production YouTube CSP policy; touch-native mobile authoring maturity                                                                                                |
| **Marketplace storefront v1**                  | Production-proven shelves, metadata, filters, covers, source badges, cross-links, security boundaries, desktop, and narrow layout                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Catalog supply, exact release identity, whole-index freshness/rollback, publisher/project/version depth, moderation, organization curation, mobile browse, milestone call                          |
| **SCORM 1.2 export**                           | Shipped on `main`; deterministic ZIP; package/XML/ZIP and asset-closure validation; local API/emulator browser journeys for fresh, suspend, resume, Back, changed input, Image, Video, and completion                                                                                                                                                                                                                                                                                                                                                                              | Earlier LMS import reported successful; current package validation on a named LMS remains open. No market-wide compatibility or production-suitability claim                                       |

### Presenter Slice 2 product-merge GitHub Actions boundary

| Gate                     | Product merge `b63c33b` status                                                                                                                                         |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub CI                | Run failed before every job's first step with GitHub's account payment/spending-limit annotation; this is an infrastructure block, not a code-test result              |
| Sensitive-content guard  | Run failed before the guard's first step with the same account payment/spending-limit annotation; local scans passed over 1,452 tracked and 30 changed/untracked files |
| Code conclusion          | Local release evidence and independent review support the merge; no GitHub-hosted current-head test conclusion exists because no hosted job executed                   |
| Product-merge deployment | Cloudflare Pages deployment passed for exact merge commit `b63c33b`                                                                                                    |

### Exact SCORM local proof boundary

- 4,095-character resume envelope: accepted.
- 4,096-character resume envelope: accepted.
- 4,097-character resume envelope: refused; never truncated.
- Browser journeys recorded exactly one `LMSFinish` and one session-time write per tested journey.
- Conformance ZIP SHA-256: `sha256-02351d143a70c72f77ae7b1e5bd16b14d5123032e812fd6655c0d72b1f128c36`.
- Content fingerprint: `sha256-e3fe5b4c62770b033b37a783958591b56c517ee2c748407698c738b0633a6b66`.

`.scorm12-proof/` is ignored local output. The checked-in harness makes the evidence reproducible, but the generated report, diagnostics, screenshots, and exact ZIP are not themselves tracked release artifacts.

### Exact remote status at Release B implementation `3cf96b4`

This table is historical evidence for `3cf96b4`. Do not rewrite it as evidence for `274809e`.

| Gate                           | Result                                                                                                         |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `main` / `origin/main`         | Exact `3cf96b4` before the Release B documentation closure                                                     |
| GitHub CI                      | Run passed schema, full tests, docs, build, and protected-sharing browser proof                                |
| Sensitive-content guard        | Run passed                                                                                                     |
| Cloudflare Pages               | Check passed; deployment served exact `3cf96b4`                                                                |
| Core production routes         | 7/7 returned HTTP 200; CSP and HSTS present                                                                    |
| Production embedded commit     | `Cynario v0.9.0-alpha.1 (3cf96b4)`                                                                             |
| Production Image spatial smoke | Complete rectangle, polygon, lasso, vertex, behavior, fallback, reload, region-action, and 375px proof passed  |
| Production Video spatial smoke | Same-origin spatial/runtime path passed; separate YouTube phase blocked by the then self-only script/frame CSP |
| Local SCORM conformance        | Deterministic rebuild and fresh/suspend/resume/Back/media/completion journeys passed                           |
| Real LMS                       | Not run                                                                                                        |

The correct historical release statement is: **Scenario 3.0 spatial authoring is shipped and exact-head remote guards plus deployment passed at `3cf96b4`. Real-LMS compatibility remains unproven, and the production YouTube-provider policy remains open rather than silently broadening CSP.** (That YouTube policy was later resolved explicitly by `07ffe4ed` on 2026-08-16.)

---

## 3. Current sequence

### NOW: complete first-tabletop readiness

Shipped since this list was written: Preview zoom and Decision presentation defaults, exact-run End/Remove, and the provider-neutral facilitator base-context/in-run update journey. The remaining items stay open.

- Design and implement Player presentation/full-background behavior and local Preview zoom as the next separately accepted release.
- Add Scenario Home exact-run revoke/delete and the provider-neutral facilitator AI base-context/update journey.
- Browser-prove the existing safe AI-change importer, then design the separately named/versioned full structural edit format.
- Keep the large flagship Scenario private and do not begin the first in-practice tabletop until the complete readiness gate passes.

### SHIPPED: public-alpha Slides/progress stabilization

- Ordinary Player and Builder Preview navigate one authored horizontal/vertical Slides topology through visible host controls. Directional arrows retain H/V meaning while Previous/Next remain linear.
- Explicit play-occurrence identity resets consecutive Slides Scenes, Restart, and same-Scene re-entry to the first surface. Empty decks retain a truthful standard-output recovery path.
- Every standard routable button, Continue action, and input Output remains unavailable until the final Slides surface. Fragment content remains visible without rewriting literal fragment-like prose or code.
- Presenter Current/Next preserves participant-confirmed runtime-resolved safe text and formatting while omitting all media with honest placeholders. The static all-slides collection remains authored, scriptless, media-free, and non-authoritative.
- Player, mobile Player chrome, and Presenter expose no misleading percentages; Complete/In progress and internal compatibility fields remain.
- Implementation `c4c696d` and status `7dcc653` merged at `3f1d3f0`. Exact-head PR CI passed every gate; main CI passed after one unrelated Video-authoring locator timeout cleared on its single failed-job rerun.
- Cloudflare deployment serves exact merge `3f1d3f0`. Seven core routes, strict headers, immutable/custom-domain Presenter byte parity, and desktop/mobile production Presenter proof pass.

### SHIPPED: Presenter Slice 4

- The locked participant Player remains the sole gameplay, Mode-state, event, and rendered-content authority. Presenter Previous/Next targets immediate authored neighbors; collection selection may request any valid authored H/V coordinate. ACK alone does not update visible state, and persistence failure gates all later movement until Start new.
- Exact authored Slides source defines frontmatter and H/V topology once across leading blanks and LF/CRLF/mixed separators. Legacy/remark conditionals may span authored boundaries, but grouped output remains bucketed into fixed surfaces; malformed conditional-looking syntax fails closed without exposing guarded content. Markdoc Slides conditionals remain unsupported. Ordinary non-Slides Markdoc hides an invalid empty-condition branch while preserving safe siblings; grouped Slides remains stricter at its parser boundary. Runtime bindings are literal inert visible text while authored Markdown remains active.
- Neither authored nor runtime section payloads can add Reveal topology. Ordinary and controlled transitions are strictly allowlisted, and inline-script serialization is HTML-boundary-safe. Ordinary Player uses the same invariant.
- The participant renders one target-only runtime-materialized opaque surface, waits for parent-observed load plus tick, durably settles Mode state and one exact target-only `slide.shown`, then confirms the projection. Invalid or unrenderable targets do not settle or move state/history.
- The Presenter shows an authored unresolved Slide grid/list with at most 12 mounted scriptless media-free thumbnails, confirmation-only Current/Next markers, resolved current/next semantic previews, separate current subslide notes, gameplay Back only at the first slide, and one eligible exit only at the final slide.
- Final source review is clean. Focused repair passes 4 files / 721 tests with 11 existing expected failures and 39 skips; complete Vitest passes 357 files / 5,152 tests with 11 expected failures and 39 skips; scoped checks pass. Presenter E2E passes at 1280×900 and 390×844. Production-CSP passes Astro 654/0, a 62-page build, desktop/mobile browser-security assertions, and framing refusal. `docs:check` passes native build, Starlight check/build for 46 pages, and diagram/publication checks; sensitive scan passes 1,482 tracked files; final `git diff --check` passes.
- The Slides adapter passed core, guard, the complete browser matrix, and the final sentinel after `8097d3a` generated Reveal assets for every named browser job and reset public-page scroll state before geometry assertions. Exact merge `27df593` deployed through Cloudflare Pages.
- Production proof passes all seven core routes, strict security headers, immutable/custom-domain Presenter byte parity, desktop smoke, and canonical-route-aware Presenter two-window behavior on `https://cynar.io`. The temporary local acceptance container and configuration were removed.

### CONTINUING: shipped-boundary validation and maturation

- Keep Scenario 3.0 implementation commit `3cf96b4` intact and preserve Scenario 2.1 commit `5e74e2b` as the rollback floor.
- The external YouTube-provider CSP policy was resolved by explicit decision in `07ffe4ed` (2026-08-16); keep `public/_headers` and `nginx-security-headers.conf` in parity and regenerate hashes with `bun run csp:hashes`.
- Import one immutable SCORM 1.2 ZIP into native Moodle or SCORM Cloud; preserve warnings, launch topology, API/lifecycle logs, completion/status/score/time, resume behavior, browser details, target build, and exact configuration.
- Have maintainers test Marketplace, decide whether it should stay in alpha or move to beta, then choose one focused improvement based on actual use.

### LATER: product depth

- polished starter Scenarios, templates, and facilitator-ready packs;
- touch-native mobile authoring;
- collaborative Undo, Follow, and broader Share redesign;
- organization source rotation/replacement, password rewrap, whole-snapshot reseal, persisted protected freshness, and publisher-key handover;
- Interactive Blocks and maintainer-defined Knowledge Apps;
- Player-presentation Style lens, activity rail, and full State/Log Explorer work.

### HORIZON: optional organization/LMS service

- organization tenancy, users/groups, roles, SSO/OIDC/SAML, SCIM;
- assignments/cohorts, centralized result ingestion, reporting, retention, and audit;
- per-user/group server authorization;
- SCORM 2004, xAPI, cmi5, LTI, or vendor-specific integrations only for named requirements.

Shipping a SCORM package exporter does not promote the full organization/LMS platform into the next implementation slice.

---

## 4. Locked boundaries

- **Canonical complete Scenario:** `.cynario` is the source of truth. Current writers emit Scenario 3.0; validated legacy receipts migrate before emission; future majors and malformed current geometry fail closed. SCORM is a generated delivery artifact, not a round-trip authoring format.
- **Asset transport:** `.cynario.zip` carries canonical Scenario JSON plus referenced local assets. It is not a competing canonical document format.
- **Scenario change intent:** `.cynario-change` requires an already-saved exact target. External wire operations are never trusted internal operation payloads; wire `operationId` values are correlation IDs only, and Cynario derives internal IDs, timestamps, actor sequence, and inverses locally.
- **Operation scope:** only `scene.add`, `scene.update`, `output.add`, and `path.connect` are shipped. `scene.update` can set visual type, position, title, content, content type, Scene Mode, and visual preset; it cannot change the Scene ID or replace `outputs[]`. `path.connect` creates a new Path from a currently unconnected Output; it cannot update or rewire an existing Path.
- **Conflict policy:** no deletion, ID renaming, existing-Path endpoint rewiring, complete-array replacement, force/apply-anyway, partial apply, last-write-wins, automatic rebase, or per-entity rebase. Commit re-preflights retained wire data and writes storage before publishing store/history state.
- **AI/provider boundary:** Cynario makes no provider call, hosts no AI chat, and gives no generated artifact a privileged import path. The AI Context Pack and AI edit-kit ZIPs are context packaging, not `.cynario-changes.zip` batches.
- **AI edit-kit disclosure:** the complete canonical Scenario and authored asset references are included; asset bytes, provenance/Marketplace sidecars, play/runtime/learner/result data, browser/provider/chat data, credentials read from the app/browser, and unrelated local data are excluded. Authored content is not secret-scanned or redacted. Preparation transfers nothing; protected transfers require one fresh confirmation per copy or download.
- **Rollback:** `5e74e2b` remains the stable Scenario 2.1 floor. Do not rewrite that boundary into the breaking 3.0 release.
- **Spatial behavior:** rectangle/polygon geometry is presentation only. No geometry-specific routing, action, Rules/effects, edge, or PlayLog engine may bypass the ordinary Output pipeline.
- **One runtime:** no parallel LMS interpreter, Scene-per-SCO model, flattened-path export, or presenter-owned gameplay runtime. In a facilitated run, only the participant window mounts `ScenarioPlayer` and owns PlayLog, Mode-state, and event persistence; presenter commands are intents and presenter state changes only after confirmed snapshots. ACK alone is not projection authority, and iframe messages are never position authority.
- **Content kinds:** the LMS boundary reserves a dispatch seam, but **Scenario is the only implemented learning-content kind**. Unknown kinds fail visibly. **Knowledge Apps are not implemented**: no model, authoring experience, runtime, storage/import path, Marketplace entity, or exporter exists.
- **Compatibility claims:** do not say “Moodle compatible,” “SCORM Cloud compatible,” “vendor compatible,” “market-wide SCORM compatible,” or “production-suitable” until the named environment reaches the corresponding evidence level.
- **Service boundary:** portable SCORM export is separate from future authenticated identity, assignment, central-result, reporting, or audit services.
- **Marketplace governance:** content distribution, publisher claims, cryptographic provenance, platform review, and organization curation remain separate from learner identity and assignment governance.
- **Sharing and collaboration:** AES-256-GCM protected links and end-to-end encrypted P2P/live collaboration are capability-based. They do not provide account identity, revocation, DRM, or server-enforced no-download behavior; transport operators can still observe network metadata.
- **Privacy:** local-first does not mean zero observable metadata. Distinguish Scenario plaintext, encrypted payloads, LMS-visible fields, host/API calls, and transport metadata.
- **Mobile:** responsive consumption and smoke coverage exist, but touch-native mobile authoring remains unfinished.

---

## 5. Knowledge map

- **Direction + shipment ledger:** the living roadmap.
- **Scenario Home design:** Scenario Home decision.
- **Change-set design:** incremental Scenario change sets.
- **Artifact contracts:** [[../schemas/cynario-v3.schema.json|complete Scenario schema]], [[../schemas/cynario-scenario-change-v1.schema.json|intent-only change schema]], [[../src/types/scenarioChange.ts|shipped operation source]].
- **SCORM research:** interoperability report, claim/source ledger, validation matrix.
- **Governance/auth/deployment:** architecture plan, governance decisions.
- **Protected distribution:** ADR-001, ADR-002.
- **Core product contracts:** [[overview|overview]], [[architecture|architecture]], [[data-model|data model]], [[player-modes|player modes]], [[security-analysis|security analysis]].
- **Presenter design:** research brief, Slides adapter decision.
- **Knowledge operations:** temperature gradient.

---

## 6. Quick commands

```bash
bun run dev                    # native app at localhost:4321
bun run build                  # Astro check + production build
bun run test:ai-context        # creation AI Context Pack lifecycle
bun run test:ai-edit-kit       # owned-Scenario local edit-kit browser proof
bun run test:scenario-home     # local Scenario Home browser proof
bun run test:presenter         # two-window Presenter + Live AI facilitation proof
bun run test:presentation-events # Presentation Event Log browser proof
bun run test:production-csp    # production headers, Slides frame, audience viewing
bun run test:scenario-change   # change-set parse/review/apply browser proof
bun run test:scorm12           # deterministic package + local host conformance
bun run docs:check             # native/docs build and publication gates
bun run check:sensitive        # tracked/public sensitive-content guard
bun run test:smoke             # desktop browser smoke
bun run test:mobile            # 375/390/412 responsive smoke
bun run setup:self-host        # guided self-hosting output

git branch --show-current
git rev-parse --short HEAD
git status --short
```

> Keep this file current. It is the anti-key-person-dependency handoff: when exact release state, evidence, or sequencing changes, reconcile it here and in the living roadmap rather than starting another status document.
