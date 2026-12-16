# Cynario public beta: current status

**Last updated:** 2026-12-16. The hosted app reports **`0.9.0-beta.1`**. The beta went live on December 11. The website and the [public source repository](https://github.com/cybersader/cynario) are released separately. A website build does not identify a GitHub release artifact or prove that a checkout serves the same bytes.

Use the [public roadmap](https://cynar.io/roadmap/) for priorities, [What's new](https://cynar.io/whats-new/) for recent changes and the [app guides](https://cynar.io/docs/) for instructions. This page records what the beta supports, where that support ends and what earlier checks actually established.

<a id="0-immediate-release-and-owner-queue"></a>

## What you can do in the beta

Build and play in a browser without an account. A facilitator can run the **Technical IR Tabletop** from the [Marketplace](https://cynar.io/marketplace/), open the saved copy in **My scenarios**, select **Present** and show the group the participant window. Afterward, **Review this run** opens a local debrief. To run an exercise independently, choose **Play** instead. Neither path requires an organization account or a hosted gradebook.

### Author and test

- **Six Scene Modes:** Decision, Slides, Quiz, Video, Image and Custom. The first five provide guided editing. Custom exposes the full source. Markdoc is the default; legacy and remark remain available. Rules, ordered effects, typed inputs, forms, scores, variables, computed values and branching share the same runtime. Back and replay use the PlayLog.
- **Scenario 3.0:** Image and Video support rectangle and polygon regions, lasso drawing and numeric editing. These regions activate ordinary Outputs. A missing asset can prevent a visual interaction even when an ordinary control remains available.
- **Builder:** search and replace, inspect variable references, test a Scene or play through the graph. Use Preview zoom, Fit or **Preview as** to check screen sizes and slide reveals. Preview changes to display preferences stay in Preview. A simulated phone does not establish real-device usability.
- **Player:** authors can set Decision presentation defaults and Scene overrides. A viewer's **View** preferences include text size, slide colors and sizing, with applicable controls for all Scenes, one type or the current Scene. These local choices do not edit the Scenario. See [Player Modes](./player-modes.md).
- **Scenario Home:** a saved copy has its own identity, Narrative Map, run history and actions for editing, playing, presenting, transferring, duplicating and deleting. **End and remove** targets the selected current presentation. It cannot recall a previously shared file or link.

### Present and follow along

- The presenter controls a separate, locked participant window on the same device. That window runs the Player and confirms each move. The presenter has a timer, notes, support documents, a slide collection, previews and confirmed history. Notes are kept off the room display, but complete Scenario files can contain them.
- Slides support horizontal and vertical navigation, direct selection from the deck, and host-controlled build steps. Advance reveals the next group before changing slides. The last step of the last slide can offer multiple button choices. A visible non-button Output is unsupported by the Slides adapter. Image and Video do not have equivalent presenter controls for hotspots, seeking or media cues.
- The **read-only audience** pilot shares supported, confirmed Slides and Decision views with trusted viewers over an encrypted, host-signed session. Viewers may adjust their own display and revisit views received on that device. Joining late does not retrieve earlier views, the Scenario, notes or a playthrough history. There is no remote voting or participant input. Protected-source Scenarios cannot use audience sharing.
- **Prepare facilitator context** packages authored material. **Live AI facilitation** can also include the current run, submitted inputs, resolved variables and durable shown history. Review **What gets shared**, acknowledge it and use **Prepare & copy**. Cynario makes no provider call. A copied package can leave the device through the clipboard or an external conversation. An optional validated response supplies private advice and draft wording; it does not change the Scenario or the participant screen.

### Review, export or hand in results

- **Run history** lists solo and presented runs on this device. Solo recording starts by default at the first choice; it can be turned off. Up to 30 solo runs per Scenario are retained. Browser storage can be cleared, and older runs can lack slide times or the matching revision needed to reconstruct a preview. A review describes recorded visits, not attendance or comprehension.
- **Review** offers print/PDF, **Run data** (JSON) and **Spreadsheet** (CSV) under the selected audience. Solo Participant copies can contain typed answers. Presented runs start Observer-safe. Full facilitator requires confirmation and can expose answers, notes and unshown branches. A presentation's **Evidence bundle** always uses the full raw record, asks first and can contain notes and answers regardless of the selected audience. **Recover / audit** also offers Markdown. See [Run data export](./run-export.md) and the [Presentation Event Log](./presentation-event-log.md#explicit-egress-paths).
- **Save results → Download result file** creates a separate signed `.cynario-result`. It includes a route and outcome summary but omits typed answers. Participants decide how to return it. **Review result files** groups files locally by Scenario fingerprint, with summaries and CSV export. A device signature does not establish identity. The imported rows clear on reload.
- **Preview scenario PDF** prints the authored exercise across branches. **Play on paper** gives page directions for connected choices. A saved-run PDF instead follows recorded visits and can group slide builds in a Slide audit. These files are made locally. Downloading a copy and keeping history in browser storage are separate actions.

### Share, collaborate and distribute

- Export a canonical `.cynario` document or an asset-bearing `.cynario.zip`. Treat both as readable. An encrypted snapshot carries ciphertext and key in the URL fragment. QR handoff and live co-editing with presence are also available. Live sessions can use WebRTC or a configured encrypted room relay. Transport operators can observe connection metadata. Shared Undo is limited to Scene titles.
- **Marketplace storefront v1** supports discovery, filters, covers, source badges, local saved copies and fresh forks. The built-in Examples source has three playable starters (**Technical IR Tabletop**, **Spot the Phish** and **Phishing Triage: The Monday Inbox**) and four previews. Featured cards can reappear in Browse all.
- Hosts can configure static sources, publisher key pins and integrity policy. **Protect & share** supports encrypted catalog-v3 Scenario, media and cover packages. The official remote catalog defaults off. Listing review, checking bytes against a hash and verifying a publisher signature establish different things.
- The [contribution guide](../CONTRIBUTING.md) covers focused code changes and fictional Scenario submissions. GitHub posts and attachments are public immediately. **Send via Feedback** can send a public link for review without GitHub where delivery is configured. It does not upload the archive or list the exercise automatically.

### Portable SCORM delivery

- **Export for LMS** builds a self-contained single-SCO SCORM 1.2 export for eligible Scenarios. Unsupported external dependencies and missing or oversized assets can block export. The package uses one Player runtime with package-relative resources and deduplicated assets; branching, loops, inputs, media, Back and replay stay inside the activity.
- The adapter reports completion/status, optional score, time, location and bounded resume data to the host LMS. Local emulator checks and an earlier reported import are limited evidence: current package validation on a named LMS remains open. Record the exact ZIP, LMS version and configuration, launch, warnings, API calls, completion, score, time and resume behavior for any compatibility claim.
- **Scenario is the only implemented learning-content kind**. **Knowledge Apps are not implemented**. Portable export does not supply identity, rosters, assignments, centralized reporting or administration.

### Validation limits

- The Builder is desktop-first. Lite editing exists; phone authoring remains experimental. Responsive browser checks do not establish physical phone, tablet or screen-reader acceptance.
- The production YouTube-provider CSP policy was resolved on 2026-08-16 (`07ffe4ed`). The player asks for **Load video** consent before using the allowed YouTube providers. A policy allowance does not guarantee that an external video is available.
- The public **App checks** workflow installs dependencies, lints, runs unit tests and builds the app. Maintainers separately check the applicable browser and release gates for the exact revision and verify the deployed build. See [Testing](./testing.md#browser-and-packaging-gates). Neither historical results nor a public source check certify a later deployment.

### Assisted creation and change review

- **Create with AI** remains provider-neutral and local-first. Cynario prepares context on the device and makes no provider call; copying or exporting is always explicit.
- The capability guide, valid baseline example, and full Scenario JSON Schema are selected by default and may be deselected. The deterministic AI Context Pack ZIP/directory packages instructions, schemas, examples, and a manifest; it is not a `.cynario-change` batch transport.
- The initial lifecycle step returns one complete canonical `.cynario` baseline through the ordinary untrusted Import gate. After that baseline is saved, the workspace presents the app-assigned Scenario ID, schema version, and current content fingerprint for continuation in the same external conversation.
- **Apply AI changes** opens Builder review. One or many loose `.cynario-change` files may be selected together. `cynario-scenario-change/1` still accepts only `scene.add`, `scene.update`, `output.add`, and `path.connect`; `scene.update` may now set or explicitly clear the three bounded Scene facilitation fields, while support documents/defaults remain read-only.
- Dependencies are explicit and ordered. Cynario parses the selected batch, preflights it locally against a clone, validates the complete current Scenario, shows a semantic preview, asks for confirmation, persists the result, and records one undo/redo transaction for applied changes. Already-matching Scene updates are skipped. Commit-time re-preflight closes races and success returns the result fingerprint.
- Stale fingerprints, malformed contracts, unsupported operations, invalid final Scenarios, live collaboration, and commit-time races fail closed without partial mutation. There is no force, partial apply, last-write-wins, automatic rebase, or `.cynario-changes.zip` import.
- **Prepare AI edit kit** packages any existing owned Scenario from Scenario Home or Builder. It uses the exact app-owned ID, current `3.0` schema, canonical fingerprint, complete canonical plaintext Scenario (including authored facilitation context), entity coordinates, authoritative schemas/instructions, and valid example. Copy and ZIP share the same logical payload.
- Preparation checks protected-source provenance and builds in memory without transfer, provider calls, asset-byte reads, modal storage writes, or Scenario/history mutation. Builder saves only when the open Scenario is dirty or new and stops if persistence fails.
- The kit excludes asset bytes, provenance/Marketplace sidecars, PlayLogs, presentation-event history, runtime/learner/result data, browser-storage contents, provider settings/chat history, app/browser credentials, and unrelated local data. Authored text, URLs, and asset references remain included without secret scanning or redaction.
- Copy and download are separate explicit gestures; protected-source copy and download each require a fresh confirmation. Cancellation retains the prepared kit. Stale rejection offers a fresh current kit, and successful apply offers exact committed-result next-turn context.
- The edit-kit ZIP is context packaging, not an import artifact or `.cynario-changes.zip` batch. A later complete `.cynario` remains a whole-file replacement candidate for ordinary Import review, never a silent merge; Cynario does not ship a dedicated in-place replacement flow.

## Implementation boundaries

- **Canonical complete Scenario:** `.cynario` is the source of truth. Current writers emit Scenario 3.0; validated legacy receipts migrate before emission; future majors and malformed current geometry fail closed. SCORM is a generated delivery artifact, not a round-trip authoring format.
- **Asset transport:** `.cynario.zip` carries canonical Scenario JSON plus referenced local assets. It is not a competing canonical document format.
- **Scenario change intent:** `.cynario-change` requires an already-saved exact target. External wire operations are never trusted internal operation payloads; wire `operationId` values are correlation IDs only, and Cynario derives internal IDs, timestamps, actor sequence, and inverses locally.
- **Operation scope:** only `scene.add`, `scene.update`, `output.add`, and `path.connect` are shipped. `scene.update` can set visual type, position, title, content, content type, Scene Mode, visual preset and bounded facilitation fields; it cannot change the Scene ID or replace `outputs[]`. `path.connect` creates a new Path from a currently unconnected Output; it cannot update or rewire an existing Path.
- **Conflict policy:** no deletion, ID renaming, existing-Path endpoint rewiring, complete-array replacement, force/apply-anyway, partial apply, last-write-wins, automatic rebase, or per-entity rebase. Commit re-preflights retained wire data and writes storage before publishing store/history state.
- **AI/provider boundary:** Cynario makes no provider call, hosts no AI chat, and gives no generated artifact a privileged import path. The AI Context Pack and AI edit-kit ZIPs are context packaging, not `.cynario-changes.zip` batches.
- **AI edit-kit disclosure:** the complete canonical Scenario and authored asset references are included; asset bytes, provenance/Marketplace sidecars, play/runtime/learner/result data, browser/provider/chat data, credentials read from the app/browser, and unrelated local data are excluded. Authored content is not secret-scanned or redacted. Preparation transfers nothing; protected transfers require one fresh confirmation per copy or download.
- **Spatial behavior:** rectangle/polygon geometry is presentation only. No geometry-specific routing, action, Rules/effects, edge, or PlayLog engine may bypass the ordinary Output pipeline.
- **One runtime:** no parallel LMS interpreter, Scene-per-SCO model, flattened-path export, or presenter-owned gameplay runtime. In a facilitated run, only the participant window mounts `ScenarioPlayer` and owns PlayLog, Mode-state, and event persistence; presenter commands are intents and presenter state changes only after confirmed snapshots. ACK alone is not projection authority, and iframe messages are never position authority.
- **Compatibility claims:** do not say “Moodle compatible,” “SCORM Cloud compatible,” “vendor compatible,” “market-wide SCORM compatible,” or “production-suitable” until the named environment reaches the corresponding evidence level.
- **Service boundary:** portable SCORM export is separate from future authenticated identity, assignment, central-result, reporting, or audit services.
- **Marketplace governance:** content distribution, publisher claims, cryptographic provenance, platform review, and organization curation remain separate from learner identity and assignment governance.
- **Sharing and collaboration:** AES-256-GCM protected links and end-to-end encrypted P2P/live collaboration are capability-based. They do not provide account identity, revocation, DRM, or server-enforced no-download behavior; transport operators can still observe network metadata.
- **Privacy:** local drafts and run history are separate from shared content, LMS-visible fields and transport metadata. Background usage reporting requires opt-in. Explicit feedback can send what you type to a configured endpoint even when background reporting is off. Review the [privacy disclosures](https://cynar.io/privacy/) before sending.
- **Mobile:** responsive consumption and smoke coverage exist, but touch-native mobile authoring remains unfinished.

## Engineering references

- [Overview](./overview.md), [architecture](./architecture.md), [data model](./data-model.md), [security analysis](./security-analysis.md) and [testing](./testing.md).
- [Complete Scenario schema](../schemas/cynario-v3.schema.json), [intent-only change schema](../schemas/cynario-scenario-change-v1.schema.json) and [shipped operations](../src/types/scenarioChange.ts).

### Quick commands

```bash
bun run dev                    # native app at localhost:4321
bun run build                  # Astro check + production build
bun run test:ai-context        # creation AI Context Pack lifecycle
bun run test:ai-edit-kit       # owned-Scenario local edit-kit browser proof
bun run test:scenario-home     # local Scenario Home browser proof
bun run test:presenter         # two-window Presenter + Live AI facilitation proof
bun run test:presentation-events # Presentation Event Log browser proof
bun run test:slides-step-keys  # forward and backward slide builds
bun run test:run-report-exports # run review and export files
bun run test:visual-export-pdfs # authored and saved-run PDFs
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

## Historical release evidence

These are dated results for the revisions named below. They are not current priorities, a test report for the beta, or instructions to repeat completed work. A limitation in an early release may have been removed later.

### September 2026 checkpoints

- The September 28 snapshot was `b1f05b55` (withhold malformed literal Markdoc tags). The earlier baseline was `1908764` (merged September 5 from `f5ba1801`, 53/53 checks passed and post-merge CI passed), preceded by `7ad10da`.
- At `1908764`, a Cloudflare check via the GitHub Checks API confirmed the exact merge at 15:46:09Z. Canonical Home and Builder hashed JS/CSS paths and SHA-256 bytes matched. Desktop and touch-mobile Home, Playground, direct Builder, desktop Marketplace fork and the external-URL Presenter gate at 1280/390 passed.
- That baseline included Decision presentation defaults and Scene overrides, Preview zoom/Fit, exact-run removal and safe change import. The Apply, Back, result, Undo, Redo and reload journey passed at widths 1280, 900 and 390. At 390 it used **More → Full editor**, not the default Lite path. Equality excluded the autosave `meta.modified` stamp only.
- Later September work included run-aware facilitation (`e83b2b1b`, `c936a0bf`), the public tabletop and reusable `briefing-v1` preset (`aa5e6561`), read-only audience viewing (`511a2534`), recovery and audit records (`35c9b41e`, `9e81364a`).

### Scenario 3.0 Release B

Scenario 3.0 spatial-authoring Release B was implemented and deployed at `3cf96b4`. Preserve `5e74e2b` as the Scenario 2.1 rollback floor. Release B is shipped and published. Exact-head CI run passed, sensitive-content guard run passed, and Cloudflare Pages deployed exact commit `3cf96b4`.

- `SCHEMA_VERSION` and the generated current contract are `3.0`; frozen `schemas/cynario-v2.schema.json` remains the historical 2.x contract and rollback companion.
- Image and Video share normalized `0..1` rectangle/polygon geometry. Polygons contain 3 to 64 object points, derive their bounds, and keep geometry presentational to the ordinary Output → Rules/effects → Path/runtime → PlayLog pipeline.
- Both spatial Modes expose **Browse, Rectangle, Polygon, Lasso**, deliberate touch, keyboard point completion/cancel/undo, settled pointer vertex movement, Arrow/Shift+Arrow nudging, and precise numeric rectangle/vertex editing.
- Valid 1.x/2.x receipts migrate through the version ladder; malformed current geometry and future major 4+ fail closed. New saves and plain, ZIP, source-bundle, federation, protected, AI Context Pack, and SCORM emissions are canonical Scenario 3.
- Fresh-Scenario canvas-card **Add path** arms the existing click-to-connect state immediately, so the next node click completes the Path.
- Final local evidence at `3cf96b4`: **268/268 Vitest files**, **4,121 passed**, **19 expected failures**, **39 skipped**; Astro check **522 files, 0 errors, 13 established hints**; schema sync, ESLint, changed-file formatting, diff checks, **59-page** production build, native/Starlight docs verification, and sensitive scan over **1,306 tracked files**; Image, Video, desktop, mobile, Protect, protected-media, federation, AI Context Pack, and SCORM browser/E2E gates green. Mobile reported **0 hard failures** with the six established authoring tap-target allowlists.

### Exact SCORM local proof boundary

- 4,095-character resume envelope: accepted.
- 4,096-character resume envelope: accepted.
- 4,097-character resume envelope: refused; never truncated.
- Browser journeys recorded exactly one `LMSFinish` and one session-time write per tested journey.
- Conformance ZIP SHA-256: `sha256-02351d143a70c72f77ae7b1e5bd16b14d5123032e812fd6655c0d72b1f128c36`.
- Content fingerprint: `sha256-e3fe5b4c62770b033b37a783958591b56c517ee2c748407698c738b0633a6b66`.

`.scorm12-proof/` is ignored local output. The checked-in harness makes the evidence reproducible, but the generated report, diagnostics, screenshots, and exact ZIP are not themselves tracked release artifacts.

### Exact remote status at Release B implementation `3cf96b4`

This table is historical evidence for `3cf96b4`. The YouTube block below was resolved in August; the policy is described under Validation limits.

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

### About and use cases at `f0628ab`

- The founder-led `/about` essay and public use-case cleanup shipped (`f98f1bc`, merged at `f0628ab`).
- All ten canonical routes were generated from `src/pages/use-cases/[slug].astro`, with tabletop first and marked **Start here** rather than “Lead use case.” No slug, redirect, or URL changed.
- That release used exactly **Playable starter**, **Buildable now**, and **Scenario idea**. Only `security-drills` and `gamified-learning` exposed direct starter actions.
- The two verified starter coordinates then were `examples/sample-phishing-demo` (**Spot the Phish**) and `examples/sample-phishing-logic` (**Phishing Triage: The Monday Inbox**). Display-only onboarding, safety, compliance, and communication previews were non-runnable.
- The homepage and `/use-cases` shared one card projection. Fictional ready-made Remix cards and generic Marketplace CTAs were removed; every detail route separated shipped support from what remains external.
- At that release, browser proof ran at **1280×900**, **900×900**, **768×900**, **390×844**, and **375×812** across About, home, the hub, and all ten detail routes, and the gate was included in the CI browser matrix. It covered route/status truthfulness, light/dark substantive-text and availability-label contrast, visible focus, mobile 44px key targets, reduced-motion-safe static About art, no horizontal overflow, exact Play saved-copy reuse, exact Marketplace-detail return coordinates, and fresh-fork Remix behavior with no console/page/same-origin resource failures.
- This slice reused the existing Marketplace inspection, persistence, lineage sidecar, rollback, Player-origin, and fork paths. It did **not** redesign Marketplace cards, detail pages, shelves, filters, sources, or trust presentation; it added no Marketplace entries and did not enable the dormant official source.

### Other implementation and verification records

Each row describes the release in the first column. Hosted jobs that did not start provide no code-test result.

| Release                                        | Evidence recorded at the time                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Scenario Home**                              | Implementation `05f034d`, merged at `063c0b3`; local lint, Astro/build, full Vitest, Player-launch, desktop/mobile smoke, Scenario Home E2E, and diff checks recorded in the roadmap Changelog                                                                                                                                                                                                                                                                                                                                                                                     |
| **Scenario change sets**                       | Implementation `94832f6`, merged at `274809e`; focused 151/151, Astro/build, full Vitest, AI Context Pack E2E, Scenario change-set E2E at three viewports, Scenario Home E2E, mobile/desktop smoke, lint, formatting, and diff proof At that revision hosted jobs were blocked before startup by billing. Pages deployed without equivalent route, header, version and product smoke proof.                                                                                                                                                                                        |
| **Owned-Scenario AI edit kit**                 | Shipped (`13a2cad`); dedicated E2E, stale and committed-result handoffs, AI Context Pack continuity, schema/build/docs/lint/format proof recorded in the roadmap Changelog                                                                                                                                                                                                                                                                                                                                                                                                         |
| **General facilitation metadata**              | Implementation `7953b37`, merged at `2bf560e`; schema/validators synced; lint passed; focused 22 files / 410 tests and full Vitest 337 files / 4,740 tests passed; 60-page production static build passed; permanent authoring/no-leak browser gate passed at 1280×900 and 390×844; independent review completed and its four confirmed defects were repaired with focused regression proof Root Astro diagnostics exceeded ten minutes and hosted jobs were blocked before startup by billing.                                                                                    |
| **Presentation event foundation**              | Implementation `f22f58b`, merged at `b63c33b`; full split Vitest 340 files / 4,766 passed, post-review 7 files / 69 passed, lint, 60-page build, desktop/phone presentation-event browser proof, affected browser gates, docs, sensitive scans, diff/privacy review, and independent re-review; exact Cloudflare deployment passed                                                                                                                                                                                                                                                 |
| **Presenter Slice 3 shipped core**             | Implementation `7344b5d`, merged at `3cce901`; complete Vitest, production CSP/COOP, Presenter/affected browser gates, docs/privacy checks, maintainer acceptance in a real browser, and exact-merge Cloudflare deployment passed; closeout merged at `866aad8` Hosted jobs were blocked before startup by billing.                                                                                                                                                                                                                                                                |
| **Presenter Slice 4 shipped Slides adapter**   | Implementation `694dac5`, status `f79e5af`, release-gate repair `8097d3a`, merged at `27df593`; local focused repair 4 files / 721 passed and complete Vitest 357 files / 5,152 passed; PR core, guard, complete browser matrix, and final sentinel passed; Cloudflare deployment passed for exact merge; seven core production routes, production headers, byte parity, desktop smoke, and production Presenter two-window proof passed                                                                                                                                           |
| **Public-alpha Slides/progress stabilization** | Implementation `c4c696d`, acceptance status `7dcc653`, merged at `3f1d3f0`; focused 18 files / 234 tests and complete Vitest 230 files / 1,436 tests passed; ordinary Slides desktop/touch, Presenter desktop/mobile, Astro 656/0, production-CSP 62-page build/browser, SCORM, lint/format, sensitive, and diff gates passed. Exact-head PR CI passed every gate; merged-main CI passed after one unrelated Video-authoring timeout cleared on its single rerun. Cloudflare deployment, seven routes, headers, byte parity, and production Presenter desktop/mobile proof passed. |
| **Image/Video spatial authoring**              | Scenario 3.0 shipped at `3cf96b4`; exact-head CI/deployment; complete local Image/Video and final-origin Image rectangle/polygon/lasso proof; same-origin final-origin Video spatial/runtime path passed                                                                                                                                                                                                                                                                                                                                                                           |
| **Marketplace storefront v1**                  | Production-proven shelves, metadata, filters, covers, source badges, cross-links, security boundaries, desktop, and narrow layout                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **SCORM 1.2 export**                           | Shipped on `main`; deterministic ZIP; package/XML/ZIP and asset-closure validation; local API/emulator browser journeys for fresh, suspend, resume, Back, changed input, Image, Video, and completion                                                                                                                                                                                                                                                                                                                                                                              |

### Presenter Slice 2 product-merge GitHub Actions boundary

| Gate                     | Product merge `b63c33b` status                                                                                                                                         |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub CI                | Run failed before every job's first step with GitHub's account payment/spending-limit annotation; this is an infrastructure block, not a code-test result              |
| Sensitive-content guard  | Run failed before the guard's first step with the same account payment/spending-limit annotation; local scans passed over 1,452 tracked and 30 changed/untracked files |
| Code conclusion          | Local release evidence and independent review support the merge; no GitHub-hosted test conclusion for that merge exists because no hosted job executed                 |
| Product-merge deployment | Cloudflare Pages deployment passed for exact merge commit `b63c33b`                                                                                                    |

### Slides/progress stabilization at `3f1d3f0` (public alpha)

- Ordinary Player and Builder Preview navigate one authored horizontal/vertical Slides topology through visible host controls. Directional arrows retain H/V meaning while Previous/Next remain linear.
- Explicit play-occurrence identity resets consecutive Slides Scenes, Restart, and same-Scene re-entry to the first surface. Empty decks retain a truthful standard-output recovery path.
- Every standard routable button, Continue action, and input Output remains unavailable until the final Slides surface. At that point fragment content stayed visible. The beta supports authored build steps.
- Presenter Current/Next preserves participant-confirmed runtime-resolved safe text and formatting while omitting all media with honest placeholders. The static all-slides collection remains authored, scriptless, media-free, and non-authoritative.
- Player, mobile Player chrome, and Presenter expose no misleading percentages; Complete/In progress and internal compatibility fields remain.
- Implementation `c4c696d` and status `7dcc653` merged at `3f1d3f0`. Exact-head PR CI passed every gate; main CI passed after one unrelated Video-authoring locator timeout cleared on its single failed-job rerun.
- Cloudflare deployment serves exact merge `3f1d3f0`. Seven core routes, strict headers, immutable/custom-domain Presenter byte parity, and desktop/mobile production Presenter proof pass.

### Presenter Slice 4 at `27df593` (original adapter)

- The locked participant Player remains the sole gameplay, Mode-state, event, and rendered-content authority. Presenter Previous/Next targets immediate authored neighbors; collection selection may request any valid authored H/V coordinate. ACK alone does not update visible state, and persistence failure gates all later movement until Start new.
- Exact authored Slides source defines frontmatter and H/V topology once across leading blanks and LF/CRLF/mixed separators. Legacy/remark conditionals may span authored boundaries, but grouped output remains bucketed into fixed surfaces; malformed conditional-looking syntax fails closed without exposing guarded content. Markdoc Slides conditionals remain unsupported. Ordinary non-Slides Markdoc hides an invalid empty-condition branch while preserving safe siblings; grouped Slides remains stricter at its parser boundary. Runtime bindings are literal inert visible text while authored Markdown remains active.
- Neither authored nor runtime section payloads can add Reveal topology. Ordinary and controlled transitions are strictly allowlisted, and inline-script serialization is HTML-boundary-safe. Ordinary Player uses the same invariant.
- The participant renders one target-only runtime-materialized opaque surface, waits for parent-observed load plus tick, durably settles Mode state and one exact target-only `slide.shown`, then confirms the projection. Invalid or unrenderable targets do not settle or move state/history.
- The Presenter shows an authored unresolved Slide grid/list with at most 12 mounted scriptless media-free thumbnails, confirmation-only Current/Next markers, resolved current/next semantic previews, separate current subslide notes, gameplay Back only at the first slide, and, in this original adapter only, a single eligible button exit at the final slide. The beta supports multiple choices.
- Final source review is clean. Focused repair passes 4 files / 721 tests with 11 existing expected failures and 39 skips; complete Vitest passes 357 files / 5,152 tests with 11 expected failures and 39 skips; scoped checks pass. Presenter E2E passes at 1280×900 and 390×844. Production-CSP passes Astro 654/0, a 62-page build, desktop/mobile browser-security assertions, and framing refusal. `docs:check` passes native build, Starlight check/build for 46 pages, and diagram/publication checks; sensitive scan passes 1,482 tracked files; final `git diff --check` passes.
- The Slides adapter passed core, guard, the complete browser matrix, and the final sentinel after `8097d3a` generated Reveal assets for every named browser job and reset public-page scroll state before geometry assertions. Exact merge `27df593` deployed through Cloudflare Pages.
- Production proof passes all seven core routes, strict security headers, immutable/custom-domain Presenter byte parity, desktop smoke, and canonical-route-aware Presenter two-window behavior on `https://cynar.io`. The temporary local acceptance container and configuration were removed.
