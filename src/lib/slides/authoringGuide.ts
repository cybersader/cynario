import { BUILD_GUIDANCE, BUILD_EXAMPLE, SVG_BUILD_EXAMPLE } from './marks';
import { BRIEFING_SYNTHETIC_SURFACES } from './briefingDemo';

/** Optional text guidance, not a schema, renderer extension or engine migration. */
export const SLIDES_DESIGN_GUIDANCE = `SLIDES COMPOSITION GUIDANCE

Preserve the Scenario's existing markup engine, Scene IDs, outputs, edges, bindings and authored horizontal/vertical topology unless the requested edit explicitly changes them. Do not switch engines for appearance. This recipe targets legacy Slides. The trusted preset CSS is not engine-gated, but these examples do not establish equivalent authoring behavior for Markdoc or remark. Preserve those declarations and their syntax; do not translate them implicitly. Markdoc Slides conditionals are unsupported.

For a legacy Slides Scene, start content with unquoted frontmatter:
---
theme: briefing-v1
---

After frontmatter, --- on its own line starts a horizontal stack; -- on its own line adds a vertical surface. Surround separators with blank lines and keep them outside conditionals, HTML blocks and code examples. Never let runtime substitutions add or remove surfaces. Preserve existing coordinates and Scene exits. Put short facilitator prompts in a separate <!-- notes: ... --> comment, not in learner-facing prose. Use <v-click>text</v-click> for a reveal, or wrap a Markdown list in <v-clicks> with a blank line on each side of the list. Space advances a reveal before moving to the next slide. Notes are not a secret-storage boundary.

${BUILD_GUIDANCE} HTML example: ${BUILD_EXAMPLE}

SVG example: draw one route segment per click.
${SVG_BUILD_EXAMPLE}

Separate a complete SVG and its HTML caption with a blank line.

Write ordinary Markdown between blocks. Inside a raw HTML block use full HTML, including <h2>, <p> and <strong>, not Markdown syntax. Do not author <section> wrappers. Inline SVG supports static shapes, paths, text and gradients with local references only. Style tags, style attributes, scripts, handlers and form controls are stripped. No diagram renderer, arbitrary CSS, binary image or invented base64 is required. Images are optional: Slides image references are not discovered by native asset bundling, and image round-trip or packaged playback must not be promised without separate proof.

SUPPORTED COMPOSABLE VOCABULARY
- briefing-kicker on p: a short context label. briefing-lead on p: one introductory sentence.
- briefing-scene on div: open time/place scene setting with a larger heading, not a card.
- briefing-grid on div: two columns, one on narrow screens. Plain children work; briefing-card on a child div remains available for an occasional bounded comparison, not every slide.
- briefing-facts on dl: alternating dt label and dd value pairs. Labels and values stack in readable order on narrow screens.
- briefing-callout on aside: supporting statement with a visible strong label. Add briefing-callout--evidence for evidence or briefing-callout--risk for genuine risk/uncertainty, never an ordinary relationship. Always write the meaning in text.
- briefing-timeline on ol: li entries with a strong time/event label and a p observation. Separate observations from interpretation. For short timestamps, add briefing-timeline--compact to place each time beside its observation on wide surfaces; narrow screens restore time-then-observation order in one column, without reducing body text.
- briefing-caption on p: short source or context text. For diagrams, explicitly state every relationship that position would otherwise imply.
- briefing-relationship on div: one source / relationship / target row. Use briefing-entity divs for source and target, each with an h3 and optional p. Between them place a briefing-link p containing the real relationship text, including entity names when needed. Example: <div class="briefing-relationship"><div class="briefing-entity"><h3>Practice directory</h3></div><p class="briefing-link">The practice directory authenticates access to the workshop portal.</p><div class="briefing-entity"><h3>Workshop portal</h3></div></div>. Source, label and target stack in that order on narrow screens.
- briefing-flow on div: a compact hub map with exactly three child groups, briefing-flow-inputs, briefing-flow-hub, briefing-flow-outputs, in that document order. Put entity divs and short link p labels within groups. Desktop shows inputs / hub / outputs; narrow screens stack those groups in the same order. Add a briefing-caption after the map spelling out the actual relationships. Use this for a real shared hub instead of repeating it across many relationship rows. It is not an arbitrary graph renderer: do not invent edges, collapse distinct routes or imply every input reaches every output when canon does not say so.
- briefing-accent--blue, briefing-accent--violet or briefing-accent--amber on a containing div: restrained alternate accents; default is teal. They affect headings' context labels, highlights, diagram connectors, timelines and neutral/evidence callouts through trusted styling, not every block's background. Use one coherent accent per composition and vary it when the content grouping warrants it. These colors do not mean compromise, safety, permission or authority. Risk callouts keep their explicit warning treatment.
- Native mark highlights a short important phrase. An optional Unicode symbol may sit in <span aria-hidden="true">...</span> beside a complete visible text label. Icons, connector lines and color never replace entity names, relationship labels or facts. No icon library is needed.

WRITING AND READING
Choose the composition from the information, not from a fixed template. Open with an actual time, place and current activity taken from canon when available. Do not invent missing scenario facts; flag missing context outside the proposed learner prose. Prefer concrete observations, named responsibilities and specific consequences over slogans. Do not repeat the same heading/lead/two-card/caution pattern or append an unsupported caution to every surface. No em dashes. Keep sentences natural and direct, with concise separate notes. Aim for about 60 to 90 words per surface, usually fewer for scene setting or diagrams. This is not a fit guarantee. Runtime text stays readable, columns stack and long content scrolls with a More below cue. Check narrow screens, text enlargement and the last block by scrolling; do not shrink text or hide overflow to make it fit. Preview inspection zoom is separate from runtime sizing.

FOUR SYNTHETIC EXAMPLES
These invented workshop facts demonstrate composition only. Do not import them into the Scenario's canon. Each block is a separate surface, not a mandatory four-slide sequence. Use the existing deck topology when editing.

${BRIEFING_SYNTHETIC_SURFACES.map((surface, index) => `Example ${index + 1}\n\`\`\`html\n${surface}\n\`\`\``).join('\n\n')}
`;
