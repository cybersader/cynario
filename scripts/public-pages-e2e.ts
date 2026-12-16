import { checkHeroStory, checkHeroPlayback } from './check-hero-story';
import assert from 'node:assert/strict';
import { checkHomeRelease } from './check-home-release';
import { checkPhoneMenu } from './check-phone-menu';
import { chromium, type Browser, type Page } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';
import { isIgnoredConsole, isIgnoredResource } from '../src/lib/testing/mobileSmoke.ts';

const PORT = 4403;
const harness = createDevServerHarness({ port: PORT });
const BASE_URL = harness.baseUrl;
const VIEWPORTS = [
  { width: 1280, height: 900 },
  { width: 900, height: 900 },
  { width: 768, height: 900 },
  { width: 390, height: 844 },
  { width: 375, height: 812 },
] as const;
const SLUGS = [
  'tabletop',
  'security-drills',
  'onboarding',
  'teaching',
  'compliance',
  'demos',
  'support',
  'safety',
  'games',
  'gamified-learning',
] as const;
const PLAYABLE = new Set(['security-drills', 'gamified-learning']);
const ROUTE_AVAILABILITY: Record<(typeof SLUGS)[number], string> = {
  tabletop: 'buildable-now',
  'security-drills': 'playable-starter',
  onboarding: 'buildable-now',
  teaching: 'buildable-now',
  compliance: 'buildable-now',
  demos: 'buildable-now',
  support: 'buildable-now',
  safety: 'buildable-now',
  games: 'buildable-now',
  'gamified-learning': 'playable-starter',
};
const TITLES: Record<(typeof SLUGS)[number], string> = {
  tabletop: 'Tabletop exercises',
  'security-drills': 'Security drills',
  onboarding: 'Onboarding',
  teaching: 'Teaching & courses',
  compliance: 'Compliance & policy',
  demos: 'Demos & guided walkthroughs',
  support: 'Support playbooks',
  safety: 'Safety & field drills',
  games: 'Games & interactive stories',
  'gamified-learning': 'Scored learning',
};

function attachFailureCapture(page: Page): string[] {
  const failures: string[] = [];
  page.on('pageerror', (error) => failures.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (text.includes('Failed to load resource')) return;
    if (!isIgnoredConsole(text)) failures.push(`console: ${text}`);
  });
  page.on('response', (response) => {
    if (response.status() >= 400 && !isIgnoredResource(response.url())) {
      failures.push(`HTTP ${response.status()} ${response.url()}`);
    }
  });
  page.on('requestfailed', (request) => {
    if (!isIgnoredResource(request.url())) {
      failures.push(`requestfailed: ${request.failure()?.errorText ?? 'unknown'} ${request.url()}`);
    }
  });
  return failures;
}

async function goto(page: Page, path: string): Promise<void> {
  await page.goto(`${BASE_URL}${path}`, { waitUntil: 'networkidle', timeout: 45_000 });
}

async function assertNoOverflow(page: Page, label: string): Promise<void> {
  const dimensions = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
    bodyScrollWidth: document.body.scrollWidth,
  }));
  assert.ok(
    dimensions.scrollWidth <= dimensions.clientWidth + 1 &&
      dimensions.bodyScrollWidth <= dimensions.clientWidth + 1,
    `${label} must not scroll horizontally: ${JSON.stringify(dimensions)}`
  );
}

async function assertHeaderClearsContent(page: Page, label: string): Promise<void> {
  const geometry = await page.evaluate(() => {
    const header = document.querySelector('header');
    const heading = document.querySelector('h1');
    if (!header || !heading) return null;
    return {
      headerBottom: header.getBoundingClientRect().bottom,
      headingTop: heading.getBoundingClientRect().top,
    };
  });
  assert.ok(geometry, `${label} needs a header and H1`);
  assert.ok(
    geometry!.headingTop >= geometry!.headerBottom,
    `${label} sticky header overlaps H1: ${JSON.stringify(geometry)}`
  );
}

type CssColor = [red: number, green: number, blue: number, alpha: number];

function parseCssColor(value: string): CssColor {
  const channels = value.match(/[\d.]+/g)?.map(Number) ?? [];
  assert.ok(channels.length >= 3, `Expected a computed RGB color, received ${value}`);
  return [channels[0], channels[1], channels[2], channels[3] ?? 1];
}

function compositeColor(foreground: CssColor, background: CssColor): CssColor {
  const alpha = foreground[3] + background[3] * (1 - foreground[3]);
  if (alpha === 0) return [0, 0, 0, 0];
  return [
    (foreground[0] * foreground[3] + background[0] * background[3] * (1 - foreground[3])) / alpha,
    (foreground[1] * foreground[3] + background[1] * background[3] * (1 - foreground[3])) / alpha,
    (foreground[2] * foreground[3] + background[2] * background[3] * (1 - foreground[3])) / alpha,
    alpha,
  ];
}

function relativeLuminance(color: CssColor): number {
  const [red, green, blue] = color.slice(0, 3).map((channel) => {
    const normalized = channel / 255;
    return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  });
  return red * 0.2126 + green * 0.7152 + blue * 0.0722;
}

function contrastRatio(foreground: string, background: string): number {
  const foregroundLuminance = relativeLuminance(parseCssColor(foreground));
  const backgroundLuminance = relativeLuminance(parseCssColor(background));
  const lighter = Math.max(foregroundLuminance, backgroundLuminance);
  const darker = Math.min(foregroundLuminance, backgroundLuminance);
  return (lighter + 0.05) / (darker + 0.05);
}

async function assertAvailabilityContrast(page: Page, label: string): Promise<void> {
  const samples = await page.locator('[data-availability]').evaluateAll((elements) => {
    const bodyBackground = getComputedStyle(document.body).backgroundColor;
    return elements.map((element) => {
      const style = getComputedStyle(element);
      return {
        kind: element.getAttribute('data-availability'),
        foreground: style.color,
        background: style.backgroundColor,
        bodyBackground,
      };
    });
  });
  assert.ok(samples.length > 0, `${label} needs availability labels`);
  for (const sample of samples) {
    const effectiveBackground = compositeColor(
      parseCssColor(sample.background),
      parseCssColor(sample.bodyBackground)
    );
    const ratio = contrastRatio(
      sample.foreground,
      `rgb(${effectiveBackground[0]}, ${effectiveBackground[1]}, ${effectiveBackground[2]})`
    );
    assert.ok(
      ratio >= 4.5,
      `${label} ${sample.kind} label contrast must be at least 4.5:1; received ${ratio.toFixed(2)}:1`
    );
  }
}

async function assertReadableTheme(
  page: Page,
  theme: 'light' | 'dark',
  label: string
): Promise<void> {
  await page.evaluate((value) => {
    localStorage.setItem('cynario_theme', value);
  }, theme);
  await page.reload({ waitUntil: 'networkidle' });
  await page.evaluate(() => {
    history.scrollRestoration = 'manual';
    window.scrollTo(0, 0);
  });
  await page.waitForFunction(() => window.scrollX === 0 && window.scrollY === 0);
  const result = await page.evaluate(() => {
    const target =
      document.querySelector('main p.text-fg-muted') ?? document.querySelector('main p');
    const card = document.querySelector(
      '[data-use-case-card], [data-about-thesis], [data-use-case-fit] section'
    );
    if (!target || !card) return null;
    const targetStyle = getComputedStyle(target);
    const bodyStyle = getComputedStyle(document.body);
    const cardStyle = getComputedStyle(card);
    const borders = [
      [cardStyle.borderTopWidth, cardStyle.borderTopColor],
      [cardStyle.borderRightWidth, cardStyle.borderRightColor],
      [cardStyle.borderBottomWidth, cardStyle.borderBottomColor],
      [cardStyle.borderLeftWidth, cardStyle.borderLeftColor],
    ];
    return {
      foreground: targetStyle.color,
      background: bodyStyle.backgroundColor,
      borderVisible: borders.some(
        ([width, color]) => width !== '0px' && color !== 'rgba(0, 0, 0, 0)'
      ),
      darkClass: document.documentElement.classList.contains('dark'),
    };
  });
  assert.ok(result, `${label} needs readable text and a bounded surface`);
  const ratio = contrastRatio(result!.foreground, result!.background);
  assert.ok(
    ratio >= 4.5,
    `${label} substantive text contrast must be at least 4.5:1; received ${ratio.toFixed(2)}:1`
  );
  assert.equal(result!.borderVisible, true, `${label} boundaries must remain visible`);
  assert.equal(result!.darkClass, theme === 'dark', `${label} must apply ${theme} theme`);
  await assertNoOverflow(page, label);
  await assertHeaderClearsContent(page, label);
}

async function assertFocusVisible(page: Page, selector: string, label: string): Promise<void> {
  const target = page.locator(selector).first();
  await target.waitFor({ state: 'visible' });
  await target.focus();
  const focus = await target.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      matches: element.matches(':focus-visible'),
      outline: style.outlineStyle,
      shadow: style.boxShadow,
    };
  });
  assert.ok(focus.matches, `${label} must match :focus-visible`);
  assert.ok(
    focus.outline !== 'none' || focus.shadow !== 'none',
    `${label} must show an outline or ring: ${JSON.stringify(focus)}`
  );
}

async function assertMinTarget(page: Page, selector: string, label: string): Promise<void> {
  const targets = page.locator(selector);
  const count = await targets.count();
  assert.ok(count > 0, `${label} needs at least one target`);
  for (let index = 0; index < count; index += 1) {
    const target = targets.nth(index);
    if (!(await target.isVisible())) continue;
    const box = await target.boundingBox();
    assert.ok(
      box && box.height >= 43.5 && box.width >= 43.5,
      `${label} target ${index} must be at least 44px: ${JSON.stringify(box)}`
    );
  }
}

async function assertPublicNavigationTargets(page: Page, label: string): Promise<void> {
  await assertMinTarget(
    page,
    'header a[href], header button, header summary',
    `${label} sticky navigation`
  );
}

async function assertRouteExists(page: Page, path: string, label: string): Promise<void> {
  const response = await page.request.get(`${BASE_URL}${path}`);
  assert.equal(response.status(), 200, `${label} must resolve at ${path}`);
}

async function assertAboutMotifStatic(page: Page): Promise<void> {
  const result = await page.locator('[data-about-motif]').evaluate((element) => ({
    animations: element.getAnimations({ subtree: true }).length,
    animatedDescendants: [...element.querySelectorAll('*')].filter(
      (candidate) => getComputedStyle(candidate).animationName !== 'none'
    ).length,
  }));
  assert.deepEqual(result, { animations: 0, animatedDescendants: 0 });
}

async function assertReducedMotionWalkthroughStatic(page: Page): Promise<void> {
  const stage = page.locator('.wt-stage');
  await stage.scrollIntoViewIfNeeded();
  // The client:visible island renders its static closing frame on mount, after the stage is visible.
  await page.locator('astro-island:not([ssr]) .wt-stage').waitFor({ state: 'visible' });
  const before = await stage.innerHTML();
  await page.waitForTimeout(250);
  const after = await stage.innerHTML();
  assert.equal(after, before, 'Homepage walkthrough must freeze under reduced motion');
}

async function verifyAbout(page: Page, mobile: boolean): Promise<void> {
  await goto(page, '/about');
  const header = page.locator('[data-site-header]');
  assert.equal(await header.getAttribute('data-home-nav'), null);
  assert.notEqual(
    await header.evaluate((element) => getComputedStyle(element).backgroundColor),
    'rgba(0, 0, 0, 0)'
  );
  await page
    .getByRole('heading', {
      level: 1,
      name: 'Learning through choices, consequences, and another try.',
    })
    .waitFor();
  assert.equal(await page.getByRole('heading', { level: 1 }).count(), 1, 'About needs one H1');
  const thesisIndex = await page.locator('[data-about-thesis]').evaluate((element) => {
    const all = [...document.querySelectorAll('[data-about-thesis], [data-about-origin]')];
    return all.indexOf(element);
  });
  const originIndex = await page.locator('[data-about-origin]').evaluate((element) => {
    const all = [...document.querySelectorAll('[data-about-thesis], [data-about-origin]')];
    return all.indexOf(element);
  });
  assert.ok(thesisIndex < originIndex, 'About thesis must precede the college prototype');
  assert.equal(await page.locator('text=PageStub').count(), 0);
  assert.equal(await page.locator('[data-about-loop] ol > li').count(), 6);
  assert.equal(
    await page.locator('[data-about-action="marketplace"]').getAttribute('href'),
    '/marketplace'
  );
  assert.equal(
    await page.locator('[data-about-action="builder"]').getAttribute('href'),
    '/builder'
  );
  await assertRouteExists(page, '/use-cases', 'About primary CTA');
  await assertRouteExists(page, '/builder', 'About secondary CTA');
  await assertAboutMotifStatic(page);
  await assertNoOverflow(page, 'About');
  await assertHeaderClearsContent(page, 'About');
  await assertFocusVisible(page, '[data-about-action="marketplace"]', 'About primary CTA');
  if (mobile) {
    await assertMinTarget(page, '[data-about-cta] a', 'About CTAs');
    await assertPublicNavigationTargets(page, 'About');
  }
}

async function assertHomeRowText(page: Page): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const rows = await page.locator('[data-use-case-card="home"]').evaluateAll((cards) =>
    cards.map((card) => {
      card.scrollIntoView({ block: 'center', behavior: 'instant' });
      const box = card.getBoundingClientRect();
      const innerTop = box.top + parseFloat(getComputedStyle(card).borderTopWidth);
      // Range measures the rendered lines rather than the padded 44px link boxes.
      function textRects(element: Element) {
        const text = [...element.childNodes].find(
          (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim()
        );
        if (!text) throw new Error(`Missing visible text in ${element.outerHTML}`);
        const range = document.createRange();
        range.selectNodeContents(text);
        return [...range.getClientRects()];
      }
      const title = textRects(card.querySelector('h3 > span')!);
      const example = textRects(
        card.querySelector('[data-home-case-starter] span') ?? card.querySelector('h3 + p')!
      );
      function hit(rect: DOMRect) {
        return document
          .elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
          ?.closest('a');
      }
      const detail = card.querySelector('[data-home-case-detail]');
      const starter = card.querySelector('[data-home-case-starter]');
      return {
        slug: card.getAttribute('data-use-case-slug'),
        top: title[0].top - innerTop,
        bottom: box.bottom - example[example.length - 1].bottom,
        exampleTop: example[0].top - innerTop,
        lines: `${title.length}/${example.length}`,
        titleHitsDetail: title.every((rect) => hit(rect) === detail),
        exampleHitsDestination: example.every((rect) => hit(rect) === (starter ?? detail)),
      };
    })
  );
  for (const row of rows) {
    assert.ok(
      Math.abs(row.top - row.bottom) <= 3,
      `Unbalanced text padding: ${JSON.stringify(row)}`
    );
    assert.ok(
      row.titleHitsDetail && row.exampleHitsDestination,
      `Wrong link under ${row.slug} text`
    );
  }
  for (const [left, right] of [
    ['tabletop', 'security-drills'],
    ['games', 'gamified-learning'],
  ]) {
    const a = rows.find((row) => row.slug === left)!;
    const b = rows.find((row) => row.slug === right)!;
    if (a.lines === b.lines) {
      assert.ok(
        Math.abs(a.top - b.top) <= 1 && Math.abs(a.exampleTop - b.exampleTop) <= 1,
        `${left} and ${right} must align both text lines`
      );
    }
  }
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
}

async function verifyHome(page: Page, mobile: boolean): Promise<void> {
  await goto(page, '/');
  await checkHomeRelease(page);
  const h1 = page.getByRole('heading', { level: 1 });
  assert.equal(await h1.count(), 1, 'Homepage needs one H1');
  assert.equal(
    (await h1.innerText()).replace(/\s+/g, ' ').trim(),
    'Choose-your-own-adventure learning.'
  );
  await page
    .getByText('The free, private, all-in-one platform for branching scenarios.', { exact: true })
    .waitFor();
  assert.equal(
    await page.locator('[data-home-hero-action="marketplace"]').getAttribute('href'),
    '/marketplace'
  );
  assert.equal(
    await page.locator('[data-home-hero-action="builder"]').getAttribute('href'),
    '/builder'
  );
  await page.getByRole('link', { name: 'Browse marketplace', exact: true }).waitFor();
  assert.equal(await page.getByText("Don't start from scratch", { exact: true }).count(), 0);
  assert.equal(await page.getByText('Remixing is one click.', { exact: true }).count(), 0);
  const freeBand = page.getByRole('region', { name: 'Free and open source forever.', exact: true });
  assert.equal(await freeBand.getByRole('listitem').count(), 3);
  assert.equal(
    await freeBand
      .getByRole('link', { name: 'Open source Apache 2.0 license' })
      .getAttribute('href'),
    'https://github.com/cybersader/cynario'
  );
  assert.ok(
    await page
      .locator('.home-hero + [aria-labelledby="free-heading"] + [data-home-walkthrough] .wt-stage')
      .count(),
    'Keep the free and open source band between the hero and the walkthrough'
  );
  const tour = page.getByRole('region', { name: 'Feature tour', exact: true });
  await tour.locator('.wt-stage').waitFor();
  assert.equal(await tour.locator('h2').count(), 0);
  await page.getByRole('heading', { name: 'Ways to use Cynario', exact: true }).waitFor();
  assert.equal(await page.locator('[data-home-use-cases] [data-use-case-card="home"]').count(), 10);
  for (const slug of SLUGS) {
    const row = page.locator(`[data-home-use-cases] [data-use-case-slug="${slug}"]`);
    assert.equal(await row.count(), 1, `Homepage must link ${slug} exactly once`);
    assert.equal(
      await row.locator('[data-home-case-detail]').getAttribute('href'),
      `/use-cases/${slug}`
    );
    assert.equal(await row.locator('[data-home-case-starter]').count(), Number(PLAYABLE.has(slug)));
    if (PLAYABLE.has(slug)) {
      const example = row.getByRole('link', { name: /^Marketplace:/ });
      const title = (await example.innerText()).trim();
      assert.equal(await example.getAttribute('aria-label'), `Marketplace: ${title}`);
      assert.equal(await example.locator('svg[aria-hidden="true"]').count(), 1);
    }
    assert.doesNotMatch(await row.innerText(), /Buildable now|Playable starter|Scenario idea/);
  }
  await assertNoOverflow(page, 'Homepage');
  await assertHeaderClearsContent(page, 'Homepage');

  const header = page.locator('[data-site-header]');
  const navStyles = () =>
    header.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        background: style.backgroundColor,
        border: style.borderBottomColor,
        height: element.getBoundingClientRect().height,
        y: element.getBoundingClientRect().y,
        animations: element.getAnimations().length,
      };
    });
  await header.getByText('Beta', { exact: true }).waitFor();
  assert.equal(await header.getByText('alpha', { exact: false }).count(), 0);
  const overlay = await navStyles();
  assert.equal(overlay.background, 'rgba(0, 0, 0, 0)');
  assert.equal(overlay.border, 'rgba(0, 0, 0, 0)');
  await page.evaluate(() => window.scrollTo({ top: 200, behavior: 'instant' }));
  await page.locator('[data-home-nav="solid"]').waitFor();
  const solid = await navStyles();
  assert.notEqual(solid.background, overlay.background);
  assert.notEqual(solid.border, overlay.border);
  assert.deepEqual([solid.height, solid.y, solid.animations], [overlay.height, 0, 0]);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.locator('[data-home-nav="overlay"]').waitFor();

  await assertHomeRowText(page);
  const viewport = page.viewportSize();
  if (viewport?.width === 375) {
    // Exercise both a wrapped title and a wrapped playable example at phone width.
    await page.setViewportSize({ ...viewport, width: 320 });
    await assertHomeRowText(page);
    await checkHeroStory(page);
    await assertNoOverflow(page, 'Homepage at 320px');
    await page.setViewportSize({ ...viewport, width: 390 });
    await checkHeroStory(page);
    await page.setViewportSize(viewport);
  }
  await assertFocusVisible(page, '[data-home-hero-action="marketplace"]', 'Homepage primary CTA');
  await assertFocusVisible(page, '[data-home-hero-action="builder"]', 'Homepage builder CTA');
  await assertFocusVisible(page, '[data-home-case-detail]', 'Homepage use-case detail');
  await assertFocusVisible(page, '[data-home-case-starter]', 'Homepage use-case example');
  if (mobile) {
    await assertMinTarget(page, '[data-home-hero-action]', 'Homepage hero actions');
    await assertMinTarget(page, '[data-home-use-cases] a', 'Homepage use-case links');
    await assertPublicNavigationTargets(page, 'Homepage');
  }

  assert.equal(
    await page.getByRole('heading', { name: 'Draw your first scenario in a minute.' }).count(),
    0
  );
  const involvement = page.getByRole('region', { name: 'Get involved' });
  assert.equal(
    await involvement.getByRole('link', { name: 'roadmap' }).getAttribute('href'),
    '/roadmap'
  );
  for (const label of ['Request a feature', 'Report a bug', 'Ask a question or share an idea']) {
    const action = involvement.getByRole('link', { name: label });
    const expected =
      label === 'Ask a question or share an idea'
        ? 'https://github.com/cybersader/cynario/discussions'
        : await page.locator('footer').getByRole('link', { name: label }).getAttribute('href');
    assert.equal(await action.getAttribute('href'), expected);
    assert.equal(await action.getAttribute('target'), '_blank');
    assert.ok((await action.getAttribute('rel'))?.split(' ').includes('noopener'));
  }
  if (mobile)
    await assertMinTarget(
      page,
      '[aria-labelledby="involvement-heading"] a[target="_blank"]',
      'Homepage feedback links'
    );

  if (mobile) await assertMinTarget(page, 'footer a, footer button', 'Footer navigation');
  await page.locator('footer').getByRole('button', { name: 'Send feedback' }).click();
  const feedback = page.getByRole('dialog', { name: 'Send feedback' });
  // Check rendered styles: the right markup alone cannot catch missing component CSS.
  const layout = await feedback.evaluate((dialog) => {
    const color = (pressed: boolean) =>
      getComputedStyle(dialog.querySelector(`[aria-pressed="${pressed}"]`)!).backgroundColor;
    const fields = [...dialog.querySelectorAll('textarea, input[type="email"]')];
    return {
      fields: fields.map((field) => field.clientWidth >= field.parentElement!.clientWidth - 2),
      highlighted: color(true) !== color(false),
      fits: dialog.scrollWidth <= dialog.clientWidth,
    };
  });
  assert.deepEqual(layout, { fields: [true, true], highlighted: true, fits: true });
  await assertMinTarget(
    page,
    'dialog[aria-labelledby="feedback-title"] button',
    'Feedback controls'
  );
  await page.keyboard.press('Escape');
  await feedback.waitFor({ state: 'hidden' });

  const libraryLink = page.getByRole('link', { name: 'View all scenarios', exact: true });
  assert.equal(await libraryLink.getAttribute('href'), '/scenarios');
  assert.equal(await libraryLink.locator('svg[aria-hidden="true"]').count(), 1);
  const librarySelector = 'a[aria-label="View all scenarios"]';
  await assertFocusVisible(page, librarySelector, 'Homepage library link');
  if (mobile) {
    await assertMinTarget(page, librarySelector, 'Homepage library link');
  } else {
    await libraryLink.hover();
    assert.equal(
      await libraryLink.evaluate((el) => getComputedStyle(el).textDecorationLine),
      'none'
    );
  }

  await checkHeroStory(page);
  const ai = page.getByRole('region', { name: 'Use your own AI' });
  assert.equal(
    await ai.getByRole('link', { name: 'Get the instructions' }).getAttribute('href'),
    '/create/with-ai'
  );
  await ai.getByText(/Cynario never sends your scenarios to an AI/).waitFor();
  const demo = ai.locator('[data-ai-walkthrough]');
  const frames = demo.locator('[data-ai-frame]');
  assert.equal(await demo.locator('[aria-live="polite"]').count(), 1);
  const visibleScene = async (index: number) => {
    const scene = frames.nth(index).locator('.window');
    if (index === 0) await scene.getByText('Copied', { exact: true }).waitFor();
    if (index === 1) {
      await scene.getByText('Cynario instructions').waitFor();
      await scene
        .getByText('Make an onboarding scenario about a new hire’s first customer call.')
        .waitFor();
    }
    if (index === 2) {
      assert.match(await scene.locator('code').innerText(), /"cynario": "2\.0"/);
      await scene.getByText('first-customer-call.cynario').waitFor();
      await scene.getByText('Saved', { exact: true }).waitFor();
    }
    if (index === 3) {
      await scene.getByText('first-customer-call.cynario').waitFor();
      await scene.getByText('Checked: no problems found').waitFor();
      await scene.getByText('First customer call', { exact: true }).waitFor();
      for (const label of ['Play', 'Edit']) await scene.getByText(label, { exact: true }).waitFor();
    }
  };
  if (await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)) {
    assert.equal(await frames.filter({ visible: true }).count(), 4);
    assert.equal(await demo.locator('button:visible').count(), 0);
    for (let i = 0; i < 4; i++) await visibleScene(i);
    assert.equal(
      await demo.evaluate((element) => element.getAnimations({ subtree: true }).length),
      0
    );
  } else {
    await demo.scrollIntoViewIfNeeded();
    const pause = demo.getByRole('button', { name: 'Pause walkthrough' });
    if (page.viewportSize()?.width === 1280) {
      await demo.locator('[data-ai-step="1"][aria-pressed="true"]').waitFor({ timeout: 6500 });
    }
    await pause.press('Enter');
    const resume = demo.getByRole('button', { name: 'Resume walkthrough' });
    await resume.waitFor();
    const before = await demo
      .locator('[data-ai-step][aria-pressed="true"]')
      .getAttribute('data-ai-step');
    if (page.viewportSize()?.width === 1280) {
      const progress = demo.locator('[aria-pressed="true"] [data-ai-progress]');
      const fill = () => progress.evaluate((bar) => getComputedStyle(bar).transform);
      await page.waitForFunction(
        () =>
          document.querySelector('[aria-pressed="true"] [data-ai-progress]')?.getAnimations()[0]
            ?.playState === 'paused'
      );
      const pausedFill = await fill();
      await page.waitForTimeout(3700);
      assert.equal(await fill(), pausedFill, 'The progress line must freeze with the scene');
      assert.equal(
        await demo.locator('[data-ai-step][aria-pressed="true"]').getAttribute('data-ai-step'),
        before
      );
    }
    if (mobile) await assertMinTarget(page, '[data-ai-walkthrough] button', 'Homepage AI controls');
    const sectionHeight = await ai.evaluate((el) => el.getBoundingClientRect().height);
    for (const [index, name] of [
      'Copy the instructions',
      'Paste them and describe your idea',
      'Save the file it writes',
      'Import it and play',
    ].entries()) {
      const step = demo.getByRole('button', { name, exact: true });
      await step.press('Enter');
      assert.equal(await step.getAttribute('aria-pressed'), 'true');
      assert.equal(await frames.filter({ visible: true }).count(), 1);
      assert.ok(await frames.nth(index).isVisible());
      await visibleScene(index);
      assert.equal(await ai.evaluate((el) => el.getBoundingClientRect().height), sectionHeight);
    }
    await demo.getByRole('button', { name: 'Replay walkthrough' }).press('Enter');
    await pause.waitFor();
    assert.equal(await demo.locator('[data-ai-step="0"]').getAttribute('aria-pressed'), 'true');
  }
}

async function verifyHub(page: Page, mobile: boolean): Promise<void> {
  await goto(page, '/use-cases');
  await page.getByRole('heading', { level: 1 }).waitFor();
  assert.equal(await page.locator('[data-use-case-grid] [data-use-case-card="hub"]').count(), 10);
  assert.equal(
    await page.locator('[data-use-case-grid] [data-use-case-slug="tabletop"]').count(),
    1
  );
  assert.equal(
    await page.locator('[data-use-case-grid] [data-use-case-slug="tabletop"]').getAttribute('href'),
    '/use-cases/tabletop'
  );
  for (const slug of SLUGS) {
    const card = page.locator(`[data-use-case-grid] [data-use-case-slug="${slug}"]`);
    assert.equal(await card.count(), 1, `Use-case hub must link ${slug} exactly once`);
    assert.equal(await card.getAttribute('href'), `/use-cases/${slug}`);
  }
  assert.ok((await page.getByText('Playable starter', { exact: true }).count()) >= 2);
  assert.ok((await page.getByText('Buildable now', { exact: true }).count()) >= 1);
  assert.equal(await page.getByText('Browse examples', { exact: true }).count(), 0);
  await assertNoOverflow(page, 'Use-case hub');
  await assertHeaderClearsContent(page, 'Use-case hub');
  await assertFocusVisible(page, '[data-use-case-lead-link]', 'Use-case hub lead action');
  if (mobile) {
    await assertMinTarget(page, '[data-use-case-lead-link]', 'Use-case hub lead action');
    await assertMinTarget(page, '[data-use-case-grid] [data-use-case-card]', 'Use-case hub cards');
    await assertPublicNavigationTargets(page, 'Use-case hub');
  }
}

async function verifyDetails(page: Page, mobile: boolean): Promise<void> {
  for (const slug of SLUGS) {
    await goto(page, `/use-cases/${slug}`);
    await page.getByRole('heading', { level: 1, name: TITLES[slug] }).waitFor();
    assert.equal(await page.getByRole('heading', { level: 1 }).count(), 1, `${slug} needs one H1`);
    const route = page.locator(`[data-use-case-page="${slug}"]`);
    assert.equal(await route.count(), 1);
    assert.equal(await route.getAttribute('data-route-availability'), ROUTE_AVAILABILITY[slug]);
    assert.equal(await page.getByRole('heading', { name: 'What Cynario supports' }).count(), 1);
    assert.equal(await page.getByRole('heading', { name: 'What remains external' }).count(), 1);
    assert.equal(
      await page.getByRole('link', { name: 'Explore use cases', exact: true }).count(),
      1
    );
    const starterActions = page.locator('[data-starter-actions]');
    if (PLAYABLE.has(slug)) {
      await starterActions.waitFor({ state: 'visible' });
      assert.equal(await page.getByRole('button', { name: 'Play starter' }).count(), 1);
      assert.equal(await page.getByRole('button', { name: 'Remix starter' }).count(), 1);
      assert.equal((await page.getByText('Playable starter', { exact: true }).count()) > 0, true);
      assert.ok(
        (await route.locator('a[href^="/scenario?"]').count()) >= 1,
        `${slug} must expose a source-qualified starter detail link`
      );
      await assertFocusVisible(page, '[data-starter-play]', `${slug} Play starter`);
    } else {
      assert.equal(await starterActions.count(), 0, `${slug} must not expose starter actions`);
      assert.equal(await page.getByRole('button', { name: 'Play starter' }).count(), 0);
      assert.equal(await page.getByRole('button', { name: 'Remix starter' }).count(), 0);
      assert.equal(
        await page.getByRole('link', { name: 'Open the builder', exact: true }).count(),
        1
      );
      assert.equal(
        await route.locator('a[href^="/scenario?"]').count(),
        0,
        `${slug} must not expose a starter detail link`
      );
      await assertFocusVisible(
        page,
        '[data-use-case-hero] a[href="/builder"]',
        `${slug} Builder action`
      );
    }
    if (['tabletop', 'onboarding', 'compliance', 'safety', 'demos'].includes(slug)) {
      assert.ok(
        (await page.getByText('Scenario idea', { exact: true }).count()) >= 1,
        `${slug} must label illustrative examples as Scenario ideas`
      );
    }
    await assertNoOverflow(page, `${slug} detail`);
    await assertHeaderClearsContent(page, `${slug} detail`);
    if (mobile) {
      const selector = PLAYABLE.has(slug)
        ? '[data-starter-actions] button, [data-starter-actions] a'
        : '[data-use-case-hero] a';
      await assertMinTarget(page, selector, `${slug} actions`);
      await assertPublicNavigationTargets(page, `${slug} detail`);
    }
    await assertReadableTheme(page, 'light', `${slug} ${page.viewportSize()!.width}px light`);
    await assertAvailabilityContrast(page, `${slug} ${page.viewportSize()!.width}px light`);
    await assertReadableTheme(page, 'dark', `${slug} ${page.viewportSize()!.width}px dark`);
    await assertAvailabilityContrast(page, `${slug} ${page.viewportSize()!.width}px dark`);
  }
}

async function verifyViewport(
  browser: Browser,
  viewport: (typeof VIEWPORTS)[number]
): Promise<void> {
  const context = await browser.newContext({
    viewport,
    reducedMotion: viewport.width === 375 ? 'reduce' : 'no-preference',
    ...(viewport.width < 640 ? { isMobile: true, hasTouch: true } : {}),
  });
  const page = await context.newPage();
  const failures = attachFailureCapture(page);
  const mobile = viewport.width < 640;

  await verifyAbout(page, mobile);
  await assertReadableTheme(page, 'light', `About ${viewport.width}px light`);
  await assertReadableTheme(page, 'dark', `About ${viewport.width}px dark`);
  await verifyHome(page, mobile);
  if (viewport.width === 375) await assertReducedMotionWalkthroughStatic(page);
  await assertReadableTheme(page, 'light', `Homepage ${viewport.width}px light`);
  await assertReadableTheme(page, 'dark', `Homepage ${viewport.width}px dark`);
  const contributionGuide = 'https://github.com/cybersader/cynario/blob/main/CONTRIBUTING.md';
  const involvement = page.getByRole('region', { name: 'Get involved' });
  assert.equal(
    await involvement.getByRole('link', { name: 'contributor guide' }).getAttribute('href'),
    contributionGuide
  );
  assert.equal(
    await involvement.getByRole('link', { name: 'Marketplace' }).getAttribute('href'),
    '/marketplace'
  );
  await goto(page, '/roadmap');
  await assertNoOverflow(page, `Roadmap ${viewport.width}px`);
  const main = page.getByRole('main');
  assert.equal(
    await main.getByRole('link', { name: 'contributor guide' }).getAttribute('href'),
    contributionGuide
  );
  const form = main.getByRole('link', { name: 'GitHub form' });
  assert.equal(
    await form.getAttribute('href'),
    'https://github.com/cybersader/cynario/issues/new?template=scenario_submission.yml'
  );
  assert.ok((await form.getAttribute('rel'))?.split(' ').includes('noreferrer'));
  assert.ok(
    await main
      .getByText(/Send via Feedback/)
      .first()
      .isVisible()
  );
  await verifyHub(page, mobile);
  await assertReadableTheme(page, 'light', `Hub ${viewport.width}px light`);
  await assertAvailabilityContrast(page, `Hub ${viewport.width}px light`);
  await assertReadableTheme(page, 'dark', `Hub ${viewport.width}px dark`);
  await assertAvailabilityContrast(page, `Hub ${viewport.width}px dark`);
  await verifyDetails(page, mobile);

  assert.deepEqual(
    failures,
    [],
    `${viewport.width}×${viewport.height} public pages emitted errors`
  );
  await context.close();
  console.log(`[ok] Public pages ${viewport.width}x${viewport.height}`);
}

async function clearLocalLibrary(page: Page): Promise<void> {
  await goto(page, '/use-cases');
  await page.evaluate(() => localStorage.clear());
}

async function scenarioIds(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem('cynario_scenario_index') ?? '[]');
      return Array.isArray(parsed)
        ? parsed.filter((value): value is string => typeof value === 'string')
        : [];
    } catch {
      return [];
    }
  });
}

async function storedOrigin(
  page: Page,
  scenarioId: string
): Promise<Record<string, unknown> | null> {
  return page.evaluate((id) => {
    const raw = localStorage.getItem(`cynario_scenario_origin_${id}`);
    return raw ? JSON.parse(raw) : null;
  }, scenarioId);
}

async function verifyLibraryTray(browser: Browser): Promise<void> {
  const viewport = { width: 390, height: 844 };
  const context = await browser.newContext({
    viewport,
    hasTouch: true,
    isMobile: true,
    reducedMotion: 'reduce',
  });
  try {
    const page = await context.newPage();
    await goto(page, '/marketplace');
    const bookmarks = page.locator('astro-island:not([ssr]) button[data-mp-source="examples"]');
    // Featured entries also appear under Browse all, so one saved entry shows
    // two Open buttons. Wait on the tapped entry itself and on the saved index,
    // never on a count of Open buttons, before leaving the page.
    for (let i = 0; i < 2; i++) {
      const add = bookmarks.and(page.getByRole('button', { name: /^Add / })).first();
      const entryId = await add.getAttribute('data-mp-add');
      assert.ok(entryId, 'Marketplace Add button must name its entry');
      await add.tap();
      await bookmarks
        .and(page.locator(`[data-mp-add="${entryId}"]`))
        .and(page.getByRole('button', { name: /^Open / }))
        .first()
        .waitFor();
      await page.waitForFunction(
        (count) =>
          JSON.parse(localStorage.getItem('cynario_scenario_index') ?? '[]').length >= count,
        i + 1
      );
    }

    for (const route of ['/scenarios', '/']) {
      await goto(page, route);
      const toggles = page.locator('[data-select-toggle]');
      try {
        await page.waitForFunction(
          () => document.querySelectorAll('[data-select-toggle]').length >= 2,
          undefined,
          { timeout: 30_000 }
        );
      } catch (error) {
        const toggleCount = await toggles.count();
        const cardCount = await page.locator('.scenario-card').count();
        const screenshot = `.mobile-smoke/public-pages-library-tray-${route === '/' ? 'home' : 'scenarios'}-timeout.png`;
        await page.screenshot({ path: screenshot, fullPage: true });
        throw new Error(
          `${route}: expected at least 2 library selection toggles within 30s, found ${toggleCount} toggles and ${cardCount} cards. Screenshot: ${screenshot}`,
          { cause: error }
        );
      }
      await toggles.nth(0).check();
      await toggles.nth(1).check();
      const tray = page.locator('[data-bulk-bar]');
      const lastCard = page.locator('.scenario-card').last();
      const height = await tray.evaluate((el) => el.getBoundingClientRect().height);
      await lastCard.evaluate(
        (el, h) =>
          scrollBy({
            top: el.getBoundingClientRect().bottom + h + 12 - innerHeight,
            behavior: 'instant',
          }),
        height
      );
      const card = await lastCard.boundingBox();
      const bar = await tray.boundingBox();
      assert.ok(
        card &&
          bar &&
          card.y >= 0 &&
          card.y + card.height < bar.y &&
          bar.y + bar.height <= viewport.height + 1,
        `${route}: last card ${JSON.stringify(card)} and tray ${JSON.stringify(bar)} must fit with a gap`
      );

      await page.locator('summary[aria-controls="phone-navigation"]').tap();
      const hit = await tray.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return Boolean(
          document
            .elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
            ?.closest('#phone-navigation, .phone-scrim')
        );
      });
      assert.ok(hit, `${route}: the open phone menu must cover the tray`);
      await page.keyboard.press('Escape');
      await page.evaluate(() =>
        scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' })
      );
      assert.ok(
        await page.locator('[data-site-header]').evaluate((el) => {
          const r = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        }),
        `${route}: the header must remain on top at the footer`
      );
    }
  } finally {
    await context.close();
  }
}

async function verifyPlayableJourney(browser: Browser): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const failures = attachFailureCapture(page);
  await clearLocalLibrary(page);

  await goto(page, '/use-cases/security-drills');
  await page.getByRole('button', { name: 'Play starter' }).click();
  await page.waitForURL('**/player?**', { timeout: 30_000 });
  const firstIds = await scenarioIds(page);
  assert.equal(firstIds.length, 1, 'Play starter must save exactly one local copy');
  const origin = await storedOrigin(page, firstIds[0]);
  assert.deepEqual(
    origin && {
      sourceId: origin.sourceId,
      entryId: origin.entryId,
      relationship: origin.relationship,
    },
    {
      sourceId: 'examples',
      entryId: 'sample-phishing-demo',
      relationship: 'saved-copy',
    }
  );
  const currentUrl = new URL(page.url());
  assert.equal(currentUrl.searchParams.get('origin'), 'marketplace-detail');
  assert.equal(currentUrl.searchParams.get('originSource'), 'examples');
  assert.equal(currentUrl.searchParams.get('originEntry'), 'sample-phishing-demo');

  const returnLink = page
    .getByRole('link', { name: /Back to this Marketplace scenario’s details/ })
    .first();
  await returnLink.waitFor({ state: 'visible', timeout: 15_000 });
  assert.equal(
    await returnLink.getAttribute('href'),
    '/scenario?source=examples&id=sample-phishing-demo'
  );
  await returnLink.click();
  await page.waitForURL('**/scenario?source=examples&id=sample-phishing-demo');
  await page.waitForLoadState('networkidle');

  await goto(page, '/use-cases/security-drills');
  await page.getByRole('button', { name: 'Play starter' }).click();
  await page.waitForURL('**/player?**', { timeout: 30_000 });
  assert.deepEqual(await scenarioIds(page), firstIds, 'Replay must reuse the saved copy');

  assert.deepEqual(failures, [], 'Playable starter journey emitted errors');
  await context.close();
  console.log('[ok] Playable starter save/reuse journey');
}

async function verifyRemixJourney(browser: Browser): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const failures = attachFailureCapture(page);
  await clearLocalLibrary(page);

  const forkIds: string[] = [];
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await goto(page, '/use-cases/gamified-learning');
    await page.getByRole('button', { name: 'Remix starter' }).click();
    await page.waitForURL('**/builder?id=*', { timeout: 30_000 });
    await page.waitForLoadState('networkidle');
    const id = new URL(page.url()).searchParams.get('id');
    assert.ok(id, 'Remix must open Builder with a local Scenario id');
    forkIds.push(id!);
    const origin = await storedOrigin(page, id!);
    assert.deepEqual(
      origin && {
        sourceId: origin.sourceId,
        entryId: origin.entryId,
        relationship: origin.relationship,
      },
      {
        sourceId: 'examples',
        entryId: 'sample-phishing-logic',
        relationship: 'fork',
      }
    );
  }

  assert.notEqual(forkIds[0], forkIds[1], 'Each Remix must create a fresh local copy');
  assert.equal((await scenarioIds(page)).length, 2, 'Two Remix actions must produce two copies');
  assert.deepEqual(failures, [], 'Remix starter journey emitted errors');
  await context.close();
  console.log('[ok] Remix starter fresh-copy journey');
}

let browser: Browser | null = null;
try {
  await harness.start();
  browser = await chromium.launch({ headless: true });
  await verifyLibraryTray(browser);
  await checkPhoneMenu(browser, BASE_URL);
  for (const viewport of VIEWPORTS) await verifyViewport(browser, viewport);
  await checkHeroPlayback(browser, BASE_URL);
  await verifyPlayableJourney(browser);
  await verifyRemixJourney(browser);
  console.log('[ok] Public-page browser gate passed.');
} catch (error) {
  console.error('[fail] Public-page browser gate:', error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  harness.stop();
}
