---
title: Builder guide
description: 'How the visual builder works: Scenes, choices, and paths on a graph canvas, six Scene Modes, and how to preview a Scene.'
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
4. **Check the layout.** In Preview, use **Preview as** to see how a Scene fits a projector,
   laptop, tablet or phone. These settings only affect the preview.
5. **Play-test.** Switch to the [Player](/docs/player) and walk every branch. Try the real device
   you plan to use, especially if participants will play on phones.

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

Each Scene has one of six Modes. Five give you tools for a particular task:

- **Decision**: offer choices that lead to different Scenes.
- **Slides**: step through a briefing before asking the group to decide.
- **Quiz**: ask a question and check the answer.
- **Video**: make parts of a video clickable at specific times.
- **Image**: draw clickable areas on a still image, such as locations on a map.

The sixth Mode, **Custom**, lets you edit the Scene source directly.

Switching to Custom preserves the [Scene source](/docs/concepts/interactive-page). You can switch
back to a guided Mode only if it can represent your edits.

## Reuse

Explorer's **Library** tab says **Coming later**. The [Workspace Library design](/docs/concepts/reuse-and-library)
describes planned ways to reuse a rule across Scenes.

## Related

- [Data model](/docs/architecture/data-model): the JSON a scenario compiles to.
- [Architecture](/docs/architecture/overview): how Builder and Player sit over one scenario.
