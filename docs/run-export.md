# Run data export (`cynario-run-export/1`)

The run data export is one JSON file for one played run. A person can read it and a script can load
it. It holds the same content as the readable report on the run review page (`/scenarios/review`),
under the same audience setting, and the spreadsheet (CSV) is a flat view of it.

The TypeScript type is `RunExportV1` in
[`src/lib/runExport/runExport.ts`](../src/lib/runExport/runExport.ts). Its tests in
`src/lib/runExport/runExport.test.ts` map every recorded field to the report, this file and the
spreadsheet, and keep golden Observer-safe copies of all three under `src/lib/runExport/__golden__/`.

## Where it comes from

The run review page has one **Export** area: a sidebar on wide screens and a sheet on phones.

| Choice          | File                                              | Follows the audience setting                              |
| --------------- | ------------------------------------------------- | --------------------------------------------------------- |
| Readable report | Print dialog, Save as PDF suggests `<stem>.pdf`   | Yes                                                       |
| Run data        | `<stem>.json`                                     | Yes                                                       |
| Spreadsheet     | `<stem>.csv`                                      | Yes                                                       |
| Evidence bundle | `<title>-<date>-presented-raw-evidence-<id>.json` | No. Always the full raw record, and it asks before saving |

### Visual pages in PDF

Before printing, use **Share and export → Preview scenario PDF** for an authored scenario, or **Export → Preview PDF layouts** for a saved run. Recover / audit also offers the preview in its readable report section. On a wide screen the options sit beside the page; on a phone the page comes first, one line names the layout, paper and page count, **Change** opens the options in a sheet, and **Print / Save PDF** stays visible. The whole page is always fitted to the window; **Zoom in** shows it at actual size.

A saved run has four layouts. Each option shows its page count for the current settings.

| Layout             | What it prints                                                                                                                                                                                              |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Slide audit        | The default. A run summary page, then every scene visit once under a heavy rule with its number, title, time and duration. Slides are drawn two across on A4 or Letter portrait, three across in landscape. |
| One slide per page | Each slide (or other scene page) fills a page in the slide's shape, with one thin strip naming the scene, slide, time, audience and page.                                                                   |
| Slides and notes   | One slide per sheet with space for notes below, or the presenter notes when included. Long notes continue onto further sheets.                                                                              |
| Full report        | Every recorded detail as text, the same report as the review page, on A4, Letter or Legal. Long sections continue onto another printed sheet.                                                               |

An authored Scenario offers One slide per page, Slides and notes, Full report and **Play on paper**.
In Play on paper each Scene starts on a new page. Connected choices give the page number to turn to.

**One slide, not one page per reveal step.** The run log records one event each time a slide is shown or a build step is revealed. The slide layouts group the events for the same slide in the same scene visit and print that slide once, in the order it was first shown. **Slides with build steps** chooses how a slide revealed in steps is drawn: **Finished slide** (the default, the highest step the run recorded), **Every step, side by side** (each recorded step small, in a row) or **Every step, stacked** (each recorded step under the last). For recorded slide views, the report draws only the steps in that record. See the solo-run fallback below for visits without slide records. The caption says "built in 4 steps" when every step was shown, and "shown to step 2 of 4" when the presenter moved on early; Observer-safe copies say "shown to step 2" without the number of steps never shown. A slide returned to later in the same visit says "shown twice" and lists the time of each showing. Every drawn step shows the time it was shown. The run data, spreadsheet and evidence bundle keep every recorded event unchanged.

**Slide stages** draw each slide in a box of the slide's shape (16:9 by default, 4:3 under **Page setup**) with the player's own deck theme CSS, scoped to that box, so every theme (Briefing, black, white, simple, night, league) prints with the player's colours, type and heading styles. Briefing slides fill the frame as in the player; other themes keep reveal.js's 960 by 700 slide, centered with its 4% margin. A slide taller than the frame is shrunk to fit, where the player would scroll it. When the player's **View** sets **Use app colors** for a Slides scene on this device, the printed slides use the same app palette and app background. Only the allowlisted static visual is drawn; the preview runs no scripts and keeps its closed content policy (`default-src 'none'; style-src 'unsafe-inline'`). Inline SVG is drawn as SVG through the same allowlist the player uses; images cannot load under that policy, so an image prints as its description. A slide frame holds only slide content: when a visual is unavailable the frame says "Slide preview unavailable", never source text.

**Slide audit** marks the option taken with the run review's arrow and **Choice made**, then lists the **Other options shown**; only options the audience was shown appear. In Full facilitator, a dashed **Not visited from here** line names a scene reachable from that decision that the run never visited. Scene numbers are the step numbers in the run data, so they never skip. The preview moves by scene ("Scene 6 of 21"); the other layouts move by page.

**Run summary** (under **Include**, on by default in Slide audit) lists scenes visited, slides shown, choices made and run time, then the route with the page each scene starts on. Each route row shows the scene title with the Narrative Map's scene symbol and its type ("Decision", "4 slides") on a small line below. **Not visited in this run** gives the count; only Full facilitator, with **Scenes not visited** ticked, lists the titles. Observer-safe and participant copies never name an unvisited scene.

**Include** also offers **Presenter notes** (Full facilitator and confirmed authored notes, off by default), **Scenes not visited** and **Narrative map** (Full facilitator, when the saved scenario matches). The map and the unvisited-scene appendix print at the end of the Slide audit and of the Full report. In the preview, **Scenes not visited** starts ticked for Full facilitator copies and **Narrative map** follows the choice on the review page or in Recover / audit; direct printing still adds neither unless chosen. When the run summary already lists the unvisited titles, the Slide audit does not repeat a titles-only appendix. **Page setup**, closed by default, holds paper size and orientation (paper layouts), slide shape, margins, **Colour** (colour, grayscale, or no backgrounds) and, one level down, header and footer text. Paper size and slide shape stay selected when switching layouts.

**Print / Save PDF** prints the selected layout in Cynario's bundled Inter font, so pages match across systems. When the print sheet closes, printed or cancelled, the preview stays open with its choices and printing is withdrawn until **Print / Save PDF** is chosen again. Existing direct-print actions remain available.

When a Full facilitator report has already been confirmed on the review page or in Recover / audit, **Preview PDF layouts** opens that same report without asking again. A preview that has to prepare a new Full facilitator report asks once, as before. Observer-safe gating is unchanged. An authored preview starts with writing space and asks separately before preparing private notes; switching layouts discards that private authored-note selection.

In **Full facilitator**, the unvisited-scene appendix starts with **Scene titles only**; select **Titles and scene content** on the review page for printable authored material. The narrative map highlights recorded scene visits and labels other scenes. It uses the same named scene cards, scene symbols, chapter order and branch destinations as the Narrative Map in Scenario Detail. The diagram is one connected layout; a tall map continues across printed pages in windows cut between rows of scenes, so no connection is dropped. On a phone the diagram keeps a readable minimum size and scrolls sideways. Recover / audit offers these options only when the saved scenario content matches. Connections represent possible routes. Maps use matching scenario data and support up to 200 scenes and 1,000 connections. The setting does not change the run timeline, JSON or evidence bundle.

In a Full facilitator report, a slide the participant window could not show is drawn as an **authored reference** from the matching revision: the player's own sanitized slide, with anything outside the closed vocabulary (an unknown SVG attribute, a style attribute, an author class) dropped rather than the whole slide refused. The scene line says once "Some slides are drawn from the authored deck, so run-dependent content may be missing."; nothing is added inside the slide. Observer-safe does not gain access to this fallback: it keeps the participant window's record. A missing historical revision still cannot supply a slide body.

On Scenario Home, **Share and export → Print authored Scenario PDF** prints the current authored
Scenes and slides across branches. It keeps unconditional content visible and marks omitted run-dependent passages and values rather than inventing decisions or scores. It is not a record of a run. For an existing run, choose the run
in **Run history** and export its **Readable report**. No new recording or migration is required.

A presented run uses recorded slide positions and reveal steps with the matching saved Scenario.
Solo runs can also record slide positions, build steps and times. The participant PDF shows the
Scene visit. With a matching revision, the confirmed Full facilitator PDF reconstructs recorded
slide views. For visits without slide records, it can show the authored deck as a reference, which
does not establish which steps the player saw. Unavailable historical visuals are not replaced
with a new revision. Safe static SVGs scale to the printable area; unsupported material gets a
notice rather than pages of SVG source.
Unvisited scenes with long or formatted bodies are listed in the facilitator PDF; their full source stays in the JSON. The raw evidence file remains separate. The authored PDF and report do not fetch remote media.
The `test:visual-export-pdfs` browser gate verifies actual A4 and Letter PDFs using Chromium and Poppler. The `test:slide-render-fidelity` browser gate plays a synthetic dark deck solo and presented and checks that printed slide frames draw their SVG, print no source text or provenance wording, use the deck theme and follow **Use app colors**.

### File names

The report, run data and spreadsheet for one run and audience share one stem, for example
`harbor-drill-v2-2026-12-03-solo-participant-7c4a92`:

- the Scenario title and the author-set version, only as that export shows them (a solo run whose
  Scenario was edited since has no version, so neither has its name);
- the UTC date the run started, the same date as the times inside the file;
- `solo` or `presented`, then the audience: `participant`, `observer-safe` or `full-facilitator`;
- the last 6 hex digits of the run id (`run.id` in the file).

Names never include facilitator or participant names, answers or other typed text. They use only
lowercase ASCII letters, digits and hyphens: accents are folded, other characters dropped, and the
title is shortened so the whole stem stays within 120 characters. A part that is missing is left
out; with no usable title the name starts with `cynario-run`. The Markdown audit report uses the
same layout with `audit-report-<audience>`, the evidence bundle with `raw-evidence` (title only
when the saved Scenario matched). No format changes: the run data (`integrity.evidenceFile`) and the report still quote the
evidence bundle's name, now the descriptive one, and nothing reads a name back on import.

Files are made on the device. Nothing is uploaded. The evidence bundle
(`cynario-presentation-audit/1`, see [Presentation Event Log](./presentation-event-log.md)) is
unchanged: it still stores each record as its original saved string with a checksum, because that
is what makes it checkable. The run data file names that bundle and its SHA-256 in `integrity`.

## Solo runs

Runs played alone in the Player are recorded on the device by default, starting at the first
choice. Each run is kept separately (at most 30 per Scenario, oldest removed first), can be deleted
on its own from **Run history**, and recording can be turned off there for the device. The signed
**Save results** file on the end screen is unchanged; below it, the end screen offers the readable
report, run data and spreadsheet for the player's own records, with a warning that they include
what was typed.

A solo run has `run.kind: "solo"` and no presentation event log. Step times come from the play log's
`at` stamps. When a visit has recorded slide views, the export uses their positions, build steps
and `shownAt` times. Without those records, the export can list authored slides with `shownAt: null`.
Missing times are marked `not-recorded`. The default audience is `participant`: what was shown,
chosen and typed, without variable changes, final variables, facilitator notes, support documents
or unplayed Scenes. Full facilitator adds those after a confirmation.

**Run history** (`/scenarios/review?id=<scenario>`, and the panel on Scenario Home) lists solo and
presented runs together, newest first, with Review, Export and Delete. Deleting the current
presentation ends it the same way as **End and remove**.

## Audience setting

- **Observer-safe** (default): only what the record establishes was shown to participants. Scenes,
  slides, options, choices, the outcome and the score. Answers, variables, notes, support documents
  and Scenes that were not presented are `null` with the reason `facilitator-only`.
- **Full facilitator**: adds them. The page asks for confirmation each time, as it does for the
  report.

## Rules every field follows

- **Real values.** Numbers are numbers, lists are lists, yes or no is `true` or `false`. No JSON is
  packed inside a string.
- **Labels with ids.** Every id sits next to the label the author wrote (`scene.id` and
  `scene.title`, an answer's `id`, `variable` and `label`).
- **One time format.** Times are ISO 8601 in UTC. Durations are whole seconds.
- **One numbering.** Steps count from 1. Slides count from 1, and a slide in a vertical stack is
  `2.1`, `2.2`. A build step within a slide is `buildStep`, from 1. The report, this file and the
  spreadsheet use the same numbers ("Slide 2.1 of 3").
- **Nothing silently missing.** A value that was not recorded, or is left out by the audience
  setting, is `null`, and the object it sits in has a `missing` map that names the field and the
  reason.

## Shape

```text
{
  format: "cynario-run-export/1"
  exportedAt                ISO time the file was made
  audience                  "observer-safe" | "full-facilitator" | "participant"
  scenario: { id, title, version, contentVersion, modified, fingerprint, description, author,
              tags, sceneCount }
  run: {
    id, kind ("presented" | "solo"), startedAt, endedAt, durationSeconds, timerSeconds,
    facilitator, participants: { count, roles[] },
    typedByFacilitator: ["facilitator", "participants"]
  }
  outcome: {
    reached, label, status, statusType, score, scoreBand, feedback,
    endingScene: { id, title }, pathLength, scenesVisited
  }
  steps[]: {
    number, scene: { id, title, mode, visit }, enteredAt, durationSeconds, ending,
    shown: { text, basis },
    slides[]: { number, slide, stacked, buildStep, of, title, text, basis, shownAt },
    options[]: { id, label, enabled, chosen },
    choice: { id, label, onFinalRoute },
    answers[]: { id, label, variable, kind, value },          Full facilitator
    variablesChanged[]: { id, label, type, before, after },  Full facilitator
    facilitator: { presenterNotes, perspectiveContext, aiGuidance, slideNotes[],
                   options[]: { id, label, shown, chosen, leadsTo[] } }   Full facilitator
  }
  variables[]: { id, label, type, description, initial, final, changed }   Full facilitator
  supportDocuments[]: { title, content }                                  Full facilitator
  scenesNotPresented[]: { id, title, content, presenterNotes }            Full facilitator
  integrity: { evidenceFile, evidenceSha256, evidenceFormat, scenarioMatch,
               withheldCount, coverage[], limits[] }
  missing?: { field: reason }      on any object, next to the null it explains
}
```

Notes on specific fields:

- `scenario.version` is the Scenario file format (for example `3.0`). `scenario.contentVersion` is
  the version the author typed on the Scenario (`meta.contentVersion`, for example `1.2` or
  `Spring 2027`). It is `null` with `not-set` when the author set none, and `null` with
  `scenario-not-matching` when the saved Scenario no longer matches the run, so a later version is
  never shown against an older run. Every audience setting includes it. The report shows
  "Version 1.2", or "Edited" with the Scenario's edit date when no version is set.
- `run.facilitator` and `run.participants` are typed by the facilitator on the review page and kept
  on that device with the run. Nothing checks them, which is what `typedByFacilitator` says. They are
  never part of the evidence bundle.
- `step.durationSeconds` runs from entering that Scene to entering the next one. The last step runs
  to the end of the run, which is the latest of the last recorded event, the last saved step and the
  last timer save.
- `shown.basis` says where the words came from: `recorded-authored` (recorded as shown, wording
  from the matching Scenario), `reconstructed` (recorded as shown, text rebuilt from the saved run
  state with the same renderer the participant window used) or `authored` (Full facilitator source,
  not proof it was shown).
- `answers[].kind` is `typed`, `picked`, `roll`, `timer` or `captured`. A roll's `variable` is the
  variable it wrote, found from the Scene's rules.
- `choice.onFinalRoute` is `false` for a choice that was taken and later undone.
- `outcome` is stated only when the recorded history and the saved route both end on an ending
  Scene. Otherwise `reached` is `false` and the other fields are `null` with `not-reached` or
  `not-established`.

## Reasons for a missing value

| Reason                                                                          | Meaning                                                                    |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `not-recorded`                                                                  | The run did not record it, for example no timer was used                   |
| `not-typed`                                                                     | A facilitator-typed field was left empty                                   |
| `not-set`                                                                       | The author did not set it, for example no Scenario version                 |
| `facilitator-only`                                                              | Left out by the Observer-safe setting                                      |
| `not-reached`                                                                   | The run stopped before an ending                                           |
| `not-established`                                                               | The record cannot establish it, for example the saved route does not read  |
| `not-on-final-route`                                                            | The visit was later undone or rewritten, so its answers are not attributed |
| `not-a-plain-value`                                                             | The stored value is not plain JSON                                         |
| `slides-listed-separately`                                                      | A Slides Scene; its slides are listed in `slides`                          |
| `scenario-not-matching`, `scene-not-found`                                      | The saved Scenario does not match the run                                  |
| `display-rules`, `engine-not-reconstructable`, `state-not-recorded`             | Observer-safe could not rebuild the shown text from saved state            |
| `reconstruction-failed`, `not-audience-displayable`, `mode-not-reconstructable` | The participant display would not show it as text                          |
| `not-recorded-as-shown`                                                         | Not recorded as shown to participants                                      |

## Spreadsheet (CSV)

Columns: `step, scene_id, scene, mode, entered_at, duration_seconds, row_type, item_id, label,
value, previous_value`.

The rows after the header carry what the file name is built from, in the same columns:
`scenario` rows for `contentVersion` (the Scenario version, empty when none was set) and `title`
(empty when the export withholds it), then `run` rows for `id`, `kind` (`solo` or `presented`),
`startedAt` and `audience`. Typed details such as the facilitator's name are not among them. Each step has one `step` row, then one row for each slide (`slide`), the choice (`choice`), each
answer (`answer`) and each variable change (`variable`, with the old value in `previous_value`).
After the steps come one `outcome` row and, for Full facilitator, one `final_variable` row per
variable. A cell that starts with `=`, `+`, `-` or `@` is prefixed with `'` so a spreadsheet
does not run it as a formula.

## Readable report

The report renders the same model. "What was shown", facilitator notes and support documents are
formatted through the participant display's own renderer and then the audience allowlist, which
admits plain structure only (no links, media, scripts or attributes). Anything the allowlist refuses
is shown as plain text. Printing gives A4 or Letter pages with the Scenario name and audience at the
top, and the run, date and "Page N of M" at the bottom.
