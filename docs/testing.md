# Cynario Testing Protocol

> Living document for manual testing. Check items as you test, add notes for bugs/issues.

---

## Testing Workflow Setup

### Option 1: Manual Testing with Debug Panel (Simplest)

1. Run dev server: `bun run dev`
2. Open `http://localhost:4321/builder` in your browser
3. Open the Debug Panel with the **Debug panel** button in the builder's save-status bar, or press
   `Ctrl+Shift+D` where the browser does not claim that shortcut
4. Test features manually, check items off below
5. If something breaks: Click "Copy State" in Debug Panel and attach it to the report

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
the 12-thumbnail scriptless media-free cap, confirmed Current/Next markers, direct authored H/V selection,
Previous versus gameplay Back, final-only exit, exact reload/dedupe, unsupported multiple exits,
participant-only media, fixed authored topology across conditionals and line endings, literal inert runtime
bindings, target-only settlement, forged-frame-message inertness, and ordinary-Player Mode-sidecar isolation.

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
   participant renders the selected authored surface, gameplay **Back** appears only at the first slide,
   and the Scene exit appears only on the final slide.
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
8. Reload each window at a non-initial slide, then close and reopen the participant; verify the confirmed H/V
   position returns without a duplicate history item.
9. Block popups and verify **Retry opening participant window** plus the manual-open fallback.
10. Confirm the browser's actual popup policy, window treatment, focus behavior, and monitor placement without
    claiming Cynario controls them.

The two-window gate covers the same-origin, same-device participant window and the **Live AI
facilitation** copy path (including that it makes no provider or network request). It does not test
voting, fragments, Image/Video positions, or media commands. Read-only audience viewing is exercised by
the audience browser suite that `bun run test:production-csp` runs against the production headers.

### Browser and packaging gates

Hosted CI selects the required browser gates. The table also includes optional and focused scripts. The maintainers' release procedure requires verification of the exact commit SHA.

| Gate                                                                            | Area                                                                            |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `test`                                                                          | Vitest unit and component suites                                                |
| `test:smoke`, `test:mobile`, `test:e2e-smoke`                                   | Desktop and mobile smoke paths                                                  |
| `test:presenter`                                                                | Presenter two-window flow, Slides adapter, and Live AI facilitation (see above) |
| `test:presentation-events`                                                      | Presentation Event Log recording and recovery                                   |
| `test:slides-navigation`                                                        | Ordinary Slides navigation                                                      |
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

## Refresh the Getting Started screenshot

From the repository root, run `node scripts/capture-getting-started.mjs` with dependencies and Playwright Chromium installed. It opens a local Builder with the [saved example](../scripts/fixtures/first-response.scenario.json) in a fresh browser and replaces `public/guide-images/first-branch.png`. Check the two path labels and both endings in the crop. If the image dimensions change, update the width and height in `src/content/docs/getting-started.md`.

## How to Report Issues

### Quick Report

Just describe what happened:

> "I clicked + Decision, then Ctrl+Z, but the node didn't disappear"

### Detailed Report

1. Open the Debug Panel (see [Debug Panel](#debug-panel))
2. Click "Copy State"
3. Attach it to the report along with:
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

**Debug state (from Debug Panel → Copy State):**

```json
paste here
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

- [ ] Undo button appears in bottom-left (above zoom controls)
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
