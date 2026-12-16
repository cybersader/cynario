# Player Modes

**Public beta `0.9.0-beta.1`, reviewed 2026-12-16.** This is the technical contract for the six
Scene Modes. See [current status](./current-status.md) for validation limits and the
[public roadmap](https://cynar.io/roadmap/) for priorities.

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

Use **View** to adjust the display on this browser without editing the Scenario. For settings such
as **Text size**, the more specific choice wins: **This Scene**, then **Slide scenes** or
**Decision scenes**, then **All scenes**. Reset one setting to inherit the broader preference again.
Controls depend on the Scene on screen. Choice buttons under a slide use the Decision text size
unless overridden for that Scene.

**Wide** is the default layout. **View → Layout → Standard** narrows it. The browser remembers
this choice across reloads. Slide colors and sizing are separate from layout. **Fit all** can shrink
a dense slide or Decision to fit. Touch screens keep the slide's 16:9 shape. Builder **Preview as**
lets an author try display preferences and step through builds at different screen sizes. Those
changes stay in Preview. Presenter, its locked participant window and exported packages have separate
display policies.

## Navigating a deck in the room

In the standalone Player or Presenter, **Next**, **Space**, **→** or **↓** reveals the next build
step first. **Previous**, **Shift+Space**, **←** or **↑** hides the latest step first. At a slide
boundary, Next and Previous follow reading order. Left and right move horizontally; up and down move
within a vertical stack, or act like left and right in a single row. Moving backward into a slide
shows it fully revealed. Moving forward into one starts at its initial view.

Use the on-screen controls on touch devices. The keyboard icon opens shortcut help; Escape closes it.
Scrolling a long slide does not advance it. Moving past the last step never chooses an exit. At a
Decision, arrows focus available choices and **Enter** activates the focused choice. The facilitated
participant window follows Presenter and cannot advance the room with its own keys.

## Universal facilitation authoring

Any Scene Mode may optionally carry free-form `perspectiveContext`, human `presenterNotes`, and separate
`aiGuidance`. These fields live in the universal Airy Inspector **Facilitation** lens; they are not a
seventh Mode, a role taxonomy, or a behavioral node type.

The ordinary Player does not render these fields. They remain portable and inspectable in complete
Scenario artifacts, so omission is not confidentiality. Slides `<!-- notes: ... -->` comments remain
sub-slide notes inside the deck source; whole-Scene presenter notes do not replace or migrate them.
In a facilitated run, the claimed participant window records `scene.entered`, Decision-only
`decision.shown` and settled `slide.shown` positions, including build steps. Ordinary play does not
activate this recorder or the presentation Mode sidecar. Solo run history can record its own slide
and step times separately. The participant's confirmation message is a bounded display projection,
not a copy of the PlayLog, captures, support documents or authored deck.

## Presenter reuse and Mode boundary

**Present** is a separate action from ordinary **Play** on an owned Scenario Home. It opens a persistent
presenter shell and one same-origin, same-device participant window. The participant reuses the complete
normal Player but disables local gameplay interaction; the presenter can issue confirmed base gameplay
intents and Mode-specific intents exposed by an available adapter. The participant remains the sole
runtime authority.

The presenter shell can show the latest confirmed participant surface, connection state, read-only Notes,
a **World reference** panel (support documents plus the current Scene's Perspective and facilitation
guidance), a start-paused timer, compact presentation history and, during Slides, an authored
Slide grid or Slide list. It does not optimistically advance, choose arbitrary Scenes, or accept
participant input.

The base presenter controls issue gameplay intents such as choosing an available button. The Slides
adapter also supports stepping through a deck and selecting an authored slide. Image and Video can
render in the locked participant Player, but Presenter has no specialized controls for hotspots,
seeking or media cues.

Beyond the local participant window, Presenter can share a read-only **audience** link (`/audience`)
with a trusted group. Remote viewers receive only the current supported, confirmed Slides or Decision
view, encrypted and signed by the host. They can adjust their own display and look back in memory at
views received on that device. A late joiner gets no earlier path. Viewers cannot choose or control
the run and do not receive the Scenario, notes, PlayLog or event log. Protected-source Scenarios
cannot use this link. See [Audience viewing](./architecture.md#audience-viewing).

The **Live AI facilitation** panel is separate from audience sharing. Read **What gets shared**
before acknowledging **Prepare & copy**. The package can include inputs, variables, notes and shown
history. **Copy Confirmed Events** copies a narrower history. For report, JSON, CSV and raw evidence
disclosures, see [Explicit egress paths](./presentation-event-log.md#explicit-egress-paths).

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

#### Build steps and movement

Use `data-build` on a container to reveal children in order. Give elements the same `data-step`
number to reveal them together. A supported `data-motion` preset can animate a reveal; rewinding or
using reduced motion shows the settled state. Supported `<v-click>`, `<v-clicks>` and fragment
annotations also form groups. The counter includes the initial view. See
[Build steps and motion](https://cynar.io/docs/slides-for-ai/#build-steps-and-motion) for examples.
These controls do not execute arbitrary slide scripts or timed media commands.

Reading order follows each horizontal stack and its vertical subslides. In a facilitated run the
participant owns the zero-based horizontal/vertical position and optional positive `step`. Previous
and Next traverse steps and then neighboring slides. A **Slide grid** card or **Slide list** row can
request an authored coordinate directly. The participant renders just the requested target in an
opaque `sandbox="allow-scripts"` iframe. The position is confirmed only after rendering and saving
Mode state and the `slide.shown` event. Reload restores a valid position without duplicating the
event. Restart begins a new occurrence at the first slide's initial view.

#### What Presenter shows

The collection uses authored titles and at most 12 mounted scriptless, media-free thumbnails. Its
Current/Next markers follow participant confirmation. The resolved Next preview shows the next build
step before the next slide. Current subslide notes are separate from whole-Scene presenter notes.
Audience sharing omits notes and future steps; unsupported markup is withheld. A shared Scenario or
offline package can still contain authored notes.

Gameplay **Back** is a separate Scene-level operation available only at the first slide's initial
view when the route permits it. The final step of the last slide can have zero, one or multiple
visible button exits. Each button keeps its own enabled state. Choosing an enabled button takes its
Path in both windows. Any visible non-button Output makes the facilitated Slides adapter unavailable;
it does not change ordinary Player behavior.

Ordinary and controlled Reveal transitions use a strict allowlist. Script data is serialized safely
across the HTML boundary. The controlled target uses the CSP-hashed Reveal script; authored or
runtime sections cannot add slides or grant scripts permission to run.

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
