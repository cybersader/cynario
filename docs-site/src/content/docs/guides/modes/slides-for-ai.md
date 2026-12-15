---
title: Slide rules for AI agents
description: Rules and small examples to hand an AI agent before it writes or edits Cynario slides, so slides follow the viewer's colors, fit one screen, and reveal step by step.
sidebar:
  label: Slide rules for AI agents
  order: 6
---

Give this page to any AI agent that writes or edits slides for you. Paste it into the chat with
**Copy page** at the top, or share the link. Each section is a short list of rules followed by a
small example. Everything here also applies when you write slides by hand.

The examples use made-up content. Replace it with your own.

## Slide fit

Each slide should fit on one 16:9 screen without scrolling. A slide that fits one screen looks right
at every slide size.

- One main idea per slide: a title, then either one diagram or a short list, not both at full size.
- Keep diagrams compact with a wide `viewBox`, for example `0 0 960 400`, rather than a tall one.
- Move long explanations out of the slide: into presenter notes, a later build step, or the next
  slide.
- Use at most one diagram or image per slide.
- Do not set fixed pixel widths or heights on containers, images or SVG. Let SVG scale from its
  `viewBox`, with no `width` or `height` in px on the `<svg>` element itself (shapes inside the
  `viewBox` keep theirs), and give images no fixed width or height.
- Do not set fixed heights or min-heights. Use relative sizes only through the briefing theme
  classes.
- Text sizes come from the theme and the viewer's Text size. Never set a font size on a slide.
- Write presenter notes as a comment on the slide, `<!-- notes: Ask who owns the badge system. -->`,
  or as an `<aside class="notes">` block. The Presenter shows notes separately; learners do not
  see them.
- When editing an existing Scenario, split or trim any slide that needs scrolling, keep its content
  and order, remove fixed pixel sizes found on slides, and list the slides you changed in the change
  summary or your reply.

Viewers pick a size under **View > All slides > Slide size**:

- **Keep shape** keeps a 16:9 frame.
- **Fill page** uses the page width and more of a tall window.
- **Fit all** shrinks a dense slide until all of it fits on screen.

Fit all is a safety net for viewers, not a reason to write long slides. A slide that only fits after
shrinking is hard to read from the back of a room.

One idea per slide, with the detail in a note:

```md
## Badge events reach the door log

- Reader sends each tap
- Door log stores it for 90 days

<!-- notes: If asked, the retention period comes from the site policy. -->
```

## Build steps and motion

A build step reveals part of a slide on each click. Store the finished diagram or list once and mark
what appears when.

- Put `data-build` on a container to reveal one direct child per click. On a table it reveals body
  rows one at a time.
- Close every list item with `</li>`.
- To make elements appear together, give them the same `data-step` number. Use whole numbers from 1
  to 99. Equal numbers appear together; gaps do not add clicks.
- For motion, set `data-build` to one effect: `fade`, `rise`, `draw`, `pop`, `pulse`, `slide-left`,
  `slide-right`, or `highlight`. Leave the value empty for an instant reveal.
- Use `draw` for SVG strokes.
- Override the effect on one element with `data-motion`, using the same effect names.
- Set `data-pace` to `fast`, `normal`, or `slow` on the group or on one element.
- In an SVG, group each label with its shapes in one `g`. Keep the diagram title and any gradient
  definitions outside the groups that appear.
- Back and reduced motion show the completed step without animation.

A list that reveals one item per click:

```html
<ul data-build>
  <li>Survey the site</li>
  <li>Choose a route</li>
</ul>
```

A route that draws one segment per click:

```html
<svg viewBox="0 0 180 60" role="img" aria-label="Survey route">
  <g data-build="draw" data-pace="slow">
    <g>
      <path d="M4 28h70" stroke="currentColor" />
      <text x="4" y="20" fill="currentColor">Depot</text>
    </g>
    <g>
      <path d="M74 28h80" stroke="currentColor" />
      <text x="85" y="52" fill="currentColor">Summit</text>
    </g>
  </g>
</svg>
```

## Slide colors

Layout matters more than color. Get fit and structure right first, then use color intentionally.

- A few meaningful colors are fine: one accent, plus status colors for risk or success. Pick ones that
  read on both light and dark backgrounds.
- Viewers can switch **View** to **Use app colors** (light, dark, or high contrast). Slide text follows
  that on its own. Inline SVG drawn in `currentColor` follows it too, which is a good default for
  neutral lines, outlines and labels.
- Avoid painting a full background behind a slide unless the design needs it, and keep enough
  contrast for any text placed on a colored shape.
- When editing an existing Scenario, keep colors that carry meaning. Only change colors that are
  unreadable or clash with the viewer's light or dark choice.

## What the slide sanitizer keeps

Cynario cleans slide content before it shows it. The full list is in
[What slides accept](../slides/#what-slides-accept). The rules that most often trip up an agent:

- No `style` attributes and no `<style>` blocks. Use SVG presentation attributes such as `fill` and
  `stroke` instead.
- No scripts, event handlers, form controls, or remote media that loads on its own.
- In SVG: no `foreignObject`, images, animation elements, filters, or `use` clones. Gradient
  references must point to a gradient in the same SVG.
- Paste a complete `svg` block with a `viewBox`, outside code fences, with the opening tag on one
  line.
- Keep `---` and `--` separator lines out of code and HTML, because the deck splits slides on them
  before it reads anything else.

## Returning changes to Cynario

When the agent edits an existing Scenario, it returns change files. See
[AI Context Pack](../../ai-context-pack/) for the full workflow.

- Any file name works. If a change file came back with another extension, select it as it is.
- **Paste changes** accepts one JSON change object. For several, paste each in its own JSON code
  fence.
- Cynario checks the whole batch on your device and shows a preview before anything is saved.
