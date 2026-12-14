import * as milestones from '@/lib/telemetry/milestones';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount, type Component } from 'svelte';
import { readFileSync } from 'node:fs';
import { parseAudienceInvite } from '@/lib/presentation/audience/codec';
import type {
  AudienceView,
  AudienceViewerSession,
  AudienceViewerState,
} from '@/lib/presentation/audience/types';
import AudienceViewer, { type AudienceViewerProps } from './AudienceViewer.svelte';

// Adapt Astro's diagnostic call shape to the actual Svelte runtime, retaining exact props.
const ViewerComponent = AudienceViewer as unknown as Component<AudienceViewerProps>;

vi.mock('qrcode', () => ({
  default: { toDataURL: vi.fn(async () => 'data:image/png;base64,c3ludGhldGlj') },
}));
const INVITE = parseAudienceInvite(
  `a1.${'A'.repeat(22)}.${'A'.repeat(22)}.${'A'.repeat(43)}.BA${'A'.repeat(85)}`
)!;
const handoff = window as Window & { __cynarioAudienceFragment?: unknown };
const mounted: Array<{ component: ReturnType<typeof mount>; target: HTMLElement }> = [];
const slide: Extract<AudienceView, { kind: 'slides' }> = {
  version: 1,
  kind: 'slides',
  sceneTitle: 'Current slide',
  bodyHtml: '<p>Current content</p>',
  theme: 'white',
  logicalWidthPx: 1200,
  logicalHeightPx: 800,
};
const decision: Extract<AudienceView, { kind: 'decision' }> = {
  version: 1,
  kind: 'decision',
  sceneTitle: 'Current Decision',
  bodyHtml: '<p>Current facts only.</p>',
  choices: [
    { label: 'A complete displayed label', availability: 'available' },
    { label: 'Another complete label', availability: 'unavailable' },
  ],
};

function fakeSession() {
  let listener: ((state: AudienceViewerState) => void) | undefined;
  const unsubscribe = vi.fn(() => {
    listener = undefined;
  });
  const session: AudienceViewerSession = {
    subscribe: vi.fn((callback) => {
      listener = callback;
      callback({ status: 'idle' });
      return unsubscribe;
    }),
    join: vi.fn(async () => {
      listener?.({ status: 'connecting' });
    }),
    dispose: vi.fn(async () => {}),
    getInvite: vi.fn(() => INVITE),
  };
  return { session, unsubscribe, emit: (state: AudienceViewerState) => listener?.(state) };
}
function render(
  options: {
    fragment?: unknown;
    omitHandoff?: boolean;
    buildDocument?: (view: Extract<AudienceView, { kind: 'slides' }>) => Promise<string>;
  } = {}
) {
  if (!options.omitHandoff) handoff.__cynarioAudienceFragment = options.fragment ?? `#${INVITE}`;
  const target = document.createElement('div');
  document.body.append(target);
  const fake = fakeSession();
  const createSession = vi.fn(() => fake.session);
  const buildDocument = vi.fn(
    options.buildDocument ?? (async () => '<!doctype html><p>Synthetic current view</p>')
  );
  const component = mount(ViewerComponent, {
    target,
    props: { services: { createSession, buildDocument } },
  });
  mounted.push({ component, target });
  flushSync();
  return { target, component, createSession, buildDocument, ...fake };
}
async function settle() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  flushSync();
}
function button(target: HTMLElement, label: string) {
  const found = [...target.querySelectorAll('button')].find(
    (b) => b.getAttribute('aria-label') === label || b.textContent?.trim() === label
  );
  if (!found) throw new Error(`Missing control ${label}`);
  return found;
}
afterEach(async () => {
  for (const item of mounted.splice(0)) {
    await unmount(item.component);
    item.target.remove();
  }
  delete handoff.__cynarioAudienceFragment;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Audience live announcements', () => {
  it('announces A to B to A and new views after history reaches its cap', async () => {
    const started = vi.spyOn(milestones, 'sessionStarted');
    const setup = render();
    await settle();
    const live = () => setup.target.querySelector('[data-live-view]')!;
    for (const [index, title] of ['A', 'B', 'A'].entries()) {
      setup.emit({ status: 'live', view: { ...decision, sceneTitle: title } });
      await settle();
      expect(live().textContent?.trim()).toBe(`Live view ${index + 1}: ${title}`);
    }
    expect(live().getAttribute('aria-live')).toBe('polite');
    for (let i = 0; i < 51; i += 1) {
      setup.emit({ status: 'live', view: { ...decision, sceneTitle: `Next ${i}` } });
      await settle();
    }
    expect(live().textContent?.trim()).toBe('Live view 54: Next 50');
    expect(started.mock.calls).toEqual([['audience']]);
  });

  it('keeps build updates silent and never interrupts someone looking back', async () => {
    const setup = render();
    await settle();
    setup.emit({ status: 'live', view: decision });
    await settle();
    setup.emit({ status: 'live', view: slide });
    await settle();
    const live = setup.target.querySelector('[data-live-view]')!;
    const announcement = live.textContent;
    setup.emit({ status: 'live', view: { ...slide, bodyHtml: `${slide.bodyHtml}<p>Build</p>` } });
    await settle();
    expect(live.textContent).toBe(announcement);
    button(setup.target, 'Earlier slide').click();
    await settle();
    const earlier = button(setup.target, 'Later slide');
    earlier.focus();
    setup.emit({ status: 'live', view: { ...decision, sceneTitle: 'New scene' } });
    await settle();
    expect(live.textContent?.trim()).toBe('');
    expect(document.activeElement).toBe(earlier);
    button(setup.target, 'Back to live').click();
    await settle();
    expect(live.textContent).toContain('New scene');
  });
});

describe('Audience invite entry', () => {
  it.each([undefined, '#invalid', '#'.repeat(513), { unexpected: true }])(
    'refuses missing or malformed memory handoff without opening transport (%s)',
    async (fragment) => {
      const setup = render(fragment === undefined ? { omitHandoff: true } : { fragment });
      await settle();
      expect(setup.createSession).not.toHaveBeenCalled();
      expect(setup.target.textContent).toContain('Open your participant link again');
      expect(handoff.__cynarioAudienceFragment).toBeUndefined();
    }
  );

  it('consumes and deletes the invite once and joins only once without a second consent click', async () => {
    const setup = render();
    await settle();
    expect(setup.createSession).toHaveBeenCalledWith({ invite: INVITE });
    expect(setup.session.join).toHaveBeenCalledTimes(1);
    expect(handoff.__cynarioAudienceFragment).toBeUndefined();
    window.dispatchEvent(new Event('pageshow'));
    await settle();
    expect(setup.session.join).toHaveBeenCalledTimes(1);
    const reload = render({ omitHandoff: true });
    await settle();
    expect(reload.createSession).not.toHaveBeenCalled();
  });

  it('disposes once on pagehide and does not rejoin through history restoration', async () => {
    const setup = render();
    await settle();
    setup.emit({ status: 'live', view: decision });
    await settle();
    window.dispatchEvent(new Event('pagehide'));
    window.dispatchEvent(new Event('pagehide'));
    await settle();
    expect(setup.session.dispose).toHaveBeenCalledTimes(1);
    expect(setup.unsubscribe).toHaveBeenCalledTimes(1);
    expect(setup.target.textContent).not.toContain('Current facts only');
    window.dispatchEvent(new Event('pageshow'));
    await settle();
    expect(setup.session.join).toHaveBeenCalledTimes(1);
  });
});

describe('Audience current-only renderer', () => {
  it.each<AudienceViewerState>([
    { status: 'stale' },
    { status: 'ended' },
    { status: 'error', reason: 'connection-failed' },
    { status: 'live', view: { version: 1, kind: 'unavailable', reason: 'pending' } },
  ])('blanks authored content on %j', async (next) => {
    const setup = render();
    await settle();
    setup.emit({ status: 'live', view: decision });
    await settle();
    expect(setup.target.textContent).toContain('Current facts only');
    setup.emit(next);
    await settle();
    expect(setup.target.textContent).not.toContain('Current facts only');
    expect(setup.target.textContent).not.toContain('A complete displayed label');
  });

  it.each<AudienceViewerState>([
    { status: 'ended' },
    { status: 'error', reason: 'connection-failed' },
  ])('hides reshare tools when the session ends or fails (%j)', async (next) => {
    const setup = render();
    await settle();
    setup.emit({ status: 'live', view: decision });
    await settle();
    button(setup.target, 'Share participant link').click();
    await settle();
    expect(setup.target.textContent).toContain('Copy link');
    setup.emit(next);
    await settle();
    expect(setup.target.textContent).not.toContain('Copy link');
    expect(setup.target.querySelector('img')).toBeNull();
  });

  it('does not revive content from a stale async slide document', async () => {
    let resolve!: (html: string) => void;
    const setup = render({
      buildDocument: () =>
        new Promise((r) => {
          resolve = r;
        }),
    });
    await settle();
    setup.emit({ status: 'live', view: slide });
    await settle();
    setup.emit({ status: 'stale' });
    await settle();
    resolve('<p>OLD DOCUMENT MUST NOT RETURN</p>');
    await settle();
    expect(setup.target.querySelector('iframe')).toBeNull();
    expect(setup.target.textContent).not.toContain('Current slide');
  });

  it('ignores an older document even when it completes after a newer slide', async () => {
    const resolvers: Array<(html: string) => void> = [];
    const setup = render({ buildDocument: () => new Promise((r) => resolvers.push(r)) });
    await settle();
    setup.emit({ status: 'live', view: slide });
    await settle();
    setup.emit({ status: 'live', view: { ...slide, sceneTitle: 'New confirmed slide' } });
    await settle();
    resolvers[1]('<p>NEW VIEW</p>');
    await settle();
    resolvers[0]('<p>OLD VIEW</p>');
    await settle();
    expect(setup.target.querySelector('iframe')?.srcdoc).toBe('<p>NEW VIEW</p>');
  });

  it('coalesces identical live proofs while document work is pending and preserves the settled iframe, scroll and focus', async () => {
    let resolve!: (html: string) => void;
    const setup = render({
      buildDocument: () =>
        new Promise((r) => {
          resolve = r;
        }),
    });
    await settle();
    setup.emit({ status: 'live', view: slide });
    await settle();
    setup.emit({ status: 'live', view: { ...slide } });
    await settle();
    expect(setup.buildDocument).toHaveBeenCalledTimes(1);
    resolve('<p>Stable current slide</p>');
    await settle();
    const frame = setup.target.querySelector('iframe')!;
    const scroll = setup.target.querySelector<HTMLElement>('[data-audience-scroll]')!;
    scroll.scrollTop = 93;
    scroll.scrollLeft = 47;
    frame.focus();
    expect(document.activeElement).toBe(frame);
    setup.emit({ status: 'live', view: { ...slide } });
    await settle();
    expect(setup.target.querySelector('iframe')).toBe(frame);
    expect(frame.srcdoc).toBe('<p>Stable current slide</p>');
    expect(scroll.scrollTop).toBe(93);
    expect(scroll.scrollLeft).toBe(47);
    expect(document.activeElement).toBe(frame);
    expect(setup.buildDocument).toHaveBeenCalledTimes(1);
  });

  it.each<Partial<typeof slide>>([
    { sceneTitle: 'Changed title' },
    { bodyHtml: '<p>Changed content</p>' },
    { theme: 'night' },
    { logicalWidthPx: 1000 },
    { logicalHeightPx: 700 },
  ])('rebuilds when any slide presentation field changes (%j)', async (change) => {
    const setup = render();
    await settle();
    setup.emit({ status: 'live', view: slide });
    await settle();
    setup.emit({ status: 'live', view: { ...slide, ...change } });
    await settle();
    expect(setup.buildDocument).toHaveBeenCalledTimes(2);
  });

  it.each<AudienceViewerState>([
    { status: 'stale' },
    { status: 'ended' },
    { status: 'error', reason: 'connection-failed' },
    { status: 'live', view: { version: 1, kind: 'unavailable', reason: 'pending' } },
  ])(
    'never coalesces through a blank state or revives its old async document (%j)',
    async (blank) => {
      const resolvers: Array<(html: string) => void> = [];
      const setup = render({
        buildDocument: () =>
          new Promise((r) => {
            resolvers.push(r);
          }),
      });
      await settle();
      setup.emit({ status: 'live', view: slide });
      await settle();
      setup.emit(blank);
      await settle();
      expect(setup.target.querySelector('iframe')).toBeNull();
      setup.emit({ status: 'live', view: { ...slide } });
      await settle();
      expect(setup.buildDocument).toHaveBeenCalledTimes(2);
      resolvers[0]('<p>OLD WORK</p>');
      await settle();
      expect(setup.target.querySelector('iframe')).toBeNull();
      resolvers[1]('<p>FRESH WORK</p>');
      await settle();
      expect(setup.target.querySelector('iframe')?.srcdoc).toBe('<p>FRESH WORK</p>');
    }
  );

  it('discloses content retention and network metadata without anonymity or recall promises', async () => {
    const setup = render();
    await settle();
    const warning = setup.target.querySelector<HTMLElement>('[data-audience-pilot]')!;
    expect(warning).not.toBeNull();
    expect(warning.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'Trusted-group pilot. Share only with people you trust; recipients can reshare the link. Anyone holding it could deliberately overwhelm browsers and interrupt the session.'
    );
    expect(warning.hidden).toBe(false);
    expect(warning.closest('[hidden], [aria-hidden="true"], details')).toBeNull();
    const reshare = button(setup.target, 'Share participant link');
    expect(
      warning.compareDocumentPosition(reshare) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(setup.target.querySelector('[role="dialog"]')).toBeNull();
    expect(setup.target.textContent).toContain('copy and retain what they see');
    expect(setup.target.textContent).toContain('cannot recall copies');
    expect(setup.target.textContent).toContain('may see connection metadata');
    expect(setup.target.textContent).toContain('not anonymous sharing');
  });

  it('preserves the exact fixed logical viewport while zooming only the outer iframe', async () => {
    const setup = render();
    await settle();
    setup.emit({ status: 'live', view: slide });
    await settle();
    await settle();
    const frame = setup.target.querySelector('iframe')!;
    expect(frame.width).toBe('1200');
    expect(frame.height).toBe('800');
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(frame.hasAttribute('tabindex')).toBe(false);
    expect(frame.tabIndex).toBe(0); // Native keyboard entry to the trusted inner scroll region.
    button(setup.target, 'Display').click();
    flushSync();
    button(setup.target, 'Zoom in').click();
    flushSync();
    expect(frame.style.transform).toBe('scale(1.1)');
    expect(frame.style.width).toBe('1200px');
    expect(frame.style.height).toBe('800px');
    expect(setup.session.join).toHaveBeenCalledTimes(1);
    expect(setup.buildDocument).toHaveBeenCalledTimes(1);
  });

  it('calculates Fit slide and Fit width from the local scroll viewport, not the facilitator canvas', async () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(200);
    const setup = render();
    await settle();
    setup.emit({ status: 'live', view: slide });
    await settle();
    await settle();
    const frame = setup.target.querySelector('iframe')!;
    expect(frame.style.transform).toBe('scale(0.25)');
    button(setup.target, 'Display').click();
    flushSync();
    button(setup.target, 'Fit width').click();
    flushSync();
    expect(frame.style.transform).toBe('scale(0.5)');
    expect(frame.width).toBe('1200');
    expect(frame.height).toBe('800');
    expect(setup.session.join).toHaveBeenCalledTimes(1);
  });

  it('renders full Decision labels as text and enlarges the reading column without gameplay/session traffic', async () => {
    const setup = render();
    await settle();
    setup.emit({ status: 'live', view: decision });
    await settle();
    const article = setup.target.querySelector('article')!;
    expect(article.querySelector('button, a, input')).toBeNull();
    expect(article.textContent).toContain('A complete displayed label');
    expect(article.textContent).toContain('Unavailable in Scenario');
    button(setup.target, 'Display').click();
    flushSync();
    expect(setup.target.textContent).not.toContain('Fit slide');
    button(setup.target, 'Enlarge text').click();
    flushSync();
    expect(article.style.fontSize).toBe('110%');
    expect(article.style.transform).toBe('');
    button(setup.target, 'Reset').click();
    flushSync();
    expect(article.style.fontSize).toBe('100%');
    expect(setup.session.join).toHaveBeenCalledTimes(1);
    expect(setup.buildDocument).not.toHaveBeenCalled();
  });

  it('declares independently scrollable slides, reflowing Decisions and scoped wide-content scrolling', () => {
    const source = readFileSync('src/components/presenter/AudienceViewer.svelte', 'utf8');
    expect(source).toContain('transform-origin: top left');
    expect(source).toContain('data-audience-scroll');
    expect(source).toMatch(/\.slide-viewport\s*\{[^}]*overflow:\s*auto/s);
    expect(source).toMatch(
      /\.decision-body :global\(pre\)[^}]*max-width:\s*100%[^}]*overflow:\s*auto/s
    );
    expect(source).toMatch(/min-height:\s*44px/);
    expect(source).toMatch(/\.look-back button\s*\{[^}]*min-width:\s*44px[^}]*min-height:\s*44px/s);
    expect(source).not.toMatch(
      /allow-same-origin|localStorage|sessionStorage|ScenarioPlayer|\.postMessage\(|console\./
    );
  });
});

describe('Audience look-back', () => {
  const second: typeof slide = { ...slide, sceneTitle: 'Second slide', bodyHtml: '<p>Second</p>' };
  const third: typeof slide = { ...slide, sceneTitle: 'Third slide', bodyHtml: '<p>Third</p>' };
  const docFor = async (view: { sceneTitle: string }) => `<p>DOC ${view.sceneTitle}</p>`;
  const caption = (target: HTMLElement) =>
    target.querySelector('[data-audience-look-back] [role="status"]')?.textContent?.trim();
  const frameDoc = (target: HTMLElement) => target.querySelector('iframe')?.srcdoc;
  async function seen(views: AudienceView[]) {
    const setup = render({ buildDocument: docFor });
    await settle();
    for (const view of views) {
      setup.emit({ status: 'live', view });
      await settle();
    }
    return setup;
  }

  it('appears only after a second view and keeps earlier slides out of the DOM while live', async () => {
    const setup = await seen([slide]);
    expect(setup.target.querySelector('[data-audience-look-back]')).toBeNull();
    setup.emit({ status: 'live', view: second });
    await settle();
    expect(setup.target.querySelector('[data-audience-look-back]')).not.toBeNull();
    expect(caption(setup.target)).toBe('Live, 2 seen');
    expect(frameDoc(setup.target)).toBe('<p>DOC Second slide</p>');
    expect(setup.target.innerHTML).not.toContain('DOC Current slide');
    expect(setup.target.textContent).not.toContain('Current slide');
  });

  it('steps Earlier into the first view and Later back to live', async () => {
    const setup = await seen([slide, second]);
    button(setup.target, 'Earlier slide').click();
    await settle();
    expect(caption(setup.target)).toBe('Looking back, slide 1 of 2 seen');
    expect(frameDoc(setup.target)).toBe('<p>DOC Current slide</p>');
    expect(setup.target.querySelector('iframe')?.title).toBe('Earlier slide: Current slide');
    expect(setup.target.querySelector('iframe')?.getAttribute('sandbox')).toBe('allow-scripts');
    expect(setup.buildDocument).toHaveBeenLastCalledWith(slide);
    expect(button(setup.target, 'Earlier slide').disabled).toBe(true);
    button(setup.target, 'Later slide').click();
    await settle();
    expect(caption(setup.target)).toBe('Live, 2 seen');
    expect(frameDoc(setup.target)).toBe('<p>DOC Second slide</p>');
    expect(setup.target.textContent).not.toContain('Back to live');
  });

  it('stays put when live moves on, cues it, and returns with Back to live', async () => {
    const setup = await seen([slide, second]);
    button(setup.target, 'Earlier slide').click();
    await settle();
    setup.emit({ status: 'live', view: third });
    await settle();
    expect(frameDoc(setup.target)).toBe('<p>DOC Current slide</p>');
    expect(setup.target.textContent).toContain('Live moved on');
    expect(caption(setup.target)).toBe('Looking back, slide 1 of 3 seen');
    button(setup.target, 'Back to live').click();
    await settle();
    expect(frameDoc(setup.target)).toBe('<p>DOC Third slide</p>');
    expect(setup.target.textContent).not.toContain('Live moved on');
    expect(document.activeElement).toBe(button(setup.target, 'Earlier slide'));
  });

  it('keeps the earlier view through a stale connection but still blanks live', async () => {
    const setup = await seen([slide, second]);
    button(setup.target, 'Earlier slide').click();
    await settle();
    setup.emit({ status: 'stale' });
    await settle();
    expect(frameDoc(setup.target)).toBe('<p>DOC Current slide</p>');
    button(setup.target, 'Back to live').click();
    await settle();
    expect(setup.target.querySelector('iframe')).toBeNull();
    expect(caption(setup.target)).toBe('Live, 2 seen');
    expect(setup.target.textContent).toContain('Keep this page open');
    expect(setup.target.textContent).not.toContain('not retained');
  });

  it.each<AudienceViewerState>([
    { status: 'ended' },
    { status: 'error', reason: 'connection-failed' },
  ])('wipes history and the earlier view when the session stops (%j)', async (next) => {
    const setup = await seen([slide, second]);
    button(setup.target, 'Earlier slide').click();
    await settle();
    setup.emit(next);
    await settle();
    expect(setup.target.querySelector('[data-audience-look-back]')).toBeNull();
    expect(setup.target.querySelector('iframe')).toBeNull();
    expect(setup.target.textContent).not.toContain('Current slide');
  });

  it('shows an earlier Decision as labels only, with no session traffic', async () => {
    const setup = await seen([decision, second]);
    button(setup.target, 'Earlier slide').click();
    await settle();
    expect(caption(setup.target)).toBe('Looking back, view 1 of 2 seen');
    const region = setup.target.querySelector(
      '[aria-label="Earlier Decision, independently scrollable"]'
    )!;
    expect(region.textContent).toContain('A complete displayed label');
    expect(region.querySelector('button, a, input')).toBeNull();
    expect(setup.session.join).toHaveBeenCalledTimes(1);
    expect(setup.session.dispose).not.toHaveBeenCalled();
  });

  it('answers ArrowLeft, ArrowRight and Escape from the page but not inside the slide region', async () => {
    const setup = await seen([slide, second]);
    const press = (key: string, target: EventTarget = document.body) => {
      target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      flushSync();
    };
    press('ArrowLeft', setup.target.querySelector('[data-audience-scroll]')!);
    await settle();
    expect(caption(setup.target)).toBe('Live, 2 seen');
    press('ArrowLeft');
    await settle();
    expect(caption(setup.target)).toBe('Looking back, slide 1 of 2 seen');
    press('ArrowRight');
    await settle();
    expect(caption(setup.target)).toBe('Live, 2 seen');
    press('ArrowLeft');
    await settle();
    press('Escape');
    await settle();
    expect(caption(setup.target)).toBe('Live, 2 seen');
    expect(frameDoc(setup.target)).toBe('<p>DOC Second slide</p>');
  });

  it('keeps one history across Slides, Decision and unavailable Scenes without rejoining', async () => {
    const setup = await seen([
      slide,
      decision,
      { version: 1, kind: 'unavailable', reason: 'unsupported' },
      second,
    ]);
    expect(caption(setup.target)).toBe('Live, 3 seen');
    button(setup.target, 'Earlier slide').click();
    await settle();
    expect(caption(setup.target)).toBe('Looking back, view 2 of 3 seen');
    button(setup.target, 'Earlier slide').click();
    await settle();
    expect(caption(setup.target)).toBe('Looking back, slide 1 of 3 seen');
    expect(frameDoc(setup.target)).toBe('<p>DOC Current slide</p>');
    expect(setup.createSession).toHaveBeenCalledTimes(1);
    expect(setup.session.join).toHaveBeenCalledTimes(1);
    expect(setup.session.dispose).not.toHaveBeenCalled();
  });

  it('fades earlier Decision choices and says the taken choice is not received', async () => {
    const setup = await seen([decision, second]);
    button(setup.target, 'Earlier slide').click();
    await settle();
    const list = setup.target.querySelector('.decision-choices')!;
    expect(list.classList.contains('past')).toBe(true);
    expect(setup.target.textContent).toContain('does not receive which choice was taken');
    expect(setup.target.textContent).not.toContain('Chosen');
    button(setup.target, 'Back to live').click();
    await settle();
    setup.emit({ status: 'live', view: decision });
    await settle();
    expect(setup.target.querySelector('.decision-choices')!.classList.contains('past')).toBe(false);
  });

  it('keeps the look-back control quiet: borderless steps, muted text, one link back', () => {
    const source = readFileSync('src/components/presenter/AudienceViewer.svelte', 'utf8');
    expect(source).toMatch(
      /\.look-back button\s*\{[^}]*border:\s*0[^}]*background:\s*transparent/s
    );
    expect(source).toMatch(/\.look-back\s*\{[^}]*color:\s*rgb\(var\(--fg-muted\)\)/s);
  });

  it('shows past slides fully built and never stores history outside memory', () => {
    const source = readFileSync('src/components/presenter/AudienceViewer.svelte', 'utf8');
    const module = readFileSync('src/lib/presentation/audience/lookBack.ts', 'utf8');
    for (const text of [source, module])
      expect(text).not.toMatch(
        /localStorage|sessionStorage|indexedDB|history\.(push|replace)State/
      );
    expect(source).not.toMatch(/[–—·•]/);
  });
});
