/**
 * Fixed-size printed pages for the PDF preview, built inside its sandboxed document.
 *
 * Every page is laid out and measured before it is shown, so the preview, the page count and the
 * printed copy are the same pages. Text is inserted with textContent. The only HTML inserted is
 * display HTML the audience allowlist already admitted (slide and scene visuals), or static DOM
 * from the authorized report projection. The document has no scripts and a closed CSP.
 */
import {
  framesFor,
  frameCaption,
  slideCaption,
  type AuditScene,
  type BuildMode,
  type SlideAuditModel,
  type SlideFrame,
  type SlideGroup,
} from './slideAudit';
import { clockText, minutesText, runDateText, timeRangeText } from './runReportFormat';
import { lineIcon, sceneGlyph } from './printIcons';
import { STAGE_THEMES } from './stageThemeCss';
import type { RoomCanvas } from '@/lib/slides/roomSurface';

import type { PaperScene } from '@/lib/scenarioHome/paperPlay';

export type PagedLayout = 'audit' | 'slides' | 'notes' | 'paper' | 'readable';

export interface PageSettings {
  readonly w: number;
  readonly h: number;
  readonly margin: number;
  /** 16:9 or 4:3, for slide stages. */
  readonly ratio: number;
  readonly build: BuildMode;
  readonly summary: boolean;
  /** Presenter notes are included (Full facilitator or confirmed authored notes). */
  readonly notes: boolean;
  /** Full facilitator: list scenes not visited in the run summary. */
  readonly unvisited: boolean;
  readonly title: string;
  readonly scope: string;
  readonly footLeft: string;
  readonly header: string;
  readonly footer: string;
  /** Map and appendix sections to append at the end of the Slide audit. */
  readonly extras: readonly HTMLElement[];
}

/** One stop in preview navigation: a scene (Slide audit) or a page. */
export interface NavUnit {
  readonly label: string;
  readonly detail: string;
  readonly first: number;
  readonly last: number;
}

export interface PagedResult {
  readonly sheets: readonly HTMLElement[];
  readonly units: readonly NavUnit[];
  /** Scene by scene: each range covers the pages of one scene. Ranges may share a page. */
  readonly scenes: readonly NavUnit[];
}

/** Authored scenario pages and other sources without a run model. */
export interface PlainItem {
  readonly location: string;
  readonly title: string;
  readonly body: () => Node[];
  readonly theme?: string | null;
}

/** Either a run's slide model or plain pages with optional notes aligned to them. */
export type SlideSource =
  | { readonly model: SlideAuditModel; readonly build: BuildMode }
  | { readonly items: readonly PlainItem[]; readonly notes: readonly string[] | null };
const itemsOf = (doc: Doc, source: SlideSource) =>
  'model' in source
    ? runItems(doc, source.model, source.build)
    : plainItems(source.items, source.notes);

const STAGE_STEPS = [1.15, 1, 0.9, 0.8, 0.7, 0.6, 0.5, 0.42, 0.35];
/** reveal.js defaults the player keeps: a 960 x 700 design size and a 4% margin. */
const DESIGN_W = 960;
const DESIGN_H = 700;
const REVEAL_MARGIN = 0.04;
const BRIEFING = 'briefing-v1';

type Doc = Document;
const el = <K extends keyof HTMLElementTagNameMap>(
  doc: Doc,
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] => {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

/** Admitted display HTML only (already through the audience allowlist). */
function htmlNodes(doc: Doc, html: string): Node[] {
  const template = doc.createElement('template');
  template.innerHTML = html;
  return Array.from(template.content.childNodes);
}

/** Deck theme as the player shows it: an undeclared or unknown theme plays as `black`. */
export function stageTheme(theme: string | null): string {
  const name = theme ?? 'black';
  return (STAGE_THEMES as readonly string[]).includes(name) ? name : 'black';
}

/**
 * A slide stage in the slide's own shape. The markup mirrors the player's slide document
 * (`.reveal .slides section [data-slide-scroll] [data-slide-content]`), and the preview carries
 * the player's own theme CSS scoped to each stage, so the printed slide uses the same theme rules.
 *
 * Geometry follows the player too. Briefing slides fill the frame, laid out at a 1280 px frame.
 * Other themes are reveal.js slides: a 960 x 700 design scaled to fit the frame with reveal's
 * 4% margin, content centered. A slide taller than that is laid out wider (smaller) until it fits,
 * where the player would scroll it.
 */
function stage(
  doc: Doc,
  measure: HTMLElement,
  width: number,
  height: number,
  ratio: number,
  content: Node[],
  theme: string | null,
  room: RoomCanvas | null = null
): HTMLElement {
  const name = stageTheme(theme);
  const briefing = name === BRIEFING;
  // A page that is not a deck slide keeps the app's own type in every run.
  const box = el(doc, 'div', theme === null ? 'stage stage-page' : 'stage');
  if (theme !== null) box.dataset.stageTheme = name;
  if (room) box.dataset.room = room;
  box.style.width = `${width}px`;
  box.style.height = `${height}px`;
  const inner = el(doc, 'div', `reveal stage-surface${briefing ? '' : ' stage-reveal'}`);
  const slides = el(doc, 'div', 'slides');
  const section = el(doc, 'section');
  const scroll = el(doc, 'div');
  scroll.setAttribute('data-slide-scroll', '');
  // A page that is not a deck slide (a decision scene, an authored scenario page) keeps the
  // report's own prose styles inside the default stage.
  const body = el(doc, 'div', theme === null ? 'static-report-visual' : undefined);
  body.setAttribute('data-slide-content', '');
  body.append(...content);
  scroll.append(body);
  section.append(scroll);
  slides.append(section);
  inner.append(slides);
  box.append(inner);
  measure.append(box);
  if (briefing) {
    const base = 1280;
    const unit = width / base;
    let fitted = false;
    let last = 1;
    for (const k of STAGE_STEPS) {
      inner.style.width = `${base / k}px`;
      inner.style.zoom = '';
      last = inner.offsetHeight;
      if (last * unit * k <= height + 0.5) {
        inner.style.zoom = String(unit * k);
        fitted = true;
        break;
      }
    }
    if (!fitted)
      inner.style.zoom = String(Math.min(unit * STAGE_STEPS.at(-1)!, height / Math.max(1, last)));
  } else {
    box.classList.add('stage-centered');
    const scale = Math.min(width / DESIGN_W, height / DESIGN_H) * (1 - REVEAL_MARGIN);
    let k = 1;
    for (const step of STAGE_STEPS) {
      if (step > 1) continue;
      k = step;
      inner.style.width = `${DESIGN_W / k}px`;
      inner.style.height = '';
      inner.style.zoom = '';
      if (inner.offsetHeight <= DESIGN_H / k + 0.5) break;
    }
    const tall = Math.max(DESIGN_H / k, inner.offsetHeight);
    inner.style.height = `${tall}px`;
    inner.style.zoom = String(Math.min(scale * k, (height * (1 - REVEAL_MARGIN)) / tall));
  }
  box.remove();
  return box;
}

/** Inside a slide frame print only the slide: a missing visual gets a short notice, never a
 * label made from source text. */
function frameContent(doc: Doc, frame: SlideFrame | null): Node[] {
  if (frame?.html) return htmlNodes(doc, frame.html);
  return [el(doc, 'p', 'stage-missing', 'Slide preview unavailable')];
}

function sceneContent(doc: Doc, scene: AuditScene): Node[] {
  if (scene.shownHtml && !/&lt;svg\b|data:image\//i.test(scene.shownHtml))
    return htmlNodes(doc, scene.shownHtml);
  if (scene.shownText) return [el(doc, 'p', 'plain', scene.shownText)];
  const h = el(doc, 'h2', undefined, scene.title);
  return [h];
}

// ---- Pagination ----

interface Block {
  node: HTMLElement;
  /** Keep on the same page as the next block. */
  keep?: boolean;
  breakBefore?: boolean;
  /** Navigation unit that starts with this block. */
  unit?: { label: string; detail: string };
  /** Printed above this block when it starts a new page in the middle of a section. */
  repeat?: () => HTMLElement;
}

/** At most this much blank bottom padding of a page's last block may run off the page. */
const TRAILING_SPACE = 12;

interface Measured {
  /** Fractional rendered height, so rounding never adds up across many rows. */
  readonly height: number;
  /** Blank bottom padding the page may let run off; never ink such as a border or an icon. */
  readonly trailing: number;
}

function measured(measure: HTMLElement, node: HTMLElement, limit: number): Measured {
  measure.append(node);
  const box = () => node.getBoundingClientRect().height || node.offsetHeight;
  let height = box();
  // A single block taller than a page is reduced to fit rather than cut off.
  if (height > limit && limit > 0) {
    const zoom = Math.max(0.2, limit / height);
    node.style.zoom = String(zoom);
    height = box();
  }
  const style = node.ownerDocument.defaultView?.getComputedStyle(node);
  const border = parseFloat(style?.borderBottomWidth ?? '') || 0;
  const padding = parseFloat(style?.paddingBottom ?? '') || 0;
  const zoom = parseFloat(node.style.zoom) || 1;
  node.remove();
  // A bordered block ends in ink, so only space below the border could run off; it has none.
  const trailing = border > 0 ? 0 : Math.min(TRAILING_SPACE, padding * zoom);
  return { height, trailing };
}

function paginate(measure: HTMLElement, blocks: readonly Block[], limit: number) {
  const sizes = blocks.map((b) => measured(measure, b.node, limit));
  const heights = sizes.map((size) => size.height);
  const pages: HTMLElement[][] = [[]];
  const starts: { label: string; detail: string; page: number; last: number }[] = [];
  let used = 0;
  const open = () => {
    if (pages.at(-1)!.length) {
      pages.push([]);
      used = 0;
    }
  };
  blocks.forEach((block, i) => {
    const kept = block.keep && i + 1 < blocks.length;
    const need = heights[i] + (kept ? heights[i + 1] : 0);
    // Only the blank padding of whichever block would end the page may run off it.
    const slack = sizes[kept ? i + 1 : i].trailing;
    let fresh = false;
    if (block.breakBefore || (used > 0 && used + Math.min(need, limit) > limit + slack)) {
      fresh = pages.at(-1)!.length > 0;
      open();
    }
    if (fresh && block.repeat && !block.unit) {
      const again = block.repeat();
      used += measured(measure, again, limit).height;
      pages.at(-1)!.push(again);
    }
    if (block.unit) starts.push({ ...block.unit, page: pages.length - 1, last: pages.length - 1 });
    else if (starts.length) starts.at(-1)!.last = pages.length - 1;
    pages.at(-1)!.push(block.node);
    used += heights[i];
  });
  if (pages.length > 1 && !pages.at(-1)!.length) pages.pop();
  return { pages, starts };
}

function sheetFrame(doc: Doc, s: PageSettings) {
  const sheet = el(doc, 'article', 'sheet paged-sheet');
  const head = el(doc, 'header', 'run-head');
  head.append(
    el(doc, 'span', undefined, [s.header, s.title].filter(Boolean).join(', ')),
    el(doc, 'span', undefined, s.scope)
  );
  const main = el(doc, 'main', 'run-main');
  const foot = el(doc, 'footer', 'run-foot');
  const pageNo = el(doc, 'span', 'page-no');
  foot.append(el(doc, 'span', undefined, s.footer || s.footLeft), pageNo);
  sheet.append(head, main, foot);
  return { sheet, main, pageNo };
}

/** The usable height of a page body for these settings. */
function bodyLimit(doc: Doc, s: PageSettings): number {
  const probe = sheetFrame(doc, s);
  // An empty footer has no text line. Reserve the line the real page number will occupy.
  probe.pageNo.textContent = 'Page 1 of 1';
  doc.body.append(probe.sheet);
  // Rounded down, so a fractional body height never lets the last row run past the sheet.
  const limit = Math.floor(probe.main.getBoundingClientRect().height || probe.main.clientHeight);
  probe.sheet.remove();
  return limit;
}

function measureArea(doc: Doc, width: number): HTMLElement {
  // Same block styles as a page body, so measured heights match printed ones.
  const area = el(doc, 'div', 'measure run-main');
  area.style.width = `${width}px`;
  doc.body.append(area);
  return area;
}

function assemble(doc: Doc, s: PageSettings, pages: HTMLElement[][]): HTMLElement[] {
  return pages.map((content, i) => {
    const frame = sheetFrame(doc, s);
    frame.main.append(...content);
    frame.pageNo.textContent = `Page ${i + 1} of ${pages.length}`;
    return frame.sheet;
  });
}

/** Map and appendix sections, split into page-sized blocks along their own structure. */
function flowBlocks(section: HTMLElement): Block[] {
  const out: Block[] = [];
  const walk = (node: Element, wrap: (n: Node) => HTMLElement) => {
    for (const child of Array.from(node.children)) {
      if (child.matches('section, ol, ul') && child.children.length > 1) {
        walk(child, (n) => {
          const shell = child.cloneNode(false) as HTMLElement;
          shell.append(n);
          return wrap(shell);
        });
      } else
        out.push({
          node: wrap(child.cloneNode(true)),
          keep: /^H[1-6]$/.test(child.tagName),
        });
    }
  };
  walk(section, (n) => {
    const shell = section.cloneNode(false) as HTMLElement;
    shell.classList.add('flow-block');
    shell.append(n);
    return shell;
  });
  return out;
}

// ---- Slide audit ----

function summaryBlocks(
  doc: Doc,
  model: SlideAuditModel,
  s: PageSettings,
  pageCells: Map<number, HTMLElement>
): Block[] {
  const sum = model.summary;
  const blocks: Block[] = [];
  const head = el(doc, 'div', 'sum-head');
  head.append(el(doc, 'p', 'kicker', 'Run summary'), el(doc, 'h1', undefined, s.title));
  const range = timeRangeText(sum.startedAt, sum.endedAt);
  const when = sum.startedAt
    ? `${sum.presented ? 'Presented' : 'Played'} ${runDateText(sum.startedAt)}${range ? `, ${range}` : ''}.`
    : '';
  head.append(
    el(
      doc,
      'p',
      'lede',
      [
        when,
        sum.presented
          ? 'Slides are rebuilt from the saved run, not screen captures.'
          : 'This run recorded scenes, not individual slides.',
      ]
        .filter(Boolean)
        .join(' ')
    )
  );
  if (sum.historicalUnavailable)
    head.append(
      el(
        doc,
        'p',
        'outcome',
        'Historical page unavailable: the saved revision could not be matched, so scene pages are not rebuilt.'
      )
    );
  if (sum.outcome) head.append(el(doc, 'p', 'outcome', `Ending reached: ${sum.outcome}`));
  blocks.push({ node: head, unit: { label: 'Run summary', detail: '' } });
  const stats = el(doc, 'div', 'stats');
  const stat = (value: string, label: string) => {
    const cell = el(doc, 'div', 'stat');
    cell.append(el(doc, 'b', undefined, value), el(doc, 'span', undefined, label));
    stats.append(cell);
  };
  stat(
    sum.sceneCount !== null
      ? `${sum.scenesVisited} of ${sum.sceneCount}`
      : String(sum.scenesVisited),
    'scenes visited'
  );
  if (sum.slidesShown !== null) stat(String(sum.slidesShown), 'slides shown');
  stat(String(sum.choicesMade), sum.choicesMade === 1 ? 'choice made' : 'choices made');
  stat(minutesText(sum.runSeconds), 'run time');
  blocks.push({ node: stats });
  const routeHead = () => {
    const row = el(doc, 'div', 'route-row route-head');
    row.append(
      el(doc, 'span'),
      el(doc, 'span', undefined, 'Scene'),
      el(doc, 'span', undefined, 'Choice made'),
      el(doc, 'span', 'num-cell', 'Time'),
      el(doc, 'span', 'num-cell', 'Page')
    );
    return row;
  };
  const title = el(doc, 'h2', 'sum-h2', 'Route taken');
  blocks.push({ node: title, keep: true });
  blocks.push({ node: routeHead(), keep: true });
  for (const r of sum.route) {
    const row = el(doc, 'div', 'route-row');
    // Title on its own lines; the scene symbol and type sit quietly beneath it.
    const scene = el(doc, 'span', 'route-scene');
    scene.append(el(doc, 'span', 'route-title', r.title));
    const meta = el(doc, 'span', 'route-meta');
    meta.append(sceneGlyph(doc, r.kind), doc.createTextNode(r.detail));
    scene.append(meta);
    const page = el(doc, 'span', 'num-cell', '');
    pageCells.set(r.number, page);
    row.append(
      el(doc, 'b', undefined, String(r.number)),
      scene,
      el(doc, 'span', undefined, r.choice ?? ''),
      el(doc, 'span', 'num-cell', r.at ? clockText(r.at) : ''),
      page
    );
    blocks.push({ node: row, repeat: routeHead });
  }
  if (sum.notVisitedCount !== null && sum.notVisitedCount > 0) {
    const titles = s.unvisited ? sum.notVisitedTitles : null;
    const h = el(doc, 'h2', 'sum-h2', 'Not visited in this run');
    h.append(
      ' ',
      el(
        doc,
        'small',
        undefined,
        `${sum.notVisitedCount} ${sum.notVisitedCount === 1 ? 'scene' : 'scenes'}`
      )
    );
    blocks.push({ node: h, keep: true });
    blocks.push({
      node: el(
        doc,
        'p',
        'muted',
        titles
          ? 'The exercise did not go through these scenes. They sit on branches the group did not choose.'
          : sum.sceneCount !== null
            ? `${sum.scenesVisited} of ${sum.sceneCount} scenes visited. ${
                model.audience === 'full-facilitator'
                  ? 'Tick Scenes not visited to list them.'
                  : 'Scene titles are not part of this copy.'
              }`
            : ''
      ),
      keep: !!titles?.length,
    });
    if (titles) {
      const again = () => el(doc, 'p', 'continued', 'Not visited in this run, continued');
      for (let i = 0; i < titles.length; i += 2) {
        const row = el(doc, 'div', 'unvisited-row');
        for (const t of titles.slice(i, i + 2)) row.append(el(doc, 'span', 'unvisited', t));
        blocks.push({ node: row, repeat: again });
      }
    }
  }
  return blocks;
}

function sceneHead(doc: Doc, scene: AuditScene, total: number, right?: string) {
  const head = el(doc, 'div', 'scene-head');
  const line = el(doc, 'div', 'scene-line');
  const name = el(doc, 'h2');
  name.append(el(doc, 'span', 'scene-no', String(scene.number)), doc.createTextNode(scene.title));
  const meta =
    right ??
    [
      scene.enteredAt ? clockText(scene.enteredAt) : '',
      scene.durationSeconds !== null ? minutesText(scene.durationSeconds) : '',
    ]
      .filter(Boolean)
      .join(', ');
  line.append(name, el(doc, 'span', 'scene-meta', meta));
  head.append(line);
  void total;
  return head;
}

function sceneSub(scene: AuditScene, build: BuildMode): string {
  const parts: string[] = [];
  if (scene.visit > 1) parts.push(`Visit ${scene.visit} to this scene.`);
  if (scene.isSlides && scene.slides.length) {
    const n = scene.slides.length;
    const of = scene.slides[0].of;
    parts.push(
      scene.authoredViews
        ? `Slides scene. ${n} authored ${n === 1 ? 'slide' : 'slides'}; this run did not record which were seen.${
            scene.slides.some((g) => g.frames.length > 1)
              ? build === 'final'
                ? ' Each is drawn fully built.'
                : ' Every authored step is drawn.'
              : ''
          }`
        : `Slides scene. ${of !== null && n <= of ? `${n} of ${of}` : n} ${n === 1 && of === null ? 'slide' : 'slides'} shown${
            scene.slides.some((g) => g.frames.length > 1 || (g.total ?? 1) > 1)
              ? build === 'final'
                ? ', each drawn at the last step shown.'
                : ', every recorded step drawn.'
              : '.'
          }`
    );
    if (scene.referenceViews)
      parts.push(
        'Some slides are drawn from the authored deck, so run-dependent content may be missing.'
      );
  } else if (scene.ending) parts.push('Ending scene.');
  return parts.join(' ');
}

/** The run review's own wording: "Choice made" with its arrow, then the other options shown. */
function choiceBlock(doc: Doc, scene: AuditScene): HTMLElement | null {
  if (!scene.chosen && !scene.notChosen.length) return null;
  const box = el(doc, 'div', 'choice-block');
  if (scene.chosen) {
    const p = el(doc, 'p', 'chosen');
    const tag = el(doc, 'span', 'chosen-tag');
    tag.append(lineIcon(doc, 'choice', 14), doc.createTextNode('Choice made'));
    p.append(tag, el(doc, 'b', undefined, scene.chosen));
    if (scene.chosenUndone) p.append(el(doc, 'span', 'muted', ', later undone'));
    box.append(p);
  }
  if (scene.notChosen.length)
    box.append(
      el(
        doc,
        'p',
        'not-chosen',
        `${scene.chosen ? 'Other options shown' : 'Options shown'}: ${scene.notChosen.join('; ')}`
      )
    );
  return box;
}

/** Every time a slide was shown, or each recorded step's time. */
function showingTimes(group: SlideGroup, frame: SlideFrame): string {
  const times = (group.showings.length > 1 ? group.showings : [frame.at])
    .filter((t): t is string => !!t)
    .map((t) => clockText(t));
  return [...new Set(times)].join(', ');
}

function cardFor(
  doc: Doc,
  measure: HTMLElement,
  group: SlideGroup,
  frame: SlideFrame,
  caption: string,
  width: number,
  s: PageSettings,
  theme: string | null,
  room: RoomCanvas | null
) {
  const card = el(doc, 'figure', 'slide-card');
  card.append(
    stage(doc, measure, width, width / s.ratio, s.ratio, frameContent(doc, frame), theme, room)
  );
  const cap = el(doc, 'figcaption', 'cap');
  cap.append(
    el(doc, 'span', undefined, caption),
    el(doc, 'span', 'cap-time', showingTimes(group, frame))
  );
  card.append(cap);
  return card;
}

function slideBlocks(
  doc: Doc,
  measure: HTMLElement,
  scene: AuditScene,
  model: SlideAuditModel,
  s: PageSettings,
  contentW: number,
  again: () => HTMLElement
): Block[] {
  const blocks: Block[] = [];
  const cols = contentW > 900 ? 3 : 2;
  const gap = 14;
  const cardW = (contentW - gap * (cols - 1)) / cols;
  let row: HTMLElement | null = null;
  const flush = () => {
    if (row) blocks.push({ node: row, repeat: again });
    row = null;
  };
  for (const group of scene.slides) {
    const frames = framesFor(group, s.build);
    // The scene line already says these are authored views; the caption stays short.
    const caption = scene.authoredViews
      ? `Slide ${group.number}${group.of !== null ? ` of ${group.of}` : ''}`
      : slideCaption(group, model.audience);
    if (frames.length <= 1) {
      row ??= el(doc, 'div', 'card-row');
      row.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
      row.append(
        cardFor(
          doc,
          measure,
          group,
          frames[0] ?? { step: 0, html: null, text: null, at: group.firstAt },
          caption,
          cardW,
          s,
          scene.theme,
          scene.appColors
        )
      );
      if (row.childElementCount === cols) flush();
      continue;
    }
    flush();
    if (s.build === 'row') {
      const per = contentW > 900 ? 5 : 4;
      const w = (contentW - 10 * (per - 1)) / per;
      for (let i = 0; i < frames.length; i += per) {
        const strip = el(doc, 'div', 'build-row');
        if (!i) strip.append(el(doc, 'p', 'build-cap', caption));
        const list = el(doc, 'div', 'build-frames');
        for (const frame of frames.slice(i, i + per)) {
          const f = el(doc, 'figure', 'build-frame');
          f.style.width = `${w}px`;
          const cap = el(doc, 'figcaption', 'cap');
          cap.append(
            el(doc, 'span', undefined, frameCaption(group, frame, model.audience)),
            el(doc, 'span', 'cap-time', frame.at ? clockText(frame.at) : '')
          );
          f.append(
            stage(
              doc,
              measure,
              w,
              w / s.ratio,
              s.ratio,
              frameContent(doc, frame),
              scene.theme,
              scene.appColors
            ),
            cap
          );
          list.append(f);
        }
        strip.append(list);
        blocks.push({ node: strip, repeat: again });
      }
    } else {
      frames.forEach((frame, i) => {
        const line = el(doc, 'div', 'build-stack');
        line.style.gridTemplateColumns = `${cardW}px minmax(0, 1fr)`;
        const meta = el(doc, 'div', 'build-meta');
        if (!i) meta.append(el(doc, 'p', 'build-cap', caption));
        meta.append(
          el(doc, 'p', undefined, frameCaption(group, frame, model.audience)),
          el(doc, 'p', 'cap-time', frame.at ? `Shown ${clockText(frame.at)}` : '')
        );
        line.append(
          stage(
            doc,
            measure,
            cardW,
            cardW / s.ratio,
            s.ratio,
            frameContent(doc, frame),
            scene.theme,
            scene.appColors
          ),
          meta
        );
        blocks.push({ node: line, repeat: again });
      });
    }
  }
  flush();
  return blocks;
}

/** Note text as printable lines, without Markdown list or heading markers. */
export function noteLines(text: string): string[] {
  return text
    .split(/\n+/)
    .map((line) => line.replace(/^\s*(?:[-*+]|\d+[.)]|#{1,6})\s+/, '').trim())
    .filter(Boolean);
}

function noteBlocks(doc: Doc, scene: AuditScene): Block[] {
  const lines: [string, string][] = [];
  for (const g of scene.slides) if (g.note) lines.push([`Slide ${g.number}`, g.note]);
  if (scene.sceneNote) lines.push(['Scene', scene.sceneNote]);
  if (!lines.length) return [];
  const out: Block[] = [{ node: el(doc, 'p', 'notes-label', 'Presenter notes'), keep: true }];
  for (const [label, text] of lines) {
    noteLines(text).forEach((line, i) => {
      const p = el(doc, 'p', 'note-line');
      if (!i) p.append(el(doc, 'b', undefined, `${label}: `));
      p.append(doc.createTextNode(line));
      out.push({ node: p });
    });
  }
  return out;
}

export function slideAuditPages(doc: Doc, model: SlideAuditModel, s: PageSettings): PagedResult {
  const contentW = s.w - 2 * s.margin;
  const limit = bodyLimit(doc, s);
  const measure = measureArea(doc, contentW);
  try {
    const pageCells = new Map<number, HTMLElement>();
    const summary = s.summary
      ? paginate(measure, summaryBlocks(doc, model, s, pageCells), limit)
      : null;
    const body: Block[] = [];
    const total = model.scenes.length;
    for (const scene of model.scenes) {
      const again = () => {
        const p = el(doc, 'p', 'continued');
        p.append(
          el(doc, 'b', undefined, `${scene.number} `),
          doc.createTextNode(`${scene.title}, continued`)
        );
        return p;
      };
      const head = sceneHead(doc, scene, total);
      const sub = sceneSub(scene, s.build);
      if (sub) head.append(el(doc, 'p', 'scene-sub', sub));
      if (scene.slidesNote) head.append(el(doc, 'p', 'scene-sub', scene.slidesNote));
      const rest: Block[] = [];
      if (scene.isSlides && scene.slides.length)
        rest.push(...slideBlocks(doc, measure, scene, model, s, contentW, again));
      const choice = choiceBlock(doc, scene);
      if (choice) rest.push({ node: choice, repeat: again });
      for (const target of scene.passed) {
        const marker = el(doc, 'p', 'passed');
        marker.append(el(doc, 'span', undefined, `Not visited from here: ${target}`));
        rest.push({ node: marker, repeat: again });
      }
      if (s.notes) rest.push(...noteBlocks(doc, scene).map((b) => ({ ...b, repeat: again })));
      body.push({
        node: head,
        keep: rest.length > 0,
        unit: { label: `Scene ${scene.number} of ${total}`, detail: scene.title },
      });
      body.push(...rest);
    }
    for (const section of s.extras) {
      const parts = flowBlocks(section);
      if (!parts.length) continue;
      parts[0].breakBefore = true;
      parts[0].unit = {
        label: section.matches('[data-run-narrative-map]') ? 'Narrative map' : 'Scenes not visited',
        detail: '',
      };
      body.push(...parts);
    }
    if (!body.length)
      body.push({
        node: el(doc, 'p', 'muted', 'No recorded visits are available.'),
        unit: { label: 'Run record', detail: '' },
      });
    const main = paginate(measure, body, limit);
    const offset = summary?.pages.length ?? 0;
    const pages = [...(summary?.pages ?? []), ...main.pages];
    // Route table page numbers point at each scene's first page.
    main.starts.forEach((start, i) => {
      const scene = model.scenes[i];
      const cell = scene && pageCells.get(scene.number);
      if (cell) cell.textContent = String(offset + start.page + 1);
    });
    const units: NavUnit[] = [
      ...(summary?.starts ?? []),
      ...main.starts.map((x) => ({ ...x, page: x.page + offset, last: x.last + offset })),
    ].map((start) => ({
      label: start.label,
      detail: start.detail,
      first: start.page,
      last: start.last,
    }));
    return { sheets: assemble(doc, s, pages), units, scenes: units };
  } finally {
    measure.remove();
  }
}

// ---- One slide per page, and Slides and notes ----

interface SlideItem {
  readonly scene: AuditScene | null;
  readonly heading: string;
  readonly number: string;
  readonly caption: string;
  readonly at: string | null;
  /** Times of each showing when a slide was shown more than once. */
  readonly when?: string;
  readonly frames: readonly { content: () => Node[]; label: string | null }[];
  readonly choice: AuditScene | null;
  readonly notes: readonly [string, string][];
  readonly theme: string | null;
  readonly room: RoomCanvas | null;
}

function runItems(doc: Doc, model: SlideAuditModel, build: BuildMode): SlideItem[] {
  const items: SlideItem[] = [];
  for (const scene of model.scenes) {
    const base = {
      scene,
      heading: scene.title,
      number: String(scene.number),
      theme: scene.theme,
      room: scene.appColors,
    };
    if (scene.isSlides && scene.slides.length) {
      scene.slides.forEach((group, gi) => {
        const caption = scene.authoredViews
          ? `Slide ${group.number}${group.of !== null ? ` of ${group.of}` : ''}, authored opening view`
          : `${slideCaption(group, model.audience)}${group.frames.some((f) => f.reference) ? ', authored reference' : ''}`;
        const frames = framesFor(group, build);
        const notes: [string, string][] = [];
        if (group.note) notes.push(['Presenter notes for this slide', group.note]);
        if (scene.sceneNote && gi === 0) notes.push(['Notes for this scene', scene.sceneNote]);
        const make = (list: readonly SlideFrame[], label: boolean) => ({
          ...base,
          caption,
          at: group.firstAt,
          ...(group.showings.length > 1
            ? { when: showingTimes(group, { step: 0, html: null, text: null, at: null }) }
            : {}),
          frames: list.map((f) => ({
            content: () => frameContent(doc, f),
            label: label ? frameCaption(group, f, model.audience) : null,
          })),
          choice: null,
          notes,
        });
        if (build === 'stack' && frames.length > 1)
          frames.forEach((f, i) =>
            items.push({
              ...make([f], true),
              caption: `${caption}, ${frameCaption(group, f, model.audience).toLowerCase()}`,
              at: f.at,
              notes: i === frames.length - 1 ? notes : [],
            })
          );
        else items.push(make(frames.length ? frames : [], build === 'row' && frames.length > 1));
      });
    } else {
      items.push({
        ...base,
        caption: scene.slidesNote ?? (scene.ending ? 'Ending scene' : 'Scene as shown'),
        at: scene.enteredAt,
        frames: [{ content: () => sceneContent(doc, scene), label: null }],
        choice: scene,
        notes: scene.sceneNote ? [['Notes for this scene', scene.sceneNote]] : [],
      });
    }
  }
  return items;
}

/** Pages grouped by scene. A run's slides group under their scene; plain pages stand alone. */
function sceneRanges(
  items: readonly SlideItem[],
  spans: readonly { first: number; last: number }[],
  total: number
): NavUnit[] {
  const out: NavUnit[] = [];
  items.forEach((item, i) => {
    const span = spans[i];
    if (!span) return;
    const prev = out.at(-1);
    if (prev && item.scene && items[i - 1]?.scene === item.scene) {
      out[out.length - 1] = { ...prev, last: Math.max(prev.last, span.last) };
      return;
    }
    out.push({
      label: item.scene ? `Scene ${item.number} of ${total}` : item.heading,
      detail: item.scene ? item.heading : '',
      first: span.first,
      last: span.last,
    });
  });
  return out;
}

function plainItems(items: readonly PlainItem[], notes?: readonly string[] | null): SlideItem[] {
  return items.map((item, index) => ({
    scene: null,
    heading: item.title,
    number: '',
    caption: item.location,
    at: null,
    frames: [{ content: item.body, label: null }],
    choice: null,
    notes: notes?.[index] ? [['Presenter notes', notes[index]]] : [],
    theme: item.theme ?? null,
    room: null,
  }));
}

function framesInto(
  doc: Doc,
  measure: HTMLElement,
  item: SlideItem,
  width: number,
  height: number,
  ratio: number
): HTMLElement {
  if (item.frames.length <= 1) {
    const f = item.frames[0];
    return stage(
      doc,
      measure,
      width,
      height,
      ratio,
      f ? f.content() : [el(doc, 'p', 'stage-missing', 'Slide preview unavailable')],
      item.theme,
      item.room
    );
  }
  const n = item.frames.length;
  const cols = Math.min(n, n > 4 ? 3 : 2);
  const rows = Math.ceil(n / cols);
  const gap = 10;
  let w = (width - gap * (cols - 1)) / cols;
  let h = w / ratio;
  const labelH = 22;
  if (rows * (h + labelH) + gap * (rows - 1) > height) {
    h = (height - gap * (rows - 1)) / rows - labelH;
    w = h * ratio;
  }
  const grid = el(doc, 'div', 'frame-grid');
  grid.style.gridTemplateColumns = `repeat(${cols}, ${w}px)`;
  grid.style.width = `${width}px`;
  grid.style.height = `${height}px`;
  for (const f of item.frames) {
    const fig = el(doc, 'figure', 'build-frame');
    fig.append(
      stage(doc, measure, w, h, ratio, f.content(), item.theme, item.room),
      el(doc, 'figcaption', 'cap', f.label ?? '')
    );
    grid.append(fig);
  }
  return grid;
}

/** One slide (or recorded scene page) per page, in the slide's own shape. */
export function slidePages(doc: Doc, source: SlideSource, s: PageSettings): PagedResult {
  const items = itemsOf(doc, source);
  const total = 'model' in source ? source.model.scenes.length : 0;
  const measure = measureArea(doc, s.w);
  try {
    const spans: { first: number; last: number }[] = [];
    let count = 0;
    const sheets = items.flatMap((item, i) => {
      const sheet = el(doc, 'article', 'sheet slide-sheet');
      const strip = el(doc, 'header', 'strip');
      const left = el(doc, 'span');
      if (s.header) left.append(doc.createTextNode(`${s.header}, `));
      if (item.number) {
        left.append(el(doc, 'b', undefined, `Scene ${item.number} of ${total}`), ', ');
      }
      left.append(doc.createTextNode(item.heading));
      const mid = el(
        doc,
        'span',
        undefined,
        [item.caption, item.when ?? (item.at ? clockText(item.at) : '')].filter(Boolean).join(', ')
      );
      const right = el(doc, 'span', 'page-no', `${s.scope}, page ${i + 1} of ${items.length}`);
      strip.append(left, mid, right);
      sheet.append(strip);
      const body = el(doc, 'div', 'slide-body');
      sheet.append(body);
      if (s.footer) sheet.append(el(doc, 'footer', 'strip-foot', s.footer));
      doc.body.append(sheet);
      const choice = item.choice ? choiceBlock(doc, item.choice) : null;
      if (choice) body.append(choice);
      const box = getComputedStyle(body);
      const gap = choice ? parseFloat(box.rowGap) || 0 : 0;
      const free =
        body.clientHeight -
        parseFloat(box.paddingTop) -
        parseFloat(box.paddingBottom) -
        (choice ? choice.offsetHeight + gap : 0);
      choice?.remove();
      const width = body.clientWidth - parseFloat(box.paddingLeft) - parseFloat(box.paddingRight);
      if (item.theme === null) {
        const content = el(doc, 'div');
        content.append(...(item.frames[0]?.content() ?? []));
        measure.style.width = `${width}px`;
        const limit = Math.floor(
          body.clientHeight - parseFloat(box.paddingTop) - parseFloat(box.paddingBottom)
        );
        const blocks = paperProse(doc, content.innerHTML, measure, limit);
        if (choice) blocks.push({ node: choice });
        const { pages } = paginate(measure, blocks, limit);
        sheet.remove();
        const result = pages.map((nodes) => {
          const copy = sheet.cloneNode(true) as HTMLElement;
          const prose = el(doc, 'div', 'slide-prose run-main');
          prose.append(...nodes);
          copy.querySelector('.slide-body')!.replaceChildren(prose);
          return copy;
        });
        spans.push({ first: count, last: count + result.length - 1 });
        count += result.length;
        return result;
      }
      const fitted = framesInto(doc, measure, item, width, Math.max(40, free), s.ratio);
      body.append(fitted);
      if (choice) body.append(choice);
      sheet.remove();
      spans.push({ first: count, last: count });
      count++;
      return [sheet];
    });
    const units = sheets.map((sheet, i) => {
      sheet.querySelector('.page-no')!.textContent =
        `${s.scope}, page ${i + 1} of ${sheets.length}`;
      return {
        label: `Page ${i + 1} of ${sheets.length}`,
        detail: items[spans.findIndex((span) => span.first <= i && span.last >= i)]?.heading ?? '',
        first: i,
        last: i,
      };
    });
    return { sheets, units, scenes: sceneRanges(items, spans, total) };
  } finally {
    measure.remove();
  }
}

/** A slide or scene page with its notes below; long notes continue onto further pages. */
export function notesPages(
  doc: Doc,
  source: SlideSource,
  s: PageSettings,
  report = false
): PagedResult {
  const items = itemsOf(doc, source);
  const contentW = s.w - 2 * s.margin;
  const limit = bodyLimit(doc, s);
  const measure = measureArea(doc, contentW);
  try {
    const blocks: Block[] = [];
    items.forEach((item, index) => {
      const head = el(doc, 'div', 'scene-head');
      const line = el(doc, 'div', 'scene-line');
      const name = el(doc, 'h2');
      if (item.number) name.append(el(doc, 'span', 'scene-no', item.number));
      name.append(doc.createTextNode(item.heading));
      line.append(
        name,
        el(
          doc,
          'span',
          'scene-meta',
          [item.caption, item.when ?? (item.at ? clockText(item.at) : '')]
            .filter(Boolean)
            .join(', ')
        )
      );
      head.append(line);
      const again = () => {
        const p = el(doc, 'p', 'continued');
        p.append(doc.createTextNode(`${item.heading}, notes continued`));
        return p;
      };
      blocks.push({
        node: head,
        keep: true,
        breakBefore: index > 0,
        unit: { label: `Page`, detail: item.heading },
      });
      const stageH = Math.min(contentW / s.ratio, limit * 0.55);
      if (report || item.theme === null) {
        const content = el(doc, 'div');
        content.append(...(item.frames[0]?.content() ?? []));
        blocks.push(...paperProse(doc, content.innerHTML, measure, limit));
      } else {
        blocks.push({
          node: framesInto(doc, measure, item, contentW, stageH, s.ratio),
          keep: true,
        });
      }
      const choice = item.choice ? choiceBlock(doc, item.choice) : null;
      if (choice) blocks.push({ node: choice });
      if (report) return;
      if (s.notes && item.notes.length) {
        for (const [label, text] of item.notes) {
          blocks.push({ node: el(doc, 'p', 'notes-label', label), keep: true });
          for (const part of noteLines(text))
            blocks.push({ node: el(doc, 'p', 'note-line', part), repeat: again });
        }
      } else if (s.notes) {
        blocks.push({
          node: el(doc, 'p', 'muted', 'No presenter notes for this page.'),
        });
      } else {
        blocks.push({ node: el(doc, 'p', 'notes-label', 'Notes'), keep: true });
        blocks.push({ node: el(doc, 'div', 'writing-lines') });
      }
    });
    const { pages, starts } = paginate(measure, blocks, limit);
    const sheets = assemble(doc, s, pages);
    const units = sheets.map((_, i) => ({
      label: `Page ${i + 1} of ${sheets.length}`,
      detail: [...starts].reverse().find((x) => x.page <= i)?.detail ?? '',
      first: i,
      last: i,
    }));
    const total = 'model' in source ? source.model.scenes.length : 0;
    const spans = starts.map((x) => ({ ...x, first: x.page }));
    return { sheets, units, scenes: sceneRanges(items, spans, total) };
  } finally {
    measure.remove();
  }
}

/** Split prose without shrinking an entire long scene into a thumbnail. Rich inline markup
 * survives text splits; table headers and list structure survive row/item splits. */
function paperProse(doc: Doc, html: string, measure: HTMLElement, limit: number): Block[] {
  const source = el(doc, 'div');
  source.append(...htmlNodes(doc, html));
  for (const visual of source.querySelectorAll(':scope > .static-report-visual'))
    visual.replaceWith(...Array.from(visual.childNodes));
  const blocks: Block[] = [];
  const wrap = (node: Node) => {
    const box = el(doc, 'div', 'paper-prose static-report-visual');
    box.append(node);
    return box;
  };
  const height = (node: HTMLElement) => {
    measure.append(node);
    const h = node.getBoundingClientRect().height;
    node.remove();
    return h;
  };
  const split = (node: HTMLElement) => {
    const box = wrap(node);
    // Leave room for a scene or continuation heading. Non-text figures use the ordinary fit.
    if (height(box) <= limit * 0.85 || !node.textContent?.trim()) {
      blocks.push({ node: box, keep: /^H[1-6]$/.test(node.tagName) });
      return;
    }
    const textNodes: Text[] = [];
    const walker = doc.createTreeWalker(node, 4);
    while (walker.nextNode()) textNodes.push(walker.currentNode as Text);
    const length = textNodes.reduce((sum, n) => sum + n.length, 0);
    if (length < 2) {
      blocks.push({ node: box });
      return;
    }
    const point = (offset: number): [Text, number] => {
      for (const text of textNodes) {
        if (offset <= text.length) return [text, offset];
        offset -= text.length;
      }
      return [textNodes.at(-1)!, textNodes.at(-1)!.length];
    };
    const part = (from: number, to: number) => {
      const range = doc.createRange();
      range.setStart(...point(from));
      range.setEnd(...point(to));
      const copy = node.cloneNode(false) as HTMLElement;
      copy.append(range.cloneContents());
      return copy;
    };
    let offset = 0;
    while (offset < length) {
      let low = offset + 1,
        high = length;
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        if (height(wrap(part(offset, mid))) <= limit * 0.85) low = mid;
        else high = mid - 1;
      }
      // Prefer a word boundary, without dropping or duplicating a character.
      if (low < length) {
        const text = node.textContent!.slice(offset, low);
        const boundary = Math.max(text.lastIndexOf(' '), text.lastIndexOf('\n'));
        if (boundary > text.length * 0.7) low = offset + boundary + 1;
      }
      blocks.push({ node: wrap(part(offset, low)) });
      offset = low;
    }
  };
  for (const node of Array.from(source.childNodes)) {
    if (node.nodeType === 3) {
      if (node.textContent?.trim()) split(el(doc, 'p', undefined, node.textContent));
      continue;
    }
    if (node.nodeType !== 1) continue;
    const child = node as HTMLElement;
    if (child.matches('table')) {
      const rows = Array.from(child.querySelectorAll(':scope > tbody > tr, :scope > tfoot > tr'));
      const caption = child.querySelector(':scope > caption');
      if (rows.length && caption) {
        const label = el(doc, 'p');
        label.append(...Array.from(caption.cloneNode(true).childNodes));
        blocks.push({ node: wrap(label), keep: true });
      }
      for (const row of rows) {
        const table = child.cloneNode(false) as HTMLTableElement;
        for (const columns of child.querySelectorAll(':scope > colgroup'))
          table.append(columns.cloneNode(true));
        const head = child.querySelector(':scope > thead');
        if (head) table.append(head.cloneNode(true));
        const body = el(doc, 'tbody');
        body.append(row.cloneNode(true));
        table.append(body);
        blocks.push({ node: wrap(table) });
      }
      if (!rows.length) split(child);
    } else if (child.matches('ul, ol')) {
      Array.from(child.children).forEach((item, i) => {
        const list = child.cloneNode(false) as HTMLElement;
        if (child.tagName === 'OL')
          list.setAttribute('start', String(Number(child.getAttribute('start') || 1) + i));
        list.append(item.cloneNode(true));
        split(list);
      });
    } else split(child);
  }
  return blocks;
}

/** Authored-only paper play. Page references are resolved from measured scene starts, then the
 * complete layout is repeated until those starts agree. The fixed destination column prevents
 * changing digit widths from changing the line wrapping. No source scenario enters this function. */
export function paperPlayPages(
  doc: Doc,
  scenes: readonly PaperScene[],
  s: PageSettings
): PagedResult {
  if (!scenes.length) return { sheets: [], units: [], scenes: [] };
  const width = s.w - 2 * s.margin;
  const limit = bodyLimit(doc, s);
  const measure = measureArea(doc, width);
  measure.classList.add('paper-measure');
  let destinations = new Map(scenes.map((scene) => [scene.id, 1]));
  try {
    for (let pass = 0; pass < 4; pass++) {
      const blocks: Block[] = [];
      let unreachable = false;
      scenes.forEach((scene, index) => {
        const head = el(doc, 'div', 'paper-scene-head');
        head.dataset.paperScene = scene.id;
        if (scene.unreachable && !unreachable) {
          head.append(el(doc, 'p', 'paper-kicker', 'Scenes not connected to the start'));
          unreachable = true;
        }
        head.append(
          el(
            doc,
            'p',
            'paper-kicker',
            index === 0 && !scene.unreachable ? 'Start here' : `Scene ${index + 1}`
          ),
          el(doc, 'h1', undefined, scene.title)
        );
        blocks.push({
          node: head,
          breakBefore: index > 0,
          keep: true,
          unit: { label: `Scene ${index + 1}`, detail: scene.title },
        });
        for (const page of scene.pages) {
          if (page.slide) {
            const caption = el(doc, 'p', 'paper-slide-caption', page.slide);
            blocks.push({ node: caption, keep: true });
            const h = Math.min(width / s.ratio, limit * 0.55);
            blocks.push({
              node: stage(doc, measure, width, h, s.ratio, htmlNodes(doc, page.html), page.theme),
            });
          } else if (page.html) blocks.push(...paperProse(doc, page.html, measure, limit));
          if (page.mediaNote) blocks.push({ node: el(doc, 'p', 'paper-notice', page.mediaNote) });
          if (page.varies)
            blocks.push({
              node: el(
                doc,
                'p',
                'paper-notice',
                'Run-dependent text is omitted from this copy. Use the digital scenario to read it.'
              ),
            });
        }
        if (scene.terminal) {
          if (blocks.length) blocks.at(-1)!.keep = true;
          blocks.push({ node: el(doc, 'p', 'paper-ending', 'The end') });
        } else {
          blocks.push({
            node: el(doc, 'h2', 'paper-choice-heading', 'Choose what happens next'),
            keep: true,
          });
          for (const choice of scene.choices) {
            const row = el(doc, 'div', 'paper-choice');
            const label = el(doc, 'div', 'paper-choice-label');
            label.append(el(doc, 'span', undefined, choice.label));
            if (choice.condition) label.append(el(doc, 'small', undefined, choice.condition));
            const to = el(
              doc,
              'span',
              'paper-destination',
              choice.target
                ? `turn to page ${destinations.get(choice.target)}`
                : 'No connected scene'
            );
            if (choice.target) {
              row.dataset.paperTarget = choice.target;
              row.dataset.targetPage = String(destinations.get(choice.target));
            }
            row.append(label, to);
            blocks.push({ node: row });
          }
        }
      });
      const { pages, starts } = paginate(measure, blocks, limit);
      const next = new Map(scenes.map((scene, i) => [scene.id, (starts[i]?.page ?? 0) + 1]));
      if (scenes.every((scene) => next.get(scene.id) === destinations.get(scene.id))) {
        const sheets = assemble(doc, s, pages);
        const ranges = starts.map((x) => ({
          label: x.label,
          detail: x.detail,
          first: x.page,
          last: x.last,
        }));
        return { sheets, units: ranges, scenes: ranges };
      }
      destinations = next;
    }
    throw new Error('Paper page numbers did not settle. Try a different paper size.');
  } finally {
    measure.remove();
  }
}

/** Plain items from the authored scenario projection (one article per Scene or slide page). */
export function authoredItems(articles: readonly HTMLElement[]): PlainItem[] {
  return articles.map((article) => {
    if (!article.querySelector('h2, .location'))
      return {
        location: '',
        title: article.textContent?.trim().slice(0, 120) ?? '',
        body: () => [article.cloneNode(true)],
      };
    const location = article.querySelector('.location')?.textContent?.trim() ?? '';
    const title = article.querySelector('h2')?.textContent?.trim() ?? '';
    return {
      location,
      title,
      theme: article.dataset.slideTheme ?? null,
      body: () => {
        const copy = article.cloneNode(true) as HTMLElement;
        for (const x of copy.querySelectorAll(':scope > header, :scope > .location, :scope > h2'))
          x.remove();
        return Array.from(copy.childNodes);
      },
    };
  });
}
