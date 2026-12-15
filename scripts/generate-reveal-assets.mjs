// Pre-build step: generate same-origin Reveal runtime files for Player and
// package playback, plus inline asset strings for facilitated Slides and Live Audience.
// No CDN or remote fonts are needed; package builds copy the runtime files.
//
// We read via fs at build time (not a Vite `?raw` import) because reveal.js
// v6's package `exports` map blocks deep `dist/` imports — the proven
// approach borrowed from obsidian-slides-ng's generate-reveal-assets.mjs.
//
// Run automatically via the `pregen`/`prebuild`/`predev` npm hooks, or
// manually with `bun run gen:reveal-assets`.

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, unlinkSync } from 'fs';
import { dirname } from 'path';
import { createHash } from 'node:crypto';
// Read the trusted static CSS templates without requiring Node to execute TS.
const surfaceStyles = readFileSync('src/lib/slides/briefingTheme.ts', 'utf8');
function readStyleTemplate(name) {
  const match = new RegExp(`export const ${name} = \x60([\\s\\S]*?)\x60;`).exec(surfaceStyles);
  if (!match || match[1].includes('${')) throw new Error(`Expected static CSS template ${name}.`);
  return match[1];
}
const BRIEFING_THEME_CSS = readStyleTemplate('BRIEFING_THEME_CSS');
const SLIDE_SURFACE_CSS = readStyleTemplate('SLIDE_SURFACE_CSS');

const OUT = 'src/lib/slides/revealAssets.generated.ts';

const CORE = {
  REVEAL_JS: 'node_modules/reveal.js/dist/reveal.js',
  REVEAL_CSS: 'node_modules/reveal.js/dist/reveal.css',
};

// Ship a focused theme set (keep the bundle lean; add more as needed).
const THEME_SLUGS = ['black', 'white', 'simple', 'night', 'league'];
const themeDir = 'node_modules/reveal.js/dist/theme';

if (!existsSync(CORE.REVEAL_JS)) {
  console.error('reveal.js not found in node_modules — run `bun install` first.');
  process.exit(1);
}

// Several stock reveal.js themes open with remote `@import` rules, while black,
// white, and league also carry embedded `@font-face` data. Strip external imports
// at generation time. Ordinary decks append the local font style below; controlled
// opaque Presenter surfaces strip stock font faces at render time and use system
// stacks so they make no font request under the inherited production CSP.
function stripExternalImports(css) {
  return css.replace(/@import\s+(?:url\()?["']?https?:\/\/[^"')]+["']?\)?\s*;/g, '');
}

// Fixed controlled initialization reads only normalized root data attributes.
// It is concatenated with Reveal into one unique CSP-hashed body so authorizing
// Presenter playback does not authorize the raw ordinary-deck Reveal script.
const CONTROLLED_REVEAL_INIT = `(() => {
  const root = document.documentElement;
  const embedded = root.dataset.cynarioEmbedded !== 'false';
  const transition = root.dataset.cynarioTransition || 'slide';
  Reveal.initialize({
    embedded,
    controls: false,
    progress: false,
    hash: false,
    transition,
    keyboard: false,
    touch: false,
    fragments: false,
    postMessage: false,
    postMessageEvents: false,
    // Room displays: Reveal stops growing content at 2x its 960x700 design size by
    // default, which leaves 4K slides small inside a full-screen frame.
    maxScale: 6,
    scrollActivationWidth: null
  }).then(() => {
    Reveal.slide(0, 0);
    const section = document.querySelector('.slides > section');
    const scroll = section?.querySelector('[data-slide-scroll]');
    const cue = document.querySelector('[data-slide-overflow-cue]');
    if (!section || !scroll || !cue) return;
    const briefing = root.dataset.cynarioTheme === 'briefing-v1';
    // Fit all (viewer opt-in, a fixed valueless attribute): shrink the largest
    // graphic as far as needed, then scale the whole content, before scrolling.
    const fitAll = root.hasAttribute('data-cynario-fit-all') && !root.hasAttribute('data-cynario-auto-fit');
    const content = scroll.querySelector(':scope > [data-slide-content]');
    let queued = false;
    const updateCue = () => {
      const atEnd = scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 2;
      root.toggleAttribute('data-slide-scroll-end', atEnd);
      const hint = atEnd ? 'End of slide. Scroll up to review.' : 'More below. Scroll inside the slide.';
      if (cue.textContent !== hint) cue.textContent = hint;
    };
    let fitted = [];
    const unfit = (el) => {
      el.removeAttribute('data-slide-fit-media');
      for (const prop of ['width', 'height', 'margin']) el.style.removeProperty('--slide-fit-' + prop);
    };
    const clearFit = () => {
      fitted.forEach(unfit);
      fitted = [];
    };
    // CSS dimensions and scrollHeight are in layout pixels. Painted rectangles also
    // include authored transforms and Reveal zoom, neither of which we write back.
    const layoutSize = (el) => {
      const style = getComputedStyle(el);
      return {
        width: style.width.endsWith('px') ? parseFloat(style.width) : el.clientWidth,
        height: style.height.endsWith('px') ? parseFloat(style.height) : el.clientHeight
      };
    };
    const capSvgHeight = () => {
      const graphics = [...scroll.querySelectorAll('svg[viewBox][width][height]')].filter(el => !el.ownerSVGElement);
      if (!graphics.length) return;
      // Compare authored and capped geometry in batches. Percentage widths that
      // already fit must retain the author's height, regardless of viewBox ratio.
      for (const el of graphics) {
        el.removeAttribute('data-slide-width-capped');
        el.style.removeProperty('--slide-capped-height');
      }
      scroll.setAttribute('data-measure-svg', '');
      const natural = graphics.map(layoutSize);
      scroll.removeAttribute('data-measure-svg');
      const widths = graphics.map(el => layoutSize(el).width);
      graphics.forEach((el, i) => {
        if (natural[i].width > widths[i] + 0.5) {
          el.style.setProperty('--slide-capped-height', natural[i].height * widths[i] / natural[i].width + 'px');
          el.setAttribute('data-slide-width-capped', '');
        }
      });
    };
    // Size hints (Fit all only): data-cynario-fit="keep" never shrinks, "first"
    // shrinks before any other picture. A kept element counter-scales against the
    // content zoom, so it paints and lays out at its own size while the rest adapts.
    const kept = () => [...scroll.querySelectorAll('[data-cynario-fit="keep"]')].filter(
      el => !el.ownerSVGElement && !el.parentElement.closest('[data-cynario-fit="keep"]')
    );
    const clearScale = () => {
      if (!content) return;
      content.style.removeProperty('zoom');
      for (const el of kept()) el.style.removeProperty('zoom');
      root.removeAttribute('data-slide-fit-scale');
    };
    // Largest shrink that still fits, by bisection: zoom also reflows text, so
    // the height is monotonic in the scale but not proportional to it.
    const fitScale = (limit) => {
      if (!content) return;
      // Strict: a single pixel over the limit still draws a scrollbar whose
      // thumb fills the whole track.
      const keep = kept();
      const fits = (s) => {
        content.style.setProperty('zoom', String(s));
        for (const el of keep) el.style.setProperty('zoom', String(1 / s));
        return scroll.scrollHeight <= limit;
      };
      const floor = 0.6;
      // Nothing else can shrink enough: scroll at the floor scale. A kept
      // element stays counter-scaled, so its size holds even then.
      if (!fits(floor)) return;
      let lo = floor, hi = 1;
      for (let i = 0; i < 7; i++) {
        const mid = (lo + hi) / 2;
        if (fits(mid)) lo = mid; else hi = mid;
      }
      fits(Math.floor(lo * 1000) / 1000);
      root.setAttribute('data-slide-fit-scale', '');
    };
    const layout = () => {
      queued = false;
      root.removeAttribute('data-slide-overflow');
      clearScale();
      if (!briefing) {
        scroll.style.maxHeight = '';
        scroll.style.overflowY = '';
      }
      clearFit();
      Reveal.layout();
      const scale = briefing ? 1 : Reveal.getScale();
      capSvgHeight();
      const slideTop = Math.max(0, document.querySelector('.slides').getBoundingClientRect().top);
      const available = Math.max(1, (innerHeight - slideTop - 16) / scale);
      const limit = briefing ? scroll.clientHeight : available;
      const before = scroll.scrollHeight;
      const excess = before - limit;
      if (excess > 1 && !root.hasAttribute('data-cynario-auto-fit')) {
        // Size hints apply under Fit all only. Pictures marked first shrink before
        // the largest other picture; a picture marked keep never shrinks.
        const hint = (el) => fitAll ? el.closest('[data-cynario-fit]')?.dataset.cynarioFit : undefined;
        const pictures = [...scroll.querySelectorAll('svg[viewBox], img')]
          .filter(el => !el.ownerSVGElement && hint(el) !== 'keep')
          .map(el => ({ el, ...layoutSize(el) }))
          .sort((a, b) => b.height - a.height);
        const first = pictures.filter(p => hint(p.el) === 'first');
        const largest = pictures.find(p => hint(p.el) !== 'first');
        for (const { el, height, width } of [...first, ...(largest ? [largest] : [])]) {
          const previous = scroll.scrollHeight;
          const over = previous - limit;
          if (over <= 1) break;
          // Fit all lets the graphic shrink to about a third of its height.
          const shrink = fitAll ? Math.min(over, height * 0.65) : over;
          if (!(fitAll ? shrink > 1 : over <= height / 4)) continue;
          const w = width * (height - shrink) / height;
          // Preserve the display mode, both axes and the graphic's horizontal center.
          const style = getComputedStyle(el);
          const left = parseFloat(style.marginLeft) || 0, right = parseFloat(style.marginRight) || 0;
          const inset = (width - w) / 2;
          el.style.setProperty('--slide-fit-width', w + 'px');
          el.style.setProperty('--slide-fit-height', (height - shrink) + 'px');
          el.style.setProperty('--slide-fit-margin', (left + inset) + 'px ' + (right + inset) + 'px');
          el.setAttribute('data-slide-fit-media', '');
          if (scroll.scrollHeight >= previous) unfit(el);
          else fitted.push(el);
        }
      }
      // Fit all tolerates no overflow at all; the other sizes keep their 1px slack.
      const slack = fitAll ? 0 : 1;
      if (fitAll && scroll.scrollHeight > limit) {
        fitScale(limit);
        if (!briefing && root.hasAttribute('data-slide-fit-scale')) Reveal.layout();
      }
      const overflow = scroll.scrollHeight > limit + slack;
      if (overflow) {
        root.setAttribute('data-slide-overflow', '');
        if (!briefing) {
          section.style.top = '0px';
          scroll.style.maxHeight = available + 'px';
          scroll.style.overflowY = 'auto';
        }
      } else if (fitAll) scroll.scrollTop = 0;
      updateCue();
    };
    const schedule = () => { if (!queued) { queued = true; requestAnimationFrame(layout); } };
    scroll.addEventListener('scroll', updateCue, { passive: true });
    window.addEventListener('resize', schedule);
    document.addEventListener('load', schedule, true);
    document.fonts?.ready.then(schedule);
    document.fonts?.addEventListener('loadingdone', schedule);
    const observer = new ResizeObserver(schedule);
    observer.observe(document.documentElement);
    if (scroll.firstElementChild) observer.observe(scroll.firstElementChild);
    document.addEventListener('toggle', schedule, true);
    layout();
  });
})();`;

const CONTROLLED_REVEAL_SCRIPT = `${readFileSync(CORE.REVEAL_JS, 'utf8')}\n;\n${CONTROLLED_REVEAL_INIT}`;

// Self-hosted @font-face + a `:root` override for ordinary decks and package
// shells. Controlled Presenter surfaces intentionally do not include this block:
// their opaque srcdoc origin makes app-font requests cross-origin for font CORS,
// and their bounded target renderer uses system stacks instead.
const LOCAL_FONT_STYLE = `
@font-face {
  font-family: 'Inter';
  font-style: normal;
  font-weight: 400 700;
  font-display: swap;
  src: url('/fonts/inter-latin.woff2') format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}
@font-face {
  font-family: 'Inter';
  font-style: normal;
  font-weight: 400 700;
  font-display: swap;
  src: url('/fonts/inter-latin-ext.woff2') format('woff2');
  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF;
}
@font-face {
  font-family: 'JetBrains Mono';
  font-style: normal;
  font-weight: 400 500;
  font-display: swap;
  src: url('/fonts/jetbrains-mono-latin.woff2') format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}
@font-face {
  font-family: 'JetBrains Mono';
  font-style: normal;
  font-weight: 400 500;
  font-display: swap;
  src: url('/fonts/jetbrains-mono-latin-ext.woff2') format('woff2');
  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF;
}
:root {
  --r-main-font: 'Inter', system-ui, sans-serif;
  --r-heading-font: 'Inter', system-ui, sans-serif;
  --r-code-font: 'JetBrains Mono', monospace;
}
`;

const INLINE_FONT_STYLE = LOCAL_FONT_STYLE.replace(
  /url\('\/fonts\/([^']+)'\)/g,
  (_match, fileName) =>
    `url('data:font/woff2;base64,${readFileSync(`public/fonts/${fileName}`).toString('base64')}')`
);

const runtimeDir = 'public/runtime';
mkdirSync(runtimeDir, { recursive: true });
for (const file of readdirSync(runtimeDir)) {
  if (/^slides-[A-Za-z0-9_-]+\.(?:js|css)$/.test(file)) unlinkSync(`${runtimeDir}/${file}`);
}
const runtimeAssets = {};
function emitRuntime(name, extension, body) {
  const hash = createHash('sha256').update(body).digest('hex').slice(0, 12);
  const file = `slides-${name}-${hash}.${extension}`;
  writeFileSync(`${runtimeDir}/${file}`, body);
  runtimeAssets[name] = file;
}

const ORDINARY_REVEAL_INIT = `(() => {
  const root = document.documentElement;
  Reveal.initialize({
    embedded: root.dataset.cynarioEmbedded !== 'false',
    controls: true,
    progress: true,
    hash: false,
    transition: root.dataset.cynarioTransition || 'slide',
    keyboardCondition: 'focused',
    // Room displays: Reveal stops growing content at 2x its 960x700 design size by
    // default, which leaves 4K slides small inside a full-screen frame.
    maxScale: 6,
    // Opaque srcdoc cannot access sessionStorage used by narrow scroll view.
    scrollActivationWidth: null
  });
})();`;

emitRuntime('reveal', 'js', readFileSync(CORE.REVEAL_JS, 'utf8'));
emitRuntime('controlled', 'js', CONTROLLED_REVEAL_SCRIPT);
emitRuntime('frame-keys', 'js', readFileSync('src/lib/slides/frameKeyboard.js', 'utf8'));
emitRuntime('frame-fit', 'js', readFileSync('src/lib/slides/frameFit.js', 'utf8'));
emitRuntime('initialize', 'js', ORDINARY_REVEAL_INIT);
emitRuntime('reveal-style', 'css', readFileSync(CORE.REVEAL_CSS, 'utf8'));
emitRuntime('fonts', 'css', INLINE_FONT_STYLE);
emitRuntime(
  'system-fonts',
  'css',
  `:root {
  --r-main-font: system-ui, sans-serif;
  --r-heading-font: system-ui, sans-serif;
  --r-code-font: ui-monospace, monospace;
}`
);
emitRuntime('surface', 'css', SLIDE_SURFACE_CSS);
emitRuntime(
  'deck',
  'css',
  `html, body { margin: 0; height: 100%; background: transparent; }
.reveal { height: 100%; }`
);

const lines = [
  '// AUTO-GENERATED by scripts/generate-reveal-assets.mjs — do not edit.',
  '// Run `bun run gen:reveal-assets` to refresh.',
  '',
];

for (const [name, path] of Object.entries(CORE)) {
  lines.push(`export const ${name} = ${JSON.stringify(readFileSync(path, 'utf-8'))};`);
}

lines.push(`export const LOCAL_FONT_STYLE = ${JSON.stringify(LOCAL_FONT_STYLE)};`);
lines.push(`export const INLINE_FONT_STYLE = ${JSON.stringify(INLINE_FONT_STYLE)};`);
lines.push(`export const CONTROLLED_REVEAL_SCRIPT = ${JSON.stringify(CONTROLLED_REVEAL_SCRIPT)};`);

const indexEntries = [];
for (const slug of THEME_SLUGS) {
  const path = `${themeDir}/${slug}.css`;
  if (!existsSync(path)) continue;
  const exportName = `theme_${slug}`;
  const css = stripExternalImports(readFileSync(path, 'utf-8'));
  lines.push(`export const ${exportName} = ${JSON.stringify(css)};`);
  indexEntries.push(`  ${JSON.stringify(slug)}: ${exportName},`);
  const externalCss = css.replace(/@font-face\s*{[^{}]*}/g, '');
  emitRuntime(`theme-${slug}`, 'css', externalCss);
  if (slug === 'white') {
    emitRuntime('theme-briefing-v1', 'css', `${externalCss}\n${BRIEFING_THEME_CSS}`);
  }
}

lines.push(`export const SLIDES_RUNTIME_ASSETS = ${JSON.stringify(runtimeAssets)} as const;`);
lines.push('');
lines.push(`export const THEMES_BY_NAME: Record<string, string> = {`);
lines.push(...indexEntries);
lines.push('};');
lines.push('');

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, lines.join('\n'));
console.log(`generated ${OUT} (${THEME_SLUGS.length} themes)`);
