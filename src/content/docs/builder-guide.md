---
title: Builder guide
description: 'How the visual builder works: Scenes, choices, and paths on a graph canvas, the five Scene Modes, and the Custom escape hatch.'
group: Guides
order: 2
navLabel: Builder guide
---

The **[Builder](/builder)** is a visual graph editor. You build a scenario by laying out **Scenes**
(nodes) on a canvas and connecting them with **paths**. The shape of the graph _is_ the branching
story.

## The pieces

| Piece            | What it is                                                                 |
| ---------------- | -------------------------------------------------------------------------- |
| **Scene**        | A node: one screen a player sees. The unit you build.                      |
| **Path**         | A connection from one Scene to another: usually a choice the player makes. |
| **Choice**       | The label on a path: the button or link a player clicks.                   |
| **Start Scene**  | The entry point. Exactly one per scenario.                                 |
| **Ending Scene** | A terminal Scene, where a branch finishes (success / failure / neutral).   |

## A typical flow

1. **Lay out Scenes.** Add nodes and give each a title and body.
2. **Connect them.** Drag from one Scene to another to create a path; label it with the choice.
3. **Add logic where you need it.** Rules decide what's remembered, what's shown, and where a player
   goes. See [Logic, when, if, do](/docs/concepts/logic).
4. **Play-test.** Switch to the [Player](/docs/player) and walk every branch.

## Add an inline SVG graphic

Paste the complete `<svg>` block into the Scene or slide source, outside a code fence. Include a
`viewBox`, keep the opening tag on one line, and leave a blank line before and after the graphic.
For example:

```html
<svg viewBox="0 0 48 48" width="48" height="48" role="img" aria-label="Blue circle">
  <circle cx="24" cy="24" r="20" fill="#2563eb" />
</svg>
```

Use static shapes, paths, text, and gradients defined inside the same graphic. Scripts, inline CSS,
animations, and externally loaded images are removed.

## Default modes vs. the Custom escape hatch

You usually author through one of five friendly **Modes**: **Decision, Slides, Quiz, Video, or
Custom**. Decision, Slides, Quiz, and Video are curated projections for common authoring jobs; Custom
is the full-source escape hatch.

Under every Mode is the same **Scene source**: Markup, Bindings, and Logic Blocks. The **Custom**
surface (the "Edit as code" Source view) exposes that Scene source directly. Because a Mode is only a
projection of the Scene source, switching a Scene to Custom is **lossless**. It's the same Scene, viewed
closer to the floor.

That's the "defaults plus escape hatch" promise: ship friendly out of the box, never lock you out of
the raw surface. The full model is in
[The Scene (the Scene source)](/docs/concepts/interactive-page).

## Reuse

When you build the same rule or component more than once, **Make** it into a reusable definition in
the **Workspace Library** and place linked instances: edit the definition once, every instance
updates. See [Reuse: Logic Blocks & the Library](/docs/concepts/reuse-and-library).

## Related

- [Data model](/docs/architecture/data-model): the JSON a scenario compiles to.
- [Architecture](/docs/architecture/overview): how Builder and Player sit over one scenario.

> Short and practical for now: this guide will deepen as the builder UI settles.
