/** Versioned, trusted presentation styling. Authored content supplies semantics, never CSS. */
export const BRIEFING_THEME = 'briefing-v1';

export const BRIEFING_THEME_CSS = `
:root {
  --r-background-color: #f6f4ee;
  --r-main-color: #233239;
  --r-main-font: system-ui, sans-serif;
  --r-heading-font: system-ui, sans-serif;
  --r-code-font: ui-monospace, monospace;
  --r-main-font-size: 20px;
  --r-heading-color: #172a30;
  --r-heading-text-transform: none;
  --r-heading-font-weight: 650;
  --r-link-color: #17636b;
  --r-selection-background-color: #c6dedb;
  --briefing-accent: #17636b;
  --briefing-context: #33666a;
  --briefing-accent-soft: #e4eeeb;
  --briefing-accent-line: #b6cbc6;
  --briefing-accent-ink: #254d48;
  --briefing-callout-line: #647c7a;
  --briefing-callout-surface: #e9eeeb;
}
.reveal { background: #f6f4ee; color: #233239; font-family: system-ui, sans-serif; }
.reveal .slides { text-align: left; }
.reveal .slides section { font-size: clamp(1.125rem, 2.45vw, 1.375rem); line-height: 1.48; }
.reveal h1, .reveal h2, .reveal h3, .reveal h4 {
  color: #172a30; font-family: system-ui, sans-serif; font-weight: 650;
  line-height: 1.16; text-transform: none; letter-spacing: -.025em;
  margin: 0 0 .45em; overflow-wrap: anywhere; text-shadow: none;
}
.reveal h1 { font-size: clamp(28px, 4.6vw, 42px); }
.reveal h2 { font-size: clamp(26px, 4vw, 36px); }
.reveal h3 { font-size: 1.12em; letter-spacing: -.012em; }
.reveal h4 { font-size: 1em; }
.reveal p { margin: 0 0 .85em; }
.reveal p:last-child { margin-bottom: 0; }
.reveal ul, .reveal ol { display: block; margin: .4em 0 1em; padding-left: 1.3em; }
.reveal li + li { margin-top: .45em; }
.reveal a { color: var(--briefing-accent); text-decoration: underline; text-underline-offset: .16em; }
.reveal a:focus-visible, .reveal summary:focus-visible { outline: 3px solid var(--briefing-accent); outline-offset: 3px; }
.reveal strong { font-weight: 700; }
.reveal blockquote { width: auto; margin: .9em 0; padding: .7em 1em; background: #e8eeeb; border-left: 4px solid #17636b; box-shadow: none; font-style: normal; }
.reveal pre { width: 100%; margin: .8em 0; font-size: .85em; box-shadow: none; }
.reveal pre code { max-height: none; padding: 1em; background: #e9e8e2; white-space: pre-wrap; }
.reveal table { width: 100%; font-size: .95em; border-collapse: collapse; margin: 1em 0; }
.reveal th, .reveal td { padding: .55em .7em; border-bottom: 1px solid #cad3cf; text-align: left; }
.reveal th { color: #172a30; background: #e8eeeb; }
.reveal .briefing-kicker { color: var(--briefing-context); font-size: .72em; font-weight: 700; letter-spacing: .065em; margin-bottom: .5em; }
.reveal .briefing-time { display: inline-block; box-sizing: border-box; max-width: 100%; padding: .12em .45em; border: 1px solid var(--briefing-accent-line); border-radius: .25em; color: #172a30; background: var(--briefing-accent-soft); font-size: max(1rem, 1.2em); font-weight: 700; font-variant-numeric: tabular-nums; letter-spacing: normal; line-height: 1.35; vertical-align: baseline; }
.reveal .briefing-lead { font-size: 1.08em; color: #4b5e62; line-height: 1.42; margin-bottom: .6em; max-width: 58ch; }
.reveal .briefing-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .85em; margin: .7em 0; }
.reveal .briefing-card { min-width: 0; background: #fffefa; border: 1px solid #d3d9d3; border-radius: 10px; padding: .75em; }
.reveal .briefing-card h3 { margin-bottom: .5em; }
.reveal .briefing-callout { display: block; margin: .7em 0 0; padding: .65em 1em; border-left: 4px solid var(--briefing-callout-line); border-radius: 0 8px 8px 0; background: var(--briefing-callout-surface); }
.reveal .briefing-callout > strong { display: block; font-size: .82em; margin-bottom: .3em; }
.reveal .briefing-callout--evidence { border-color: var(--briefing-accent); background: var(--briefing-accent-soft); }
.reveal .briefing-callout--risk { border-color: #986016; background: #f1e8d8; color: #593e19; }
.reveal .briefing-timeline { list-style: none; padding: 0; margin: 1em 0; }
.reveal .briefing-timeline > li { position: relative; margin: 0; padding: 0 0 1em 1.25em; border-left: 2px solid var(--briefing-accent-line); }
.reveal .briefing-timeline > li::before { content: ''; position: absolute; left: -.3em; top: .45em; width: .5em; height: .5em; border-radius: 50%; background: var(--briefing-accent); }
.reveal .briefing-timeline > li:last-child { padding-bottom: 0; }
.reveal .briefing-timeline p { margin-top: .25em; }
.reveal .briefing-timeline--compact > li { display: grid; grid-template-columns: 5ch minmax(0, 1fr); column-gap: .8em; align-items: start; padding-bottom: .65em; }
.reveal .briefing-timeline--compact p { margin: 0; }
.reveal .briefing-accent--blue {
  --briefing-accent: #245a88; --briefing-context: #245a88;
  --briefing-accent-soft: #e5edf4; --briefing-accent-line: #a5bdd0;
  --briefing-accent-ink: #244968;
  --briefing-callout-line: #245a88; --briefing-callout-surface: #e5edf4;
}
.reveal .briefing-accent--violet {
  --briefing-accent: #65508a; --briefing-context: #65508a;
  --briefing-accent-soft: #eee9f4; --briefing-accent-line: #beb0d0;
  --briefing-accent-ink: #514069;
  --briefing-callout-line: #65508a; --briefing-callout-surface: #eee9f4;
}
.reveal .briefing-accent--amber {
  --briefing-accent: #80551e; --briefing-context: #80551e;
  --briefing-accent-soft: #f2eadc; --briefing-accent-line: #c9b594;
  --briefing-accent-ink: #64441d;
  --briefing-callout-line: #80551e; --briefing-callout-surface: #f2eadc;
}
.reveal mark { color: var(--briefing-accent-ink); background: var(--briefing-accent-soft); padding: .04em .16em; border-radius: .12em; box-decoration-break: clone; -webkit-box-decoration-break: clone; }
.reveal .briefing-scene { padding: 0; max-width: 58ch; }
.reveal .briefing-scene h1 { font-size: clamp(30px, 5vw, 48px); max-width: 22ch; margin-bottom: .6em; }
.reveal .briefing-scene .briefing-lead { max-width: 46ch; }
.reveal .briefing-facts { display: grid; grid-template-columns: minmax(7em, .7fr) minmax(0, 2fr); gap: .75em 1.4em; margin: 1em 0; }
.reveal .briefing-facts > dt { margin: 0; color: #4b5e62; font-weight: 650; }
.reveal .briefing-facts > dd { margin: 0; min-width: 0; }
.reveal .briefing-caption { font-size: max(1rem, .85em); line-height: 1.5; color: #4b5e62; margin-top: 1em; max-width: 72ch; }
.reveal .briefing-relationship { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr) minmax(0, 1fr); gap: 1em; align-items: center; margin: 1.1em 0; }
.reveal .briefing-entity { min-width: 0; padding: .35em 0; }
.reveal .briefing-entity h3 { margin: 0 0 .3em; }
.reveal .briefing-entity p { margin: 0; }
.reveal .briefing-link { color: #4b5e62; margin: 0; padding: .45em 0; border-bottom: 2px solid var(--briefing-accent-line); line-height: 1.4; }
.reveal .briefing-relationship > .briefing-link { text-align: center; }
.reveal .briefing-flow { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr) minmax(0, 1fr); align-items: center; gap: 1.2em; margin: 1.1em 0; }
.reveal .briefing-flow-inputs, .reveal .briefing-flow-hub, .reveal .briefing-flow-outputs { min-width: 0; }
.reveal .briefing-flow-inputs > .briefing-entity + .briefing-entity,
.reveal .briefing-flow-outputs > .briefing-entity + .briefing-entity { margin-top: .55em; }
.reveal .briefing-flow-hub { padding: .7em .85em; background: var(--briefing-accent-soft); border-radius: 6px; }
.reveal .briefing-flow .briefing-link { margin-bottom: .5em; }
/* One incoming gap owns each prose boundary; container padding stays independent. */
.reveal :is([data-slide-content], .briefing-scene, .briefing-callout) > :not(.notes) { margin-top: 0; margin-bottom: 0; }
.reveal :is([data-slide-content], .briefing-scene, .briefing-callout) > :where(:not(.notes)) ~ :not(.notes) { margin-top: .85em; }
.reveal [data-slide-content] > .briefing-kicker + :is(h1, h2, h3, h4) { margin-top: .2em; }
.reveal .briefing-callout > strong + :not(.notes) { margin-top: .35em; }
/* Fixed, viewer-only sizes for briefing surfaces. Authored pages keep their
   original styles when the preference is reset. */
:root[data-view-text="large"] { --viewer-type-scale: 1.3; }
:root[data-view-text="extra-large"] { --viewer-type-scale: 1.6; }
:root[data-view-text] .reveal .slides section { font-size: calc(clamp(1.125rem, 2.45vw, 1.375rem) * var(--viewer-type-scale)); }
:root[data-view-text] .reveal h1 { font-size: calc(clamp(28px, 4.6vw, 42px) * var(--viewer-type-scale)); }
:root[data-view-text] .reveal h2 { font-size: calc(clamp(26px, 4vw, 36px) * var(--viewer-type-scale)); }
@media (max-width: 580px) {
  .reveal .briefing-grid, .reveal .briefing-facts, .reveal .briefing-relationship, .reveal .briefing-flow { grid-template-columns: minmax(0, 1fr); }
  .reveal .briefing-facts { gap: .15em; }
  .reveal .briefing-facts > dt:not(:first-child) { margin-top: .65em; }
  .reveal .briefing-relationship, .reveal .briefing-flow { gap: .65em; }
  .reveal .briefing-relationship > .briefing-link { text-align: left; border-bottom: 0; border-left: 2px solid var(--briefing-accent-line); padding: .25em .75em; }
  .reveal .briefing-flow .briefing-link { margin-bottom: .25em; }
  .reveal .briefing-timeline--compact > li { grid-template-columns: minmax(0, 1fr); row-gap: .15em; }
}
`;

/** Geometry is scoped to the host-selected surface, not legacy full-deck Reveal callers. */
export const SLIDE_SURFACE_CSS = `
@media (prefers-reduced-motion: no-preference) {
  [data-cynario-enter] { animation-duration: 480ms; animation-timing-function: ease-out; animation-fill-mode: backwards; }
  [data-cynario-pace="fast"] { animation-duration: 240ms; }
  [data-cynario-pace="slow"] { animation-duration: 900ms; }
  [data-cynario-enter="fade"] { animation-name: cy-fade; }
  [data-cynario-enter="rise"] { animation-name: cy-rise; }
  [data-cynario-enter="pop"] { animation-name: cy-pop; }
  [data-cynario-enter="pulse"] { animation-name: cy-pulse; }
  [data-cynario-enter="draw"] { animation-name: cy-draw; animation-timing-function: linear; }
  [data-cynario-enter="slide-left"] { animation-name: cy-left; }
  [data-cynario-enter="slide-right"] { animation-name: cy-right; }
  [data-cynario-enter="highlight"] { animation-name: cy-highlight; }
}
@keyframes cy-fade { from { opacity: 0; } }
@keyframes cy-rise { from { opacity: 0; translate: 0 .55em; } }
@keyframes cy-pop { from { opacity: 0; scale: .85; } from, to { transform-box: fill-box; transform-origin: center; } }
@keyframes cy-pulse { 50% { scale: 1.08; } from, to { transform-box: fill-box; transform-origin: center; } }
@keyframes cy-draw { from { stroke-dasharray: 1 1; stroke-dashoffset: 1; } to { stroke-dasharray: 1 1; stroke-dashoffset: 0; } }
@keyframes cy-left { from { opacity: 0; translate: 1em 0; } }
@keyframes cy-right { from { opacity: 0; translate: -1em 0; } }
@keyframes cy-highlight { 50% { filter: drop-shadow(0 0 .18em currentColor); } }

html, body { margin: 0; height: 100%; overflow: hidden; background: transparent; }
.reveal { height: 100%; }
[data-slide-scroll] { box-sizing: border-box; overflow-wrap: anywhere; overscroll-behavior: contain; }
[data-slide-scroll] img, [data-slide-scroll] video, [data-slide-scroll] audio, [data-slide-scroll] svg { max-width: 100%; }
[data-slide-scroll][data-measure-svg] svg[width][height] { max-width: none; }
[data-slide-scroll] [data-slide-width-capped] { height: var(--slide-capped-height); }
[data-slide-scroll] [data-slide-fit-media] { width: var(--slide-fit-width); height: var(--slide-fit-height); margin-inline: var(--slide-fit-margin); }
[data-slide-scroll] pre, [data-slide-scroll] table { max-width: 100%; overflow-x: auto; }
[data-slide-scroll] table { display: block; }
[data-slide-scroll]:focus-visible { outline: 3px solid #609aab; outline-offset: -3px; }
[data-slide-overflow-cue] { display:none; position:absolute; inset:auto 0 0; height:16px; z-index:5; pointer-events:none; font-size:0; color:var(--r-main-color, CanvasText); }
html[data-slide-overflow] [data-slide-overflow-cue] { display:grid; place-items:center; }
html[data-slide-scroll-end] [data-slide-overflow-cue]::after { visibility:hidden; }
[data-slide-overflow-cue]::after { content:''; width:7px; height:7px; border:solid currentColor; border-width:0 1.5px 1.5px 0; transform:translateY(-2px) rotate(45deg); }
html[data-slide-overflow] [data-slide-scroll] { overflow-y:auto; scrollbar-gutter:stable; scrollbar-width:thin; scrollbar-color:color-mix(in srgb, currentColor 48%, transparent) transparent; }
@media(forced-colors:active) { html[data-slide-overflow] [data-slide-scroll] {scrollbar-color:auto;} }
/* Viewer Text size on every slide: scale the content's root font size, so text
   sized in em or percent, or inherited, grows. Briefing slides
   scale their section instead (theme CSS). Outer SVG resets the scale, so
   diagram labels keep their size inside the viewBox; media keep their geometry.
   Only matches when the viewer picked a size, so the default is untouched. */
:root[data-view-text="large"] { --viewer-type-scale: 1.3; }
:root[data-view-text="extra-large"] { --viewer-type-scale: 1.6; }
:root[data-view-text]:not([data-cynario-theme="briefing-v1"]) [data-slide-content] { font-size: calc(1em * var(--viewer-type-scale)); }
:root[data-view-text] [data-slide-content] :not(svg) > svg { font-size: calc(1em / var(--viewer-type-scale)); }
html[data-cynario-theme="briefing-v1"] .reveal .slides {
  width: 100% !important; height: 100% !important; position: absolute; inset: 0 !important;
  margin: 0; transform: none !important; perspective: none;
}
html[data-cynario-theme="briefing-v1"] .reveal .slides > section {
  box-sizing: border-box; width: 100%; height: 100%; top: 0 !important; padding: 0;
  transform: none !important;
}
html[data-cynario-theme="briefing-v1"] [data-slide-scroll] { height: 100%; padding: clamp(20px, 3.5vw, 34px); overflow-y: auto; }
html[data-cynario-theme="briefing-v1"][data-slide-overflow] [data-slide-scroll] { height: calc(100% - 16px); }
/* A constant content width prevents a wrap/unwrap cycle at the scroll threshold. */
html[data-cynario-auto-fit] [data-slide-scroll] { scrollbar-gutter: stable; scrollbar-width: thin; }
html[data-cynario-auto-fit] [data-slide-content] { display: flow-root; }
/* Fit all: when the content fits, no scrollbar and no reserved gutter, even if
   rounding leaves the scroll box a fraction of a pixel short. Real overflow left
   after the shrink floors still sets data-slide-overflow and scrolls. */
html[data-cynario-fit-all]:not([data-slide-overflow]) [data-slide-scroll] { overflow-y: hidden; scrollbar-gutter: auto; }
/* Fit all keeps later build steps in place, unseen, so the slide is sized once for
   its final state. They take space but are never painted, focused or announced. */
html[data-cynario-fit-all] [data-step-reserved], html[data-cynario-fit-all] [data-step-reserved] * { visibility: hidden !important; animation: none !important; transition: none !important; }
/* "Use app colors": the host names the resolved app Appearance and these static
   palettes (mirroring src/styles/tokens.css) recolor every theme. The frame paints
   no background, so the app page shows through. Authored SVG artwork and media
   keep their own paint; their meaning can depend on it. */
:root[data-cynario-room="light"] { color-scheme: light; --r-main-color: #18181b; --r-heading-color: #18181b; --r-link-color: #004ab0; --r-link-color-hover: #034fa5; --r-selection-background-color: #045bd2; --r-selection-color: #ffffff; --room-muted: #4a4a54; --room-line: #e4e4e7; --room-panel: #ffffff; --room-inset: #f4f4f5; }
:root[data-cynario-room="soft-light"] { color-scheme: light; --r-main-color: #262922; --r-heading-color: #262922; --r-link-color: #003c9c; --r-link-color-hover: #004394; --r-selection-background-color: #005bc5; --r-selection-color: #ffffff; --room-muted: #43483e; --room-line: #c7c1b3; --room-panel: #f2efe6; --room-inset: #e2ded3; }
:root[data-cynario-room="dark"] { color-scheme: dark; --r-main-color: #fafafa; --r-heading-color: #fafafa; --r-link-color: #80d2ff; --r-link-color-hover: #9bdfff; --r-selection-background-color: #27adff; --r-selection-color: #04111a; --room-muted: #cdcdd6; --room-line: #27272a; --room-panel: #18181b; --room-inset: #27272a; }
:root[data-cynario-room="dusk"] { color-scheme: dark; --r-main-color: #faf5ec; --r-heading-color: #faf5ec; --r-link-color: #adefff; --r-link-color-hover: #a2e2ff; --r-selection-background-color: #3fb5ff; --r-selection-color: #06131e; --room-muted: #e0dfeb; --room-line: #555e70; --room-panel: #323847; --room-inset: #353c49; }
:root[data-cynario-room="high-contrast"] { color-scheme: dark; --r-main-color: #ffffff; --r-heading-color: #ffffff; --r-link-color: #8ceaff; --r-link-color-hover: #c5f5ff; --r-selection-background-color: #8ceaff; --r-selection-color: #030b12; --room-muted: #edf3fa; --room-line: #818e9e; --room-panel: #10171f; --room-inset: #1c242d; }
:root[data-cynario-room] { --r-background-color: transparent; --r-heading-text-shadow: none; --r-heading1-text-shadow: none; }
:root[data-cynario-room], :root[data-cynario-room] body, :root[data-cynario-room] .reveal-viewport, :root[data-cynario-room] .reveal { background: transparent; }
:root[data-cynario-room] .reveal { color: var(--r-main-color); }
:root[data-cynario-room] .reveal :is(h1,h2,h3,h4,h5,h6) { color: var(--r-heading-color); text-shadow: none; }
:root[data-cynario-room] .reveal a { color: var(--r-link-color); }
:root[data-cynario-room] .reveal a:hover { color: var(--r-link-color-hover); }
:root[data-cynario-room] .reveal :is(th,td) { color: var(--r-main-color); border-color: var(--room-line); }
:root[data-cynario-room] .reveal th { background: var(--room-inset); }
:root[data-cynario-room] .reveal :is(pre,code) { color: var(--r-main-color); }
:root[data-cynario-room] .reveal pre { box-shadow: none; }
:root[data-cynario-room] .reveal :is(pre code,blockquote) { background: var(--room-inset); box-shadow: none; }
:root[data-cynario-room] .reveal blockquote { border-color: var(--r-link-color); }
:root[data-cynario-room] .reveal .briefing-card { background: var(--room-panel); border-color: var(--room-line); }
:root[data-cynario-room] .reveal :is(.briefing-lead,.briefing-caption,.briefing-link,.briefing-facts > dt) { color: var(--room-muted); }
:root[data-cynario-room] .reveal .briefing-time { color: var(--r-heading-color); }
:root[data-cynario-room] [data-slide-scroll]:focus-visible { outline-color: var(--r-link-color); }
/* Briefing accent families keep their meaning; dark Appearances use their dark pairs. */
:root:is([data-cynario-room="dark"],[data-cynario-room="dusk"],[data-cynario-room="high-contrast"]) {
  --briefing-accent: #8edbd5; --briefing-context: #8edbd5;
  --briefing-accent-soft: #193936; --briefing-accent-line: #598d87;
  --briefing-accent-ink: #d1f4ef; --briefing-callout-line: #598d87; --briefing-callout-surface: #202e2d;
}
:root:is([data-cynario-room="dark"],[data-cynario-room="dusk"],[data-cynario-room="high-contrast"]) .briefing-accent--blue {
  --briefing-accent: #aacef6; --briefing-context: #aacef6; --briefing-accent-soft: #21374e;
  --briefing-accent-line: #7094bc; --briefing-accent-ink: #e1eeff;
  --briefing-callout-line: #7094bc; --briefing-callout-surface: #21374e;
}
:root:is([data-cynario-room="dark"],[data-cynario-room="dusk"],[data-cynario-room="high-contrast"]) .briefing-accent--violet {
  --briefing-accent: #d5baf6; --briefing-context: #d5baf6; --briefing-accent-soft: #392e48;
  --briefing-accent-line: #9d88b6; --briefing-accent-ink: #f1e6ff;
  --briefing-callout-line: #9d88b6; --briefing-callout-surface: #392e48;
}
:root:is([data-cynario-room="dark"],[data-cynario-room="dusk"],[data-cynario-room="high-contrast"]) .briefing-accent--amber {
  --briefing-accent: #f2cb92; --briefing-context: #f2cb92; --briefing-accent-soft: #403322;
  --briefing-accent-line: #ae946d; --briefing-accent-ink: #ffecd2;
  --briefing-callout-line: #ae946d; --briefing-callout-surface: #403322;
}
:root:is([data-cynario-room="dark"],[data-cynario-room="dusk"],[data-cynario-room="high-contrast"]) .reveal .briefing-callout--risk { border-color: #d8ad71; background: #403322; color: #ffecd2; }
`;
