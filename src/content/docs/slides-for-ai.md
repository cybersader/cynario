---
title: Slide rules for AI agents
description: Rules and small examples to hand an AI agent before it writes or edits Cynario slides, so slides follow the viewer's colors, fit one screen, and reveal step by step.
group: Guides
order: 2.6
navLabel: Slide rules for AI agents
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
- Do not set fixed pixel padding, margins or gaps on slide elements. Spacing comes from the briefing
  classes and the theme, which use em units, so it scales with Text size and Fit all.
- Text sizes come from the theme and the viewer's Text size. Never set a font size on a slide.
- Write presenter notes as a comment on the slide, `<!-- notes: Ask who owns the badge system. -->`,
  or as an `<aside class="notes">` block. The Presenter shows notes separately; learners do not
  see them.
- When editing an existing Scenario, split or trim any slide that needs scrolling, keep its content
  and order, remove fixed pixel sizes, padding, margins and gaps found on slides, and list the slides
  you changed in the change summary or your reply.

Viewers pick a size under **View > Slide scenes > Slide size**:

- **Keep shape** keeps a 16:9 frame.
- **Fill page** uses the page width and more of a tall window.
- **Fit all** shrinks a dense slide until all of it fits on screen.

**View > Slide scenes > Text size** makes the text larger on every slide, including slides with
diagrams or briefing styling. Diagrams and images keep their size; with Fit all, larger text can
make the slide shrink more.

Fit all is a safety net for viewers, not a reason to write long slides. A slide that only fits after
shrinking is hard to read from the back of a room.

### Fit all size hints

Fit all shrinks the largest picture first, then scales the whole slide. Steer what it shrinks with
`data-fit` on one element:

- `data-fit="keep"` keeps the element at full size. The text around it scales instead. Use it for a
  logo, a header, or the key diagram the room must read.
- `data-fit="first"` shrinks the element before anything else. Use it for decorative or secondary
  art.
- Only `keep` and `first` are valid. Any other value is dropped.
- Use `keep` on one or two elements at most. If kept content alone fills the screen, the slide
  scrolls rather than shrinking it.
- Keep shape and Fill page ignore the hint.

```html
<svg data-fit="keep" viewBox="0 0 960 400" role="img" aria-label="Network map">
  <rect x="40" y="40" width="880" height="320" fill="none" stroke="currentColor" />
</svg>
<svg data-fit="first" viewBox="0 0 960 120" role="img" aria-label="Decorative wave">
  <path d="M0 60q240-60 480 0t480 0" fill="none" stroke="currentColor" />
</svg>
```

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
- Keep the slide's layout the same on every step. Later steps reveal content in places already
  reserved for it (a list item, a table row, a part of the diagram), instead of adding new rows or
  blocks that push other content down.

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

Next or Space reveals a step. Previous or Shift+Space hides it again. These controls also work with
reduced motion.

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

## What slides accept

Cynario cleans slide content before it shows it. This is the full list of what survives.

- **Markdown:** headings, lists, tables, links, and code. Use `---` on its own line for a new
  horizontal slide and `--` for a vertical subslide. An initial `---` pair can enclose `theme` and
  `transition`; supported transitions are `none`, `fade`, `slide`, `convex`, `concave`, and `zoom`.
- **HTML:** structural tags such as `div`, `p`, `span`, `figure`, and `table`. Authored `section`
  wrappers are removed because the deck owns slide boundaries. Put presenter notes in
  `<!-- notes: ... -->`; the Presenter shows them separately.
- **Inline SVG:** paste a complete `svg` block with a `viewBox`, outside code fences. Keep the
  opening tag on one line and put blank lines around the block, not inside it. Use static shapes,
  paths, text, groups, transforms, gradients, and presentation attributes such as `fill` and
  `stroke`. Paint and gradient references must point to a gradient in the same SVG. Give gradient
  IDs distinct names. Keep the graphic small and shallow; overly large, deep, or crowded graphics
  are left out.
- **Removed for safety:** scripts, event handlers, `style` attributes and `<style>` blocks, form
  controls, and remote media that loads on its own. SVG also loses embedded HTML
  (`foreignObject`), images, animation elements, filters, and `use` clones. External SVG links and
  paint URLs are removed. Regular HTTPS links in slide text can still be clicked.

The rules that most often trip up an agent:

- No `style` attributes and no `<style>` blocks. Use SVG presentation attributes such as `fill` and
  `stroke` instead.
- Keep `---` and `--` separator lines out of code and HTML, because the deck splits slides on them
  before it reads anything else.
- Styling, layout and motion only render in a Scene set to Slides mode. A Decision Scene shows plain
  text and its choice buttons. When a decision needs visuals, make it a Slides Scene and keep its
  choices: they appear as buttons after the last slide, each still connected to its own Path.

## Returning changes to Cynario

When the agent edits an existing Scenario, it returns change files. See
[Create with AI](/docs/create-with-ai) for how instructions go out and results come back.

- Any file name works. If a change file came back with another extension, select it as it is.
- **Paste changes** accepts one JSON change object. For several, paste each in its own JSON code
  fence.
- Cynario checks the whole batch on your device and shows a preview before anything is saved.
