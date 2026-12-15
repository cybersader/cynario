# Data Model

> Defining how scenarios are structured in Cynario.

## Core Concepts

```
Scenario
├── Metadata (title, description, author, tags, optional version text, optional content-addressed cover)
├── Nodes[] (Scenes — points in the scenario)
│   ├── id
│   ├── type (visual hint: node | start | decision | outcome | info | custom)
│   ├── data
│   │   ├── title
│   │   ├── sceneMode? (decision | slides | quiz | video | image | custom)
│   │   ├── content (markup)
│   │   ├── outputs[] (the paths out of this Scene)
│   │   ├── perspectiveContext? / presenterNotes? / aiGuidance? (portable facilitation text)
│   │   └── logic? (optional onEnter / onExit effects)
│   └── position (x, y for the canvas)
├── Edges[] (paths drawn between nodes)
│   ├── id
│   ├── source (node id)
│   ├── target (node id)
│   ├── sourceHandle (the output/path this edge leaves from)
│   └── data (label, condition, logic)
├── startNodeId? (entry Scene; otherwise the start-type or first node)
├── Settings? (replay/progress/back-navigation flags, theme, undoModel,
│   markup { v: 1, engine: legacy | markdoc | remark }, per-Mode presentation, tracking)
├── Facilitation? (v1: supportDocuments[] and runtimeSharingDefault)
├── Variables[] / Computed[] (optional declared state and read-only expression values)
├── Segments[] (deprecated named conditions; read/migrate only)
├── OutcomeRules[] (ranked, first-match ending/score/feedback)
└── Statuses[] (reusable ending labels referenced by an outcome's statusId)
```

A Choice is an Output on the Scene plus its Path on the wire (joined by `getChoice()`).

## JSON Schema (normative)

The normative, machine-readable contract for a complete `.cynario` Scenario is generated from the
TypeScript source of truth and committed at:

> [`schemas/cynario-v3.schema.json`](../schemas/cynario-v3.schema.json) — JSON
> Schema **draft 2020-12**, generated from [`src/types/scenario.ts`](../src/types/scenario.ts)
> (the `CynarioFile` wrapper) plus the embedded logic AST in
> [`src/lib/logic/types.ts`](../src/lib/logic/types.ts).

It is the artifact a third-party tool should read/write against — it models the
current v3 surface (`meta`, `startNodeId`, unified `outputs[]`, normalized
Image/Video spatial presentations, `variables` / `computed` / `outcomeRules`,
node/edge `logic`, and the `CynarioFile` export wrapper that import hard-requires).
Do not hand-edit it; regenerate after any type change with `bun run gen:schema`.
A drift guard (`bun run check:schema`, wired into CI) fails the build if the
committed schema falls out of sync with the types. The frozen
[`schemas/cynario-v2.schema.json`](../schemas/cynario-v2.schema.json) remains the
historical 2.x contract and rollback companion; it is not the current writer
contract.

### Scenario change sets (separate intent contract)

The v3 Scenario schema above defines the complete canonical `.cynario` content. Incremental authoring
uses a separate, intent-only wire contract:

- [`schemas/cynario-scenario-change-v1.schema.json`](../schemas/cynario-scenario-change-v1.schema.json)
  is the authoritative `cynario-scenario-change/1` JSON Schema;
- [`src/types/scenarioChange.ts`](../src/types/scenarioChange.ts) defines the matching wire, parse,
  preflight, preview, and commit-result types.

A `.cynario-change` file is not a complete Scenario, independently playable source, or replacement
for `.cynario`. It targets an already-saved v3 Scenario by exact Scenario ID, schema version, and
content fingerprint. Extensions aid routing, but JSON `format` and target fields are authoritative.
Applying a valid change set must produce a complete Scenario that passes both the v3 JSON Schema and
runtime semantic validation.

The shipped `cynario-scenario-change/1` contract accepts only:

| Operation      | Current boundary                                                                                             |
| -------------- | ------------------------------------------------------------------------------------------------------------ |
| `scene.add`    | Add one complete new Scene with fresh structural IDs.                                                        |
| `scene.update` | Set visual fields or bounded Scene facilitation text; JSON `null` clears only the three facilitation fields. |
| `output.add`   | Add one Output to a named Scene.                                                                             |
| `path.connect` | Create a new Path from a currently unconnected Output; never update or rewire it.                            |

One or many loose change files may form one explicit dependency-ordered atomic batch. Deletion, ID
renaming, complete-array replacement, existing-Path rewiring, force apply, partial apply, automatic
rebase, and additional operation families are not part of the current schema.

### General facilitation metadata

Scenario 3 keeps facilitation authoring optional and additive:

```ts
interface ScenarioFacilitationV1 {
  v: 1;
  supportDocuments?: Array<{ id: string; title: string; content: string }>; // id is UUIDv4
  runtimeSharingDefault?: 'none' | 'participant-visible' | 'full';
}

interface NodeData {
  perspectiveContext?: string;
  presenterNotes?: string;
  aiGuidance?: string;
}
```

An absent runtime-sharing default resolves to `participant-visible` without writing an empty
`facilitation` object. Support-document IDs are immutable UUIDv4 values unique within the Scenario;
titles are nonblank and at most 200 Unicode code points. A Scenario may contain up to 32 documents
that share a body budget of 1,048,576 Unicode code points. One document can use the whole budget.
Edits that exceed it are refused without shortening the draft, and over-budget imports are refused
in full. Scene limits are 16 KiB perspective context, 64 KiB presenter notes, and 32 KiB AI guidance.
The whole-Scenario 2,000,000-character cap still applies.

These fields are authored text, not an access-control boundary. The ordinary Player omits them, while
complete Scenario files, source/federation content, Marketplace artifacts, AI edit kits, and SCORM
packages preserve them. Portable results, PlayLogs, creation AI Context Packs, and public listing
projections do not include their bodies. Support documents are inline Markdown-compatible inert text;
binary attachments and structured world/fact graphs are outside this version.

### Authored Player presentation

Presentation is optional, versioned, and Mode-owned. RC C defines only Decision v1:

```ts
interface DecisionPresentationV1 {
  v: 1;
  width?: 'narrow' | 'comfortable' | 'wide';
  density?: 'compact' | 'relaxed';
  placement?: 'docked' | 'after-content';
}

interface ScenarioPresentationByMode {
  decision?: DecisionPresentationV1;
}
```

Scenario defaults live at `settings.presentation`; field-level Scene overrides live at
`node.data.presentation`. Absent fields resolve independently through product default → browser-local user
default → Scenario → Scene. Browser-local user defaults and the separate opt-in participant-comfort
overlay remain in `cynario_settings`, never Scenario JSON. Participant comfort may override Decision width
and density only; it cannot alter Mode, theme, or placement. Empty Mode/root containers are pruned, and
unknown versions, Modes, keys, enums, `choiceStyle`, or shell/background fields are rejected.

Decision width caps are 34rem, 42rem, and 54rem. The continuous themed canvas is fixed Player/Preview
shell behavior, not persisted presentation vocabulary. Inline authored choices remain inline; docking can
apply only to unplaced Decision routing choices. Inputs, Continue, completion, result export, and Back
remain after-content.

### Facilitated presentation records (runtime sidecars, not Scenario data)

Presentation Event Logs are separate browser-local envelopes for factual participant-surface
commitments during an explicitly activated facilitated run. Every run binds to one Scenario ID, schema
version, modified stamp, and content fingerprint, but no presentation record is embedded in Scenario
JSON or changes the v3 schema.

`cynario-presentation-events/1` and `/2` are frozen historical reader formats. Version 1 records
`scene.entered` and, only for an explicit Decision Scene, `decision.shown`; version 2 preserves those
events and adds `slide.shown`. New writable runs use `cynario-presentation-events/3`, preserving the
version 2 union while allowing a standard Decision routing choice to record truthful `docked` placement.
Frozen v1/v2 Decision events remain limited to `inline` and `after-content`. `slide.shown` carries only
the stable Slides Scene ID, `sceneMode: 'slides'`, and zero-based horizontal/vertical position, as fixed
by the [Slides topology invariant](#slides-topology-invariant). Initial Slides settlement writes
`scene.entered` and `slide.shown` atomically; later Previous, Next, or direct authored collection
selection appends only one target `slide.shown` for the confirmed coordinate. Failed Mode-state or event
persistence does not confirm movement and gates later Presenter commands until a new run.
Reload/remount at the same position dedupes, while A → B → A remains three factual slide records.

#### Slides topology invariant

This is the canonical statement; other pages link here. Slides coordinates are defined only by
top-of-file frontmatter, horizontal `---`, and vertical `--` separators (each on its own line) in the exact
authored Slides `node.data.content` (bound to the run's Scenario revision in a facilitated run). The
authored structure is recognized once across leading blanks and LF/CRLF/mixed line endings. Legacy/remark
conditional scope may span separators, but grouped resolution is bucketed back into those fixed surfaces;
malformed conditional-looking syntax fails closed without revealing later slides or notes.
Markdoc Slides conditionals remain unsupported. Runtime bindings are literal inert visible text, while
authored Markdown remains active; separator-, frontmatter-, note-, fragment-, media-, or section-looking
authored/runtime payloads cannot add, remove, merge, renumber, or retarget coordinates. Ordinary Player
rendering and the facilitated Presenter share this invariant.

Events contain stable IDs and sequence/occurrence identity. They exclude labels, prose, whole-deck
source, next-surface notes, PlayLog payloads, captured values, variables, rolls, AI guidance, support
documents, and other facilitation bodies.

Exact facilitated reopening also uses separate `cynario-presentation-current/1`,
`cynario-facilitated-play/1`, `cynario-presentation-timer/1`, and
`cynario-presentation-mode-state/1` sidecars. The participant-owned Mode record stores only the exact
run's current Slides Scene and H/V position plus its compare-and-set revision. Missing, corrupt,
future-version, Scenario-mismatched, PlayLog-mismatched, or invalid-position Mode state is preserved and
refused; Cynario requires **Start new presentation** rather than inventing `{0,0}`.

These records remain outside Scenario operations, P2P, change sets, export/import, duplicate/fork,
results, LMS resume, SCORM, Marketplace/federation, Create with AI Context Packs, and AI edit kits. They
bind to a Scenario revision but add no Scenario fields and do not change the v3 schema. They leave the
browser only through explicit, disclosed facilitator actions: the Presenter AI facilitation context copy
(`cynario-facilitation-run-context/1`), **Copy Confirmed Events**, and the Scenario Home audit bundle
(`cynario-presentation-audit/1`) and readable report downloads. See
[Presentation Event Log contract](./presentation-event-log.md#explicit-egress-paths).

### AI edit kit (context packaging, not a data-model contract)

`cynario-ai-edit-kit/1` packages one owned Scenario for an external edit turn. It does not define a
third Scenario representation and its ZIP is not accepted as Import or `.cynario-changes.zip` input.
The package contains:

- `scenario/current-scenario.json`: the complete canonical Scenario 3 snapshot;
- `target.json`: exact app-assigned Scenario ID, `3.0` schema version, current content fingerprint,
  return format, and the four supported operations;
- `scenario/entity-index.json`: deterministic Scene, Output, and Path coordinates plus read-only
  comprehension coordinates for unsupported variables, computed values, legacy segments, outcomes,
  statuses, support-document IDs/titles, the resolved runtime-sharing default, stored logic rules, and
  branches;
- the authoritative Scenario and standalone Scenario-change schemas, edit-only instructions, one
  schema-valid illustrative change set, copy payload, README, and manifest.

The kit's full inclusion and exclusion list (what is never read or serialized) is maintained once in
[AI Context Pack and Scenario-change boundary](./architecture.md#ai-context-pack-and-scenario-change-boundary).
The complete Scenario remains the sole content authority. The entity index is an addressing aid and
cannot expand operation support. Every returned `.cynario-change` still targets the exact `target.json`
coordinates and passes the ordinary change-set parse/preflight/confirmation/commit boundary.

### The logic AST is the security-relevant half

The `LogicNode` / `Action` grammar embedded throughout (guards, `onEnter` /
`onExit` effects, `computed` expressions, `outcomeRules`) is JSON but is **not**
free-form: on import it is validated fail-closed against an allow-list of
operators and functions with depth/size caps (see `src/lib/logic/types.ts` —
`ALLOWED_OPS`, `ALLOWED_FNS`, `MAX_DEPTH`, `MAX_NODES`, `FORBIDDEN_KEYS`). A
third party emitting logic MUST stay inside that allow-list; unknown operators,
over-deep trees, or proto-pollution keys are rejected, never coerced. Treat this
as the trust boundary of the format.

### Legacy fields (still loaded, do not emit)

These appear in the schema for back-compat so old files keep validating, but new
writers should not produce them:

| Field                                    | Status                                                                         |
| ---------------------------------------- | ------------------------------------------------------------------------------ |
| `node.data.choices[]` (`Choice`)         | Superseded by `node.data.outputs[]`. Read/migrate-only.                        |
| `scenario.segments[]` (`NamedCondition`) | Authoring frozen — use a boolean `computed` value. Still evaluated at runtime. |
| `edge.data.condition` (string)           | Legacy string guard — use `edge.data.logic.visibility` (an AST).               |
| `node.data.contentType: "mdx"`           | Never rendered; coerced → `"markdown"` on load. Do not emit.                   |

## Example Scenario

The current schema version is **3.0** (schema major 3). Every current wrapper sets both `cynario` and
`scenario.version` to `3.0`; older 1.x and 2.x inputs are receipt-validated and migrated before a
current save or export is emitted.

This compact v3 export uses the current `meta`, `data.outputs[]`, `sourceHandle`, and optional
Scenario-owned cover contracts. The cover reference names content-addressed bytes carried with the
canonical Scenario JSON by an asset-bearing `.cynario.zip` transport bundle; the ZIP is not a second
canonical document format, and the reference is never a remote URL inside Scenario JSON.

```json
{
  "cynario": "3.0",
  "exported": "2026-07-31T12:00:00.000Z",
  "scenario": {
    "id": "supplier-outage-tabletop",
    "version": "3.0",
    "startNodeId": "brief",
    "meta": {
      "title": "Supplier outage tabletop",
      "description": "Practice the first response to a critical supplier outage.",
      "author": "Continuity team",
      "tags": ["tabletop", "continuity"],
      "created": "2026-07-31T12:00:00.000Z",
      "modified": "2026-07-31T12:00:00.000Z",
      "cover": {
        "image": "asset:sha256-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "focalPoint": { "x": 0.5, "y": 0.4 }
      }
    },
    "nodes": [
      {
        "id": "brief",
        "type": "start",
        "position": { "x": 0, "y": 0 },
        "data": {
          "title": "The alert",
          "content": "Your critical supplier reports a multi-day outage. What happens next?",
          "sceneMode": "decision",
          "outputs": [{ "id": "escalate", "label": "Open the continuity plan" }]
        }
      },
      {
        "id": "response",
        "type": "outcome",
        "position": { "x": 320, "y": 0 },
        "data": {
          "title": "Coordinated response",
          "content": "The response team confirms owners, impacts, and the next decision point.",
          "sceneMode": "decision",
          "outputs": []
        }
      }
    ],
    "edges": [
      {
        "id": "brief-response",
        "source": "brief",
        "target": "response",
        "sourceHandle": "escalate"
      }
    ]
  }
}
```

### Image Scenes

Image Mode stores one local passive-raster source plus an explicit accessibility declaration:

```json
{
  "sceneMode": "image",
  "image": {
    "v": 1,
    "src": "asset:sha256-<64 lowercase hex characters>",
    "accessibility": { "kind": "described", "description": "A server rack" }
  }
}
```

A decorative image instead uses `{ "kind": "decorative" }`. Descriptions must already be trimmed,
non-empty, and at most 1,000 characters. Remote, relative, data, persisted blob, SVG, GIF, HTML, and
MIME/signature-mismatched sources are refused. The decoded raster must be `1..8192` pixels on each
axis and at most 40,000,000 pixels total; encoded bytes are capped at 25 MiB.

An Image hotspot is an ordinary button Output with a mode-keyed spatial presentation. The same
normalized geometry union is used by Image and Video, and may contain a rectangle or a polygon:

```json
{
  "id": "inspect-rack",
  "type": "button",
  "label": "Inspect the rack",
  "presentations": {
    "image": {
      "v": 2,
      "geometry": {
        "kind": "polygon",
        "points": [
          { "x": 0.1, "y": 0.2 },
          { "x": 0.4, "y": 0.2 },
          { "x": 0.3, "y": 0.6 }
        ]
      }
    }
  }
}
```

Coordinates are normalized to the intrinsic media plane (`0..1`). Rectangles have positive dimensions
and stay wholly inside that plane. Polygons contain 3–64 `{ x, y }` points, omit a repeated closing
point, and derive their bounding box rather than persisting one. Image uses `image: { v: 2, geometry }`;
Video uses `video: { v: 1, geometry, start, end, ... }`. Geometry remains presentational: the same Output
ID, Rules/effects, `sourceHandle` Path, runtime activation, and PlayLog behavior remain authoritative.
Scenario 3 rejects legacy `output.metadata.region` shadows. Inactive Image/Video configurations and
presentations remain persisted but inert, so switching Modes is reversible.

### Scenario version (`meta.contentVersion`)

`meta.contentVersion` is an optional version the author types on the Scenario, for example `1.2` or
`Spring 2027`. Authors set it in Settings, Scenario details. Run reports, the run data JSON and the
CSV show it, and it is safe for observers to see.

It is named `contentVersion` because the top-level `Scenario.version` is already the file format
version (`3.0`), which the app sets and migrates. The two never mix: changing the content version does
not change how the file is read, and nothing compares or sorts it.

When present it must be one line of plain text: no line breaks, tabs or other control characters, no
spaces at either end, and at most 40 characters. Anything else is refused on import. Older Scenarios
have no `contentVersion` and remain valid; nothing is added on load or migration. Clearing the field
removes the key.

`meta.cover.image` must be an `asset:sha256-…` reference. Optional `focalPoint.x` and `.y` are finite
numbers from `0` through `1`. The cover upload/import boundary accepts only passive raster PNG, JPEG,
WebP, or AVIF whose declared MIME matches file magic. SVG, HTML, remote URLs, data URLs, unknown keys,
and out-of-range focal points are refused. A cover-less Scenario remains valid and uses the app-owned
abstract fallback.

The canonical Scenario JSON contains the reference and crop metadata, not the image bytes. Use the
asset-bearing `.cynario.zip` transport when the cover should travel with that same canonical Scenario.
Plain Marketplace publication projects verified cover bytes as public hash-bound source assets;
protected catalog v3 keeps the projection encrypted until unlock. Readers remain compatible with
protected catalog v1 and v2.

## Design Decisions

### Why JSON?

- Human-readable and editable
- Universal import/export
- Easy to version control
- No database required initially

### Why separate nodes and edges?

- Matches graph theory model
- Compatible with Svelte Flow's data structure
- Allows complex branching without duplication
- Edges can have their own metadata

### Node Types

`type` is a **visual hint** (template preset), not a behavioral constraint. Behavior comes from
structure: a Scene with no outgoing paths is terminal; one with several paths is a branch. The
look is inferred from structure unless `type` overrides it.

- **node** - Generic Scene (default); look inferred from structure
- **start** - Entry-point styling (the entry point itself is set by `startNodeId`)
- **decision** - Branch styling (multiple paths out)
- **outcome** - Terminal styling (success / failure / neutral)
- **info** - Single-path styling
- **custom** - Author-defined styling

> v1 used `start` / `standard` / `ending`; those still load (`standard` → generic, `ending` →
> outcome).

### Logic & State (v2)

Logic and state are part of the data model today — all optional and additive, so old scenarios
stay valid. See [`src/types/scenario.ts`](../src/types/scenario.ts) and the
[concepts](./concepts/README.md):

- **Variables** - declared scenario state: `number`, `boolean`, `string`, `enum`, `list`
  (`scenario.variables[]`).
- **Logic** - one rule shape: **WHEN** a trigger, **IF/WHILE** a condition, **DO** an effect.
  Per-Scene lifecycle logic (`onEnter` / `onExit`) and per-path logic (visibility, on-choice
  effects, routing guards) live on nodes and edges.
- **Conditions / expressions** - a JSON-native, sandboxed logic AST, evaluated by an
  allow-listed interpreter (never `eval`, no loops, depth/size caps) so imported and peer-shared
  scenarios are safe to run.
- **Computed values, named conditions, ranked outcome rules** - `computed[]`, `segments[]`, and
  `outcomeRules[]` back scoring and endings.

### Future Considerations

- **Media** - broader unimplemented media kinds such as audio and richer interactive elements
- **Templates / presets** - common Scene shapes offered without enforcement
