# Player Modes

**Current contract as of 2026-09-01.** This document defines Cynario's six Scene Modes and their relationship to the shared Scenario model. Historical editor proposals and implementation backlogs belong in the living roadmap or archive, not in this stable reference.

## Mode is a per-Scene authoring projection

Every Scene independently chooses one `sceneMode`:

- `decision`
- `slides`
- `quiz`
- `video`
- `image`
- `custom`

A Scenario can mix all six. Builder and Player are product surfaces, not Modes.

A Mode provides a friendly way to author and present one Scene. It does **not** create a separate document format, runtime, security tier, or behavioral node type. Every Mode projects onto the same versioned Scenario data and the same underlying Scene content, outputs, logic, and assets.

Legacy `basic` values are coerced to `decision` when loaded.

## View in the standalone Player

Use **View** to change this browser’s appearance and layout without editing the Scenario. **All slides** and **Decision scenes** show preferences for those scene types. Opening View during a decision selects Decision scenes; choosing All slides configures future slides without advancing the run. Reset an individual setting to return to its default without clearing the others.

The standalone Player opens in **Wide** by default. Choose **View > Layout > Standard** for the narrower layout. The Player remembers that choice in this browser, including after a reload. Choose **Wide** or reset Layout to return to the default.

Compatible briefing slides can adopt the app colors or use larger text. Switching between Standard and Wide changes the layout without changing the selected slide colors. A custom or externally styled slide keeps its authored presentation. The facilitated participant window, Presenter, and exported packages retain their existing display controls and policies.

## Navigating a deck in the room

In the standalone Player or Presenter, use **← / →** to move horizontally and **↑ / ↓** to follow an authored vertical stack. You don’t have to click a navigation button first. On touch, use the slide controls; vertical directions appear only for decks with stacks. The keyboard icon opens shortcut help. While help is open, arrows don’t move the deck; Escape closes help.

Scrolling inside a long slide reads more of the **same** slide. A down-chevron at its lower edge disappears when you reach the end. Moving past the last slide never chooses a scenario exit. At a decision, arrows move focus among available choices, and **Enter** activates the focused choice. Tapping a choice activates it directly. The facilitated participant follows Presenter and cannot advance the room with their own arrow keys.

## Universal facilitation authoring

Any Scene Mode may optionally carry free-form `perspectiveContext`, human `presenterNotes`, and separate
`aiGuidance`. These fields live in the universal Airy Inspector **Facilitation** lens; they are not a
seventh Mode, a role taxonomy, or a behavioral node type.

The ordinary Player does not render these fields. They remain portable and inspectable in complete
Scenario artifacts, so omission is not confidentiality. Slides `<!-- notes: ... -->` comments remain
sub-slide notes inside the deck source; whole-Scene presenter notes do not replace or migrate them.
During an explicitly facilitated run, the claimed participant window injects the recorder that persists
`scene.entered`, Decision-only `decision.shown`, and—under the Slides adapter—factual `slide.shown` H/V
positions after the participant projection commits. Ordinary Player routes remain recorder- and
Mode-sidecar-inert. The presenter receives a bounded semantic projection, not the PlayLog, runtime
values, captures, AI guidance, support documents, whole-deck source, or next-surface notes.

## Presenter reuse and Mode boundary

**Present** is a separate action from ordinary **Play** on an owned Scenario Home. It opens a persistent
presenter shell and one same-origin, same-device participant window. The participant reuses the complete
normal Player but disables local gameplay interaction; the presenter can issue confirmed base gameplay
intents and Mode-specific intents exposed by an available adapter. The participant remains the sole
runtime authority.

The presenter shell can show the latest confirmed participant surface, connection state, read-only Notes,
a **World reference** panel (support documents plus the current Scene's Perspective and facilitation
guidance), a start-paused timer, compact presentation history, and—during Slides—a complete authored
Slide grid or Slide list. It does not optimistically advance, choose arbitrary Scenes, or accept
participant input.

Default and Decision Scenes have the base presenter-control contract. Slides is the first Mode-specific
adapter: the participant host owns zero-based H/V position; Previous and Next target immediate authored
neighbors, while direct collection selection may target any valid authored H/V coordinate. Every change
confirms only after target render plus durable Mode/event settlement. Image and Video still render normally
in the locked participant Player, but exhibits, media cues, hotspots, and media commands require later
adapters.

Beyond the local participant window, the presenter can share a read-only **audience** link
(`/audience`, a trusted-group pilot). Remote viewers see only the current confirmed Slides or Decision
surface, signed and encrypted for the invite, and may look back, in memory, at views already delivered to
their device until the session ends; they cannot navigate, choose, or receive the Scenario,
notes, PlayLog, or presentation history, and they may adjust only their own display (fit, zoom, reading
text size). Protected-source Scenarios cannot be shared this way. The **Live AI facilitation** panel,
**Copy Confirmed Events**, and the audit bundle are explicit, consented copy/download paths; see
[Explicit egress paths](./presentation-event-log.md#explicit-egress-paths) and
[Audience viewing](./architecture.md#audience-viewing).

## The six Modes

### Decision

The general branching form for narrative choices and linear continuation.

- **Authoring projection:** Scene content plus the available outgoing paths.
- **Player presentation:** rendered content followed by the applicable output affordances.
- **Typical use:** decisions, branching narratives, conversations, and read-then-continue Scenes.

A Decision Scene with one ordinary output can render as a simple **Continue** action. A Scene with no outputs is terminal regardless of its visual node type or Mode.

### Slides

A Scene presented as a reveal.js slide deck.

- **Authoring projection:** one Scene source divided into slides.
- **Player presentation:** a deck the participant advances through before using any applicable outgoing path.
- **Typical use:** briefings, walkthroughs, explainers, and presentation-style content inside a larger branching Scenario.

Slides remain one Scene in the graph. Advancing within the deck is not the same as traversing to another
Scene.

Declaring `theme: briefing-v1` in the deck frontmatter selects the versioned, trusted **briefing** preset
(`src/lib/slides/briefingTheme.ts`). Authored content supplies semantics only through a fixed class
vocabulary (for example `briefing-kicker`, `briefing-lead`, `briefing-grid`, `briefing-card`,
`briefing-callout--evidence`, `briefing-timeline`); authored CSS, style attributes, and scripts are still
stripped by the sanitizer. The composition guidance in `src/lib/slides/authoringGuide.ts` targets legacy
Slides; Markdoc Slides conditionals remain unsupported.

Authored `node.data.content` is the sole Slides topology authority; conditionals, runtime values, and
section-looking payloads cannot add, remove, or retarget slides. The full rule is the
[Slides topology invariant](./data-model.md#slides-topology-invariant).

In a facilitated run, canonical order is each horizontal stack in authored order, then each stack's
vertical subslides. Presenter **Previous slide** and **Next slide** target the confirmed immediate H/V
neighbors after moving through each slide’s reveal steps; selecting any Slide grid card or Slide list row may request that authored coordinate directly.
Gameplay **Back** appears only at the first slide and remains a separate Scene-level operation. Reload
restores the exact valid position and dedupes the current `slide.shown`; Restart begins a new occurrence at
`{0,0}`.

The participant renders only the requested runtime-materialized surface in an opaque
`sandbox="allow-scripts"` iframe without `allow-same-origin`. The Presenter collection remains authored and
unresolved: at most 12 mounted scriptless thumbnails are media-free, the list uses derived titles, and
Current/Next
markers move only from participant confirmation. Resolved current/next semantic preview text and current
subslide notes remain separate from the authored collection and whole-Scene presenter notes. Slides NG converts `<v-click>text</v-click>`, `<v-clicks>` lists and element annotations such as
`<!-- element class="fragment" -->` to fragment groups. Space and Shift+Space reveal or rewind one
group; arrow keys still navigate the slide grid. Equal `data-fragment-index` values reveal together.
The counter includes the initial view. The next preview shows the next step before the next slide.
A trailing `<!-- speaker note -->` or explicit `<!-- notes: ... -->` is private to the Presenter
when broadcasting. Only visible content is included in the audience message; unsupported markup
is withheld. This does not make a shared Scenario or offline package a private notes store.
Animated transitions between steps, code-line stepping and timed media cues are not supported.

Facilitated Slides supports zero or one visible button exit. One exit appears only on the final H/V
surface; multiple visible exits or any visible non-button Output make the adapter unavailable without
changing ordinary Player behavior. Ordinary and controlled Reveal transition values use a strict
allowlist, inline-script serialization is HTML-boundary-safe, and authored/runtime section payloads cannot
add deck topology. The controlled target document uses one canonical CSP-hashed Reveal script body;
ordinary dynamically initialized full-deck documents remain fail-closed under production CSP.

### Quiz

An assessment-oriented projection over the shared choice, state, and outcome model.

- **Authoring projection:** prompt, answer options, grading intent, feedback, and related effects.
- **Player presentation:** answer selection and feedback using the same runtime and output contracts as other Scenes.
- **Typical use:** knowledge checks, scored decisions, and gated progression.

Quiz does not introduce a second scoring engine. Conditions, effects, computed values, and ranked outcome rules remain Scenario-level runtime capabilities.

### Video

An interactive-video projection with time-based regions.

- **Authoring projection:** a video source, timeline, and normalized Rectangle, Polygon, or Lasso regions that become active at configured times.
- **Player presentation:** video playback with timed clickable affordances that route through normal Scene outputs.
- **Typical use:** branching simulations, recorded demonstrations, and choose-while-watching exercises.

Video authoring exposes a stable **Browse, Rectangle, Polygon, Lasso** tool set. Point polygons and freehand lassos converge on the same canonical polygon geometry. Timing, pause/reveal/label presentation, gates, Rules/effects, Paths, and PlayLog behavior remain properties of the ordinary Output pipeline rather than a separate video action model.

### Image

A still-image projection with interactive spatial regions and no timeline.

- **Authoring projection:** one passive raster with described or decorative accessibility plus normalized Rectangle, Polygon, or Lasso regions.
- **Player presentation:** the fitted image with native hotspot buttons that activate ordinary Scene outputs.
- **Typical use:** equipment inspection, visual identification, diagrams, maps, and find-the-target exercises.

Image uses the same **Browse, Rectangle, Polygon, Lasso** geometry tools as Video. Authors can finish point polygons by first-point activation, the visible Finish action, or Enter; undo/cancel routes remain available by pointer and keyboard. Selected polygon vertices support settled pointer editing, Arrow-key nudging, and precise numeric editing. Missing media or unreadable geometry restores the original Output as an ordinary control rather than discarding behavior.

Uploaded video and image dependencies use Cynario's asset model. A remote provider URL is still an external dependency and may fail independently; required acceptance fixtures should prefer deterministic same-origin media or provide a clear fallback.

### Custom

The full-source authoring floor.

- **Authoring projection:** direct access to the Scene's markup-centric source and supported constructs.
- **Player presentation:** the normal sanitized render pipeline and standard output affordances.
- **Typical use:** content that exceeds a friendly Mode's current projection or authors who prefer source-first control.

Custom is an escape hatch without a privileged execution path. It does not allow arbitrary JavaScript, raw unsanitized HTML, or direct network/file access.

## Outputs define traversal

Behavior comes from a Scene's `outputs[]`, not from its `type` or Mode.

- An output describes an available path or affordance.
- Edges connect outputs to target Scenes.
- Conditions can determine whether an output is available.
- Effects can update runtime state when the corresponding trigger runs.
- A Scene with zero outputs is terminal.

Use `getNodeOutputs()` when reading outputs so legacy `choices[]` data follows the supported migration path.

Visual node `type` values such as `start`, `decision`, `outcome`, `info`, `node`, and `custom` are template hints. They must not be used as behavioral truth.

## Shared capabilities, not capability tiers

The following capabilities can compose with Modes rather than forming additional Modes:

- markup and styled constructs;
- bindings and conditional reads;
- declared variables, computed values, and named conditions;
- logic blocks and effects;
- ordinary buttons, inline links, image regions, and video regions;
- local uploaded assets and supported remote media references;
- scoring and ranked outcome rules;
- Scenario theme tokens and standard player affordances.

The same trust boundaries apply in every Mode: imported content is untrusted, expressions run in the allow-listed interpreter rather than `eval`, and rendered markup passes through the sanitizing sink.

## Mode and render pipeline are separate concerns

A Mode answers: **how does the author work with this Scene?**

A render pipeline answers: **how is the Scene drawn and played?**

Cynario keeps those concerns separable so new authoring projections can reuse an existing renderer and a specialized renderer can still consume the shared Scene substrate. Standard affordances, traversal, runtime state, and security boundaries should not be reimplemented independently for each Mode.

See [Architecture](./architecture.md) and [Data Model](./data-model.md) for the underlying registries and Scenario contracts.

## The editing workspace adapts to the Mode

The Scene editor arranges itself around what a Mode is actually for. This is one resolved decision, not a raw setting: the topology is a function of your layout preference, the Scene's Mode, and the viewport width.

| Context                                      | Arrangement                                                                                                                                                  |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Prose Modes — Decision, Slides, Quiz, Custom | **Preview tab** — the markup source keeps full width, and the Preview takes the rail's full height behind its own tab.                                       |
| Media Modes — **Image, Video**               | **Center stage** — the stage moves to the middle of the workspace and opens ready to author, because a fixed-aspect stage is width-starved in any side rail. |
| Tablet widths                                | The centre stage falls back to the Preview tab; a centre stage plus a rail does not fit.                                                                     |
| Narrow widths                                | One surface at a time through the Write, Preview, Inspect tabs.                                                                                              |

Choosing any other layout in Settings — **Docked 3-pane** or **Split rail** — is a deliberate override and applies to every Mode. The width fallback is an override, not a re-choice: widening the window restores your arrangement.

### Preview has three levels of detail

The Preview is also an authoring surface in Image and Video Scenes, so "show me the result" and "let me draw regions" are separate states of one stage rather than one toggle:

- **Authoring** — region overlays, vertex handles, and drawing tools; the stage is the editor.
- **Clean** — the rendered result without authoring overlays, still inside the editor.
- **Full** — the same clean result with the editor chrome out of the way. `Esc` returns to Clean.

**Test this scene** remains separate and unchanged: it launches the real Player with real play-state and PlayLog semantics. The ladder never replaces it — it shows the same preview at three levels of detail, with no second renderer involved.

## Switching Modes

Mode switching preserves the shared source and structured data whenever the target projection can represent them.

- Moving from a friendly Mode to **Custom** is the lossless escape path.
- Moving from **Custom** to a friendly Mode is offered only when the source still fits that Mode's projection.
- Unsupported constructs must not be silently discarded to make a conversion appear successful.

This preserves the core rule: friendly defaults for common work, source-level control when needed, and no lock-in to one editor form.

## Related references

- [Terminology](./terminology.md)
- [Data Model](./data-model.md)
- [Architecture](./architecture.md)
