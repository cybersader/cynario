# Cynario Testing Protocol

> Use fictional Scenarios and a disposable browser profile. Record the commit, browser, screen size,
> input method and whether the result came from emulation or a physical device. See
> [Browser and packaging gates](#browser-and-packaging-gates) for the difference between public
> checks and release verification.

---

## Testing Workflow Setup

### Option 1: Manual Testing with Debug Panel (Simplest)

1. Run dev server: `bun run dev`
2. Open `http://localhost:4321/builder` in your browser
3. Open the Debug Panel with the **Debug panel** button in the builder's save-status bar, or press
   `Ctrl+Shift+D` where the browser does not claim that shortcut
4. Test features manually, check items off below
5. If something breaks, reproduce it with synthetic data before copying or sharing diagnostics.

### Option 2: Interactive Playwright Browser (guided)

**Setup (one-time):** Playwright is already a dev dependency; only the browser binary is needed.

```bash
bunx playwright install chromium   # Downloads browser, ~150MB
```

**Run:**

```bash
bun scripts/test-browser.ts
```

This opens a visible browser. You can:

- Interact manually (click, drag, type)
- Paste helper commands:
  - `click("<visible button text>")` - click a button by its text
  - `press("Control+z")` - keyboard shortcut
  - `snapshot()` - show page state
  - `errors()` - watch console errors
  - `quit()` - close browser

### Presenter two-window gate

Run the permanent browser gate for the Presenter shell and locked participant window:

```bash
bun run test:presenter
```

Use `bun run test:presenter -- --headed` for a visible local pass. The gate proves Play/Present
separation, real two-window command/confirmation flow, participant locking, popup recovery, named-window
reuse, reload/reconnect, close/reopen, Start new, timer/history behavior, strict protocol rejection, and
desktop/mobile layout. Its Slides fixture additionally proves the authored Slide grid/list collection,
scriptless media-free thumbnails, confirmed Current/Next markers, direct authored H/V selection,
Previous versus gameplay Back, exact reload/dedupe, single and multiple final-slide button exits,
participant-only media, fixed authored topology across conditionals and line endings, literal inert runtime
bindings, target-only settlement, forged-frame-message inertness, and ordinary-Player Mode-sidecar isolation.

A two-choice fixture checks that neither choice appears early and that choosing the second moves
both windows to its own ending. Run `bun run test:slides-step-keys` separately for the standalone
Player's forward and reverse keyboard and button paths. These checks cover different interactions.

Run the fresh production security gate separately:

```bash
bun run test:production-csp
```

That gate builds current source, serves production headers, and proves the controlled Slides frame uses
exactly `sandbox="allow-scripts"`, cannot read parent DOM/storage, executes the canonical controlled-only
Reveal body under strict CSP, strictly allowlists ordinary and controlled transition values, serializes
inline-script data across the HTML boundary safely, makes no controlled font/network request, ignores
authored-frame messages, refuses authored/runtime section topology changes, and replaces the document for
target-only navigation. It separately permits only `sandbox=""` scriptless Presenter collection thumbnails
and inspects their documents for deterministic media omission. It also proves framing refusal. Do not use
`--skip-build` as final evidence after source or generated-asset changes.

The gate first runs loopback controls for its network diagnostics. Chromium can report
`net::ERR_ABORTED` after a successful streamed read of a `Cache-Control: no-store` response.
For a tagged JSON fixture, the gate observes the application's own native reader operations:
`read()` must return `done: true` without a preceding abort, cancellation or early release.
The bytes passed to domain validation must match the observed chunks and the fixture's SHA-256;
the 200 response, receipt and terminal event must belong to one request and document. A later
controller cleanup does not revoke completed validation. Diagnostics cover the whole context,
including participant and unexpected popups. An untagged failure still fails at the same URL.
Controls include a mutated freshness consumer that validates an entire JSON object from its
first chunk and cancels. That must fail even when every byte matches and the server holds the
connection open. The suite also covers interrupted navigation, truncation, size and validation
refusals, wrong bytes/status, CSP and unexpected resource failure. Run `bun scripts/csp-response-controls.ts --matrix`
to also compare reader actions and response headers; the failure count is browser-version dependent.
The online freshness case requires a browser that reports online; its separate offline phase remains intentional.

Before release, also use a normal browser to verify behavior that automation cannot promise:

1. Open an owned Scenario Home and select **Present**.
2. Start or reopen the presentation and confirm a separate participant window appears.
3. Confirm the participant cannot advance itself and presenter controls update only after confirmation.
4. In a Slides Scene, switch between **Slide grid** and **Slide list**; verify every authored horizontal
   and vertical surface appears once, thumbnails stay static/media-free, and Current/Next do not move while
   a command is pending.
5. Select a non-neighbor authored slide directly, then use **Next slide** and **Previous slide**. Verify the
   participant renders the selected authored surface. On a slide with builds, advance and rewind a
   group without leaving the slide. With a preceding Scene, gameplay **Back** should be available only
   at the initial step of the first slide. Try two outgoing buttons: neither should appear before the
   final build of the final slide. Choose the second and check both windows reach its destination.
6. Use fixtures with leading blanks, LF/CRLF/mixed frontmatter/separators, exact `---` / `--` runtime
   values, and legacy/remark conditionals spanning slide breaks. Verify theme, total, order, content/notes,
   collection coordinates, Previous/Next neighbors, Mode state, rendered target, and `slide.shown` history
   remain authored. Malformed conditional-looking syntax must fail closed; Markdoc Slides conditionals remain
   unsupported.
7. Use Markdown/HTML-looking runtime values and authored Markdown together. Verify bindings remain exact
   literal visible text without links, images, headings, scripts, or extra Reveal sections while authored
   Markdown still renders. Confirm resolved current/next semantic previews, current subslide notes, the
   authored unresolved collection, and whole-Scene Presenter notes remain distinct; media stays only in the
   participant window.
8. Reload each window partway through a build and reopen the participant. Verify the confirmed slide
   and step return without a duplicate `slide.shown`. Check a direct jump does not log skipped slides.
9. Block popups and verify **Retry opening participant window** plus the manual-open fallback.
10. Confirm the browser's actual popup policy, window treatment, focus behavior, and monitor placement without
    claiming Cynario controls them.

The two-window gate covers the same-origin, same-device participant window and the **Live AI
facilitation** copy path (including that it makes no provider or network request). It does not test
voting, Image/Video positions, or media commands. Read-only audience viewing is exercised by
the audience browser suite that `bun run test:production-csp` runs against the production headers.

### Browser and packaging gates

The public [App checks workflow](https://github.com/cybersader/cynario/actions/workflows/public-ci.yml)
installs dependencies, runs lint and unit tests, and builds the app. A passing public check does not
mean the browser matrix ran or that a website deployment occurred.

Maintainers run separate checks for the exact release revision. The full release suite includes
schema and generated-runtime checks, docs, production headers and browser tests. The selected checks
depend on the change. Deployment verification compares the actual build identity with the expected
revision. Do not transfer a passing result to another commit.

Run a focused script with `bun run <name>`. This list includes optional checks; it is not a list of
required jobs for every pull request.

| Gate                                                                            | Area                                                                            |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `test`                                                                          | Vitest unit and component suites                                                |
| `test:smoke`, `test:mobile`, `test:e2e-smoke`                                   | Desktop and mobile smoke paths                                                  |
| `test:presenter`                                                                | Presenter two-window flow, Slides adapter, and Live AI facilitation (see above) |
| `test:presentation-events`                                                      | Presentation Event Log recording and recovery                                   |
| `test:slides-navigation`, `test:slides-step-keys`                               | Ordinary Slides navigation, build steps and keyboard controls                   |
| `test:slides-runtime`, `test:slides-switch-flash`                               | Slides runtime and transitions between surfaces                                 |
| `test:builder-preview-view`                                                     | Preview screen presets and local display settings                               |
| `test:run-report-exports`, `test:visual-export-pdfs`                            | Run exports and PDF output for saved runs and authored exercises                |
| `test:slide-print-parity`, `test:slide-render-fidelity`                         | Slide rendering and print fidelity                                              |
| `test:qr-handoff`, `test:qr-handoff:idle`                                       | QR handoff and idle sender behavior                                             |
| `test:production-csp`                                                           | Fresh build under production headers, the Slides frame, and audience viewing    |
| `test:scorm12`                                                                  | SCORM 1.2 package build and local API emulator journeys                         |
| `test:collab`, `test:collab:crdt`, `test:collab:relay`, `test:collab:smoke`     | Live collaboration over direct and relay transports                             |
| `test:resilience`, `test:adversary`, `test:room-relay`, `test:nat`              | Collaboration resilience, hostile peers, relay server, NAT rig                  |
| `test:federation`, `test:campaign`, `test:campaign:csp`                         | Marketplace federation and campaigns                                            |
| `test:protect`, `test:protected-media`                                          | Protect & share workspace and protected media                                   |
| `test:ai-context`, `test:ai-edit-kit`, `test:scenario-change`                   | AI Context Pack, AI edit kit, and Scenario change sets                          |
| `test:results`, `test:player-launch`, `test:scenario-home`                      | Result evidence, Player launch, and Scenario Home                               |
| `test:facilitation-metadata`                                                    | Authored facilitation metadata                                                  |
| `test:video`, `test:image`, `test:preview-zoom`, `test:tour`, `test:playground` | Media authoring, Preview zoom, the builder tour, and the playground             |
| `test:public-pages`, `test:source-name-mobile`                                  | Public pages and mobile source-name controls                                    |
| `test:builder-search`                                                           | Builder search and replace                                                      |
| `check:protected-sharing:browser`                                               | Protected sharing guide                                                         |
| `check:doc-diagrams:browser`                                                    | Documentation diagram rendering                                                 |

The table names each gate's area; the script itself is the authority for exactly what it asserts.
An LMS emulator cannot certify import, scoring or resume on a named LMS. Screen-size checks cannot
establish real touch or screen-reader behavior.

### Run review and export privacy checklist

Use unique fictional text for a typed answer, a presenter note and an unvisited Scene. Keep the
files local. Repeat the Export flow with the wide sidebar and the phone sheet.

- [ ] Complete a solo run. **Save results → Download result file** should exclude the answer. Check
      the separate Participant report, JSON and CSV for the typed answer and the export warning.
- [ ] Present a branching deck. Compare the confirmed slide steps and choices with the recorded
      visits. Open **Review this run**. Observer-safe output must omit private notes, saved answers
      and unvisited Scenes. Do not expect a historical preview when the matching revision is missing.
- [ ] Decline Full facilitator and verify the existing audience remains selected. Accept it, compare
      the three audience-controlled outputs, then switch back. Earlier downloads must stay unchanged.
- [ ] Check the **Evidence bundle** asks separately even in Observer-safe view. Treat the raw file
      as sensitive. Find **Download report (.md)** in **Recover / audit**, not the Review export list.
- [ ] Compare **Play on paper** page directions with the authored branches, independently of the
      path through the saved run. Check that the paper exercise omits private notes and answer keys.

## Refresh the Getting Started screenshot

From the repository root, run `node scripts/capture-getting-started.mjs` with dependencies and Playwright Chromium installed. It opens a local Builder with the [saved example](../scripts/fixtures/first-response.scenario.json) in a fresh browser and replaces `public/guide-images/first-branch.png`. Check the two path labels and both endings in the crop. If the image dimensions change, update the width and height in `src/content/docs/getting-started.md`.

## How to Report Issues

### Quick Report

Just describe what happened:

> "I clicked + Decision, then Ctrl+Z, but the node didn't disappear"

### Detailed Report

1. Reproduce with a fictional Scenario. Open the [Debug Panel](#debug-panel).
2. If needed, use **Copy State** and inspect it locally. It can contain titles, state values and
   operation details. Only include the minimum sanitized excerpt. Never post private data, room or
   share links, browser storage, real learner answers or raw evidence files. Report security concerns
   through the [security policy](https://github.com/cybersader/cynario/blob/main/SECURITY.md).
3. Include:
   - What you did
   - What you expected
   - What actually happened

### Bug Template

````markdown
#### Bug: [Short description]

**Steps to reproduce:**

1.
2.
3.

**Expected:**

**Actual:**

**Optional redacted excerpt from a synthetic reproduction:**

```json
{}
```
````

---

## Debug Panel

**Toggle:** the **Debug panel** button in the builder's save-status bar, or `Ctrl+Shift+D` where the
browser does not claim that shortcut

Shows:

- Undo/Redo stack with operation summaries
- Can Undo / Can Redo status
- Current scenario info
- **Copy State** button - copies JSON for a bug report

---

## Undo/Redo Manual Checklist

> Browser automation has limitations with Svelte Flow's canvas interactions (drag, select, delete).
> Test these manually:

#### Node Operations

- [ ] Move a node → Undo → returns to original position
- [ ] Edit node content → Undo → content reverts
- [ ] Delete a node (select + Delete key) → Undo → node restored

#### Edge Operations

- [ ] Connect two nodes → Undo → edge removed
- [ ] Redo → edge restored
- [ ] Delete an edge → Undo → edge restored

#### Output/Path Operations

- [ ] Add a path to a node → Undo → path removed
- [ ] Edit path label → Undo → label reverts
- [ ] Delete a path → Undo → path restored (with connected edge)

#### Composite Operations

- [ ] Delete a node with connections → Undo → node AND edges restored together
- [ ] This should be a single undo step, not multiple

### Keyboard Shortcuts

- [ ] `Ctrl+Z` triggers undo (not in text inputs)
- [ ] `Ctrl+Shift+Z` triggers redo
- [ ] `Ctrl+Y` also triggers redo
- [ ] When cursor is in title input, Ctrl+Z does browser undo (not app undo)
- [ ] When cursor is in content textarea, Ctrl+Z does browser undo

### Visual Controls

- [ ] Undo is available in the desktop canvas controls or the active mobile control layout
- [ ] Redo button next to undo button
- [ ] Undo button disabled when nothing to undo
- [ ] Redo button disabled when nothing to redo
- [ ] Buttons enable/disable correctly as you undo/redo
- [ ] Tooltip shows shortcut on hover

### Edge Cases

- [ ] Undo with empty history does nothing (no error)
- [ ] Redo with empty redo stack does nothing
- [ ] After new action, redo stack clears (can't redo after new change)
- [ ] Switch scenarios → history clears (fresh undo/redo state)
- [ ] Multiple rapid undos work correctly
- [ ] Undo after save works correctly

### Stress Test

- [ ] Make 20+ changes, undo all the way back
- [ ] Redo all the way forward
- [ ] No errors in console
- [ ] No UI glitches
