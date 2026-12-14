# Presentation Event Log contract

The Presentation Event Log is a separate, browser-local record of participant-facing content that
Cynario actually committed for display during an explicitly facilitated run.

It is not the Scenario, the gameplay `PlayLog`, a portable result, analytics, or authenticated audit
evidence.

## Why it is separate from PlayLog

The two logs answer different questions:

| Log                    | Question                                                                                    | Back behavior                                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `PlayLog`              | Which choices, effects, captures, rolls, and timers reconstruct the current gameplay state? | Linear Back truncates the route so replay reconstructs the earlier state                                     |
| Presentation Event Log | Which participant-facing Scene or Decision surface was committed for display?               | Append-only; Back records a new presentation occurrence because participants cannot unsee an earlier display |

A runtime Scene entry is not proof that a participant surface rendered. Presentation events are
therefore emitted only after the final Player projection has committed, not from `startSession`,
`recordChoice`, `onNodeChange`, or `onProgress`.

## Activation boundary

Recording is opt-in through an explicitly injected Player recorder. Ordinary Player routes, Builder
Scene tests, previews, mobile embedding, SCORM/package playback, and learning hosts do not discover or
activate a recorder from URL parameters, localStorage, global state, launch origin, or package mode.

The claimed participant window is the sole production caller: it opens the recorder for its exact
facilitated run and injects it into the one authoritative `ScenarioPlayer`. The presenter shell may read
and display confirmed event history, but it cannot append, edit, delete, or synthesize events. A
duplicate, stale, or unclaimed participant never activates a recorder. Presenter Slice 4 adds Slides
recording through this same participant-owned settlement chokepoint; no iframe or presenter code writes
events.

## Formats and current writer

Versions 1 and 2 are frozen historical data. Readers continue to validate and list both, but new
facilitated runs write version 3 and an older run cannot be reopened for append.

### Version 1 envelope

```ts
interface PresentationEventLogV1 {
  format: 'cynario-presentation-events/1';
  v: 1;
  binding: {
    scenarioId: string;
    schemaVersion: string;
    scenarioModified: string;
    contentFingerprint: `sha256-${string}`;
  };
  run: {
    id: string; // canonical UUIDv4
    revision: number;
    createdAt: string;
    updatedAt: string;
  };
  events: PresentationEventV1[];
  incomplete: null | {
    reason: 'event-cap' | 'size-cap' | 'quota-or-storage';
    at: string;
    markerPersisted: boolean;
  };
}
```

The run binds to the Scenario ID, schema version, `meta.modified`, and canonical content fingerprint at
creation. A later Scenario revision cannot silently restamp or continue the old history.

Unknown versions and structurally corrupt bytes are refused and preserved until explicit deletion.

### Version 2 and 3 envelopes

`cynario-presentation-events/2` keeps the same binding, run metadata, caps, incomplete marker, sequence,
occurrence, and mixed-version run-index principles. Its event union preserves the version 1 events and
adds `slide.shown`.

`cynario-presentation-events/3` preserves that envelope and event union while widening only the
`decision.shown` placement grammar so a standard routing choice can truthfully record `docked`. Inputs,
Continue, completion, result export, and Back remain after-content and are not reclassified as docked.
Existing version 1 and 2 bytes are never rewritten or silently upgraded.

## Event grammar

All versions support two foundational factual events.

### `scene.entered`

Records:

- stable Scene ID;
- the persisted normalized `sceneMode`, or `null` when the Scene does not declare one.

The event does not infer a Mode merely because several Modes share a render pipeline.

### `decision.shown`

Only an explicit `sceneMode: 'decision'` produces this event. Quiz and Custom may share the default
render pipeline but are not labeled as Decision.

The event records the final participant-visible authored Output projection:

```ts
interface ShownDecisionOutput {
  outputId: string;
  control: 'choice' | 'input';
  enabled: boolean;
  surface: 'scene-content' | 'standard-affordances';
  placement: 'inline' | 'docked' | 'after-content';
}
```

The Output list may be empty when a Decision Scene commits without an exposed authored Output.
Synthetic Continue is not misrepresented as an authored Output.

Version 1 stops here. Versions 2 and 3 still give Image and Video only `scene.entered`; their exhibits,
hotspots, and media cues require later Mode-specific adapters. Frozen versions 1 and 2 accept only
`inline` or `after-content`; version 3 additionally accepts `docked` only for a choice on the
`standard-affordances` surface.

### `slide.shown`

Only a settled Slides adapter position produces this version 2-or-later event. It records:

- stable Slides Scene ID;
- exact persisted `sceneMode: 'slides'`;
- zero-based `{ horizontal, vertical }` position.

It contains no fragment, label, prose, preview HTML, speaker note, media state, Output details, PlayLog
payload, variable, capture, roll, AI guidance, or support-document content.

Initial Slides entry atomically appends `scene.entered` plus `slide.shown {0,0}`. Presenter collection
selection may target any valid authored coordinate; Previous and Next use the authored neighbors. Later
Previous, Next,
or direct collection selection appends only one `slide.shown` for the participant-confirmed authored H/V
target in the current Scene occurrence. A direct jump does not invent events for skipped intermediate
slides. Authored frontmatter and separators define those coordinates once; line-ending differences,
conditionals spanning separators, runtime values, notes, and authored/runtime section-like payloads cannot
add or retarget event positions. One event type covers both horizontal slides and vertical subslides;
there is no `subslide.shown` event.

## Sequence and occurrence identity

Every event carries:

- contiguous `seq`, starting at 1;
- deterministic `eventId` derived from run ID and sequence;
- an `occurrence` number and deterministic occurrence ID;
- a canonical SHA-256 `occurrenceKey`;
- client `occurredAt` bookkeeping time.

Sequence order is authoritative. A client timestamp is not a trusted clock.

One committed Scene occurrence is atomic. `scene.entered` and an eligible `decision.shown` share an
occurrence and land in one storage write or neither lands. Initial Slides `scene.entered` and
`slide.shown` also land together; later in-Scene `slide.shown` events keep that Scene occurrence identity.

The occurrence key hashes only non-sensitive route identity:

```ts
{
  playCreatedAt: log.created,
  playSeed: log.seed,
  startNodeId: log.startNodeId,
  route: log.steps.map(({ nodeId, choice }) => ({
    nodeId,
    choice: choice ?? null,
  })),
}
```

The key input excludes PlayLog payloads, captured values, variables, Output labels, Scenario prose,
perspective context, presenter notes, AI guidance, and support documents. The same route identity always
produces the same key; Restart forces a new occurrence by bypassing dedupe, not by salting the hash.

## Dedupe and replay behavior

Dedupe compares only the immediately preceding committed occurrence key:

- a reactive rerender dedupes;
- reload or remount at the same current PlayLog and Mode position dedupes;
- Slides navigation to any valid authored H/V target appends one `slide.shown` after participant settlement;
- Slides A → B → A appends all three factual positions;
- gameplay Back to an earlier Scene appends because a different occurrence intervened;
- gameplay Back re-entry into Slides starts that new occurrence at `{0,0}`;
- forward again after Back appends;
- loops append;
- gameplay Restart in the same presentation run bypasses adjacent dedupe, creates a new occurrence, and resets Slides Mode state to `{0,0}` without changing the route-hash preimage;
- a new facilitated run requires an explicit new run ID.

Presentation history never truncates when gameplay Back truncates the PlayLog.

## Persistence and failure behavior

Each run is stored separately under a Scenario-scoped browser key, with a small per-Scenario run index
for discovery.

Hard per-run limits:

```ts
MAX_PRESENTATION_EVENTS = 2_000;
MAX_PRESENTATION_LOG_BYTES = 524_288;
```

Before append, Cynario validates the existing envelope and proposed complete envelope, event count, and
UTF-8 serialized byte count.

A cap or storage failure never causes sampling, eviction, compaction, partial occurrence, or silent
tail truncation. The recorder attempts to persist an `incomplete` marker with the reason and rejects
the occurrence. It then latches against further append attempts. For Slides, failed Mode-state or event
settlement does not confirm or move the Presenter target; the failed-run gate blocks later navigation and
exit commands until **Start new presentation**. The result reports whether the marker itself landed when
storage was unavailable or full.

Corrupt and future-version records remain untouched. Explicit Scenario deletion removes indexed and
prefix-matching run keys so an unreadable index cannot orphan history.

Duplicate, fork, import, and save-as operations do not copy presentation history to another Scenario
ID.

## Privacy and claim limits

Presentation history is sensitive operational metadata. It may reveal which content, choices, or
perspectives a facilitated group encountered.

It proves only that Cynario committed a participant-facing projection. It does not prove:

- attendance or identity;
- attention or understanding;
- agreement or approval;
- learning or compliance;
- that the facilitator displayed the intended window honestly;
- trusted time;
- Scenario authorship or publisher authority.

The log remains outside:

- canonical Scenario JSON and schemas;
- authoring operations, undo/redo, P2P collaboration, and Scenario change sets;
- PlayLog reconstruction, portable results, and LMS resume envelopes;
- `.cynario`, ZIP, Marketplace/federation, SCORM, and sharing artifacts;
- Create with AI Context Packs and AI edit kits;
- audience transport: remote viewers receive only the current confirmed view, never event history.

Cynario never sends presentation history to a provider or over the network on its own. It leaves the
browser only through the explicit, disclosed facilitator actions below.

## Explicit egress paths

Each path is a separate user action with its own disclosure and confirmation. Nothing is transferred
when a dialog opens or a payload is prepared; clipboard history, synced devices, backups, and
recipients may retain what was copied or downloaded, and copied bytes cannot be recalled.

| Path                     | Trigger                                                                                                                                                                                                              | Contains                                                                                                                                                                                                                            | Excludes                                                                                                                                |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| AI facilitation context  | Presenter **Live AI facilitation**: review the **What gets shared** disclosure, tick the acknowledgement, then one **Prepare & copy** (a prepared package whose disclosure differs from the one shown is not copied) | `cynario-facilitation-run-context/1`: resolved authored variables/setup, the retained PlayLog with selected choices and submitted inputs, recorded capture/random/timer values, computed values, and the full durable shown history | Undo-discarded choices and inputs, historic rendered prose, participant knowledge, prior advice, the runtime Mode envelope, asset bytes |
| Presenter section copy   | Presenter **Copy Confirmed Events**: prepare locally, review the disclosure, confirm, copy                                                                                                                           | Every available durable, validated shown event of the current run, with incomplete history labelled; Scene titles resolve from the current authored Scenario                                                                        | Complete Scenario JSON, other Scene notes, a selected-answer transcript, historical prose, fetched assets                               |
| Audit bundle download    | Scenario Home **Recover / audit**: **Prepare audit bundle**, review scope, **Download audit bundle**                                                                                                                 | `cynario-presentation-audit/1` plaintext JSON (see below)                                                                                                                                                                           | Omitted or unverifiable artifacts are named with a reason, never silently dropped                                                       |
| Readable audit report    | Same recovery page: choose an audience, then open the printable report or **Download report (.md)**                                                                                                                  | A summary derived from the same capture (see below)                                                                                                                                                                                 | Observer-safe reports exclude notes, support documents, unshown branches, destinations, and saved answers                               |
| Run data and spreadsheet | Run review page **Export**: **Run data** (JSON) or **Spreadsheet** (CSV) under the current audience setting                                                                                                          | `cynario-run-export/1`, see [Run data export](./run-export.md)                                                                                                                                                                      | Observer-safe files exclude answers, variables, notes, support documents and Scenes not presented                                       |

The AI facilitation disclosure records `providerAccess: none` and `network: none`: Cynario copies the
package to the clipboard and makes no provider call. Protected-source content requires a fresh
protected confirmation for each transfer. Returning advice through `cynario-facilitation-response/1` is
optional and changes only in-memory Presenter advice, never the Scenario or the participant window.

## Presentation audit bundle and readable report

The Scenario Home **Recover / audit** page (`/scenarios/recovery`) captures the surviving evidence for
one run and offers two local downloads. Nothing is uploaded or copied to the clipboard.

**Review this run** in Presenter and **Review local runs** on Scenario Home open a read-only review
(`/scenarios/review`) with the Observer-safe report first. Its one **Export** area offers the readable
report (print or save as PDF), the run data file and spreadsheet described in
[Run data export](./run-export.md), and this audit bundle. One audience setting controls the report,
the run data and the spreadsheet; the bundle is always the full raw record and asks before saving. Local history lists runs indexed for
this Scenario on this device. Selecting an earlier run never resumes it or changes the current run.

A current-run entry rejects a replacement pointer. A historical entry pins and validates the
Scenario index, exact run ID and event binding instead. Its bundle omits the original selection
pointer and its timestamp rather than substituting today’s pointer or exporting the multi-run index.
Missing or mismatched checkpoints do not establish choices. Deleting Scenario data or clearing
browser storage can remove history.

The **audit bundle** is plaintext JSON in format `cynario-presentation-audit/1`, capped at 16 MiB
(`PRESENTATION_AUDIT_MAX_BYTES`) and named like `<title>-<date>-presented-raw-evidence-<id>.json` (see [Run data export](./run-export.md#file-names)). It carries the eligible
surviving records for the run: selection, event history, facilitated Play, Mode state, timer,
facilitation lineage, and the matching saved Scenario. The disclosure states whether saved answers and
values, matching Scenario content, notes, and unshown branches are included. Each artifact is either
validated, kept as opaque raw bytes, or omitted with an explicit reason. Capture-time SHA-256 hashes
establish byte identity, not historical authenticity; preparation and transfer metadata is not a
complete transfer ledger or proof of receipt. Anyone holding the file can read or redistribute it.

The **readable report** (`cynario-presentation-audit-report/1`) is a Markdown or printable summary of
the same capture: Scenes in visit order, options shown, choices the record establishes, the ending, and
run timing. It names the bundle's exact filename and SHA-256 digest; the bundle stays the evidence.
Authored text is escaped. Two audiences exist:

- **Observer-safe** (default) includes an item only when recorded events establish it was presented;
  anything uncertain is withheld with a reason and counted in the report's limits.
- **Full facilitator** adds facilitator notes, support documents, unshown branches, and saved answers.
  It is protected content and requires confirmation.

On the recovery page, changing the audience closes the open report and cancels any pending report
confirmation; open a new report for the selected audience before printing. On the review page the
current report stays on screen until the new audience's report replaces it, and declining Full
facilitator keeps the Observer-safe report. Switching back to **Full facilitator** requires fresh
confirmation; previously downloaded files are not changed.

Neither artifact proves attendance, attention, understanding, compliance, or trusted time.

Any future synchronization, centralized analytics, identity binding, or authenticated audit claim
requires a separate versioned contract and disclosure review.

## Current non-goals

- Remote participant input: audience viewers are read-only and receive no event history.
- Participant voting, choices, or presenter-submitted participant input.
- Scene picking or a generic **Up next** prediction.
- Reveal fragment telemetry or control.
- Image/Video exhibit, hotspot, cue, or media-position telemetry.
- Media command bridges or runtime-state transfer to the presenter.
- Automatic AI transfer, provider calls, direct display of AI output to participants, or **Show to room**.
- Live notes editing.
- Structured world, entity, fact, relationship, or branching-timeline data.
- Attendance, compliance, or authenticated audit-evidence claims.
