import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Locator, type Page } from 'playwright';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDirectory, '..');
const screenshotDirectory = path.join(projectRoot, '.protected-sharing-browser');
const port = Number(process.env.PROTECTED_SHARING_PORT ?? 4541);
const externalBaseUrl = process.env.PROTECTED_SHARING_BASE_URL;
const baseUrl = (externalBaseUrl ?? `http://127.0.0.1:${port}`).replace(/\/$/u, '');
const route = `${baseUrl}/docs/protected-sharing`;
const failures: string[] = [];

const profiles = [
  {
    name: 'desktop-light',
    viewport: { width: 1280, height: 900 },
    colorScheme: 'light',
  },
  {
    name: 'desktop-dark',
    viewport: { width: 1280, height: 900 },
    colorScheme: 'dark',
  },
  {
    name: 'mobile-light',
    viewport: { width: 375, height: 812 },
    colorScheme: 'light',
    hasTouch: true,
  },
  {
    name: 'mobile-dark',
    viewport: { width: 375, height: 812 },
    colorScheme: 'dark',
    hasTouch: true,
  },
  {
    name: 'desktop-forced-colors',
    viewport: { width: 1280, height: 900 },
    colorScheme: 'light',
    forcedColors: 'active',
  },
  {
    name: 'mobile-forced-colors',
    viewport: { width: 375, height: 812 },
    colorScheme: 'light',
    forcedColors: 'active',
    hasTouch: true,
  },
] as const;

type Profile = (typeof profiles)[number];

let server: ChildProcessWithoutNullStreams | undefined;
let browser: Browser | undefined;

fs.rmSync(screenshotDirectory, { recursive: true, force: true });
fs.mkdirSync(screenshotDirectory, { recursive: true });

try {
  if (!externalBaseUrl) {
    const astroBin = path.join(projectRoot, 'node_modules', '.bin', 'astro');
    server = spawn(astroBin, ['preview', '--host', '127.0.0.1', '--port', String(port)], {
      cwd: projectRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await waitForRoute(route, server);
  }

  browser = await chromium.launch({ headless: true });
  for (const profile of profiles) await checkProfile(browser, profile);
} finally {
  await browser?.close();
  if (server && server.exitCode === null) server.kill('SIGTERM');
}

if (failures.length > 0) {
  console.error(`Protected-sharing browser check failed:\n- ${failures.join('\n- ')}`);
  process.exitCode = 1;
} else {
  console.log(
    `Protected-sharing browser check passed in ${profiles.length} profiles. Screenshots: ${path.relative(projectRoot, screenshotDirectory)}/`
  );
}

async function checkProfile(activeBrowser: Browser, profile: Profile): Promise<void> {
  const context = await activeBrowser.newContext({
    viewport: profile.viewport,
    colorScheme: profile.colorScheme,
    forcedColors: 'forcedColors' in profile ? profile.forcedColors : 'none',
    hasTouch: 'hasTouch' in profile ? profile.hasTouch : false,
  });
  const page = await context.newPage();
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  page.on('console', (message) => {
    if (
      message.type() !== 'error' ||
      isExpectedOptionalConfigMiss(message.text(), message.location().url)
    ) {
      return;
    }
    const location = message.location().url;
    consoleErrors.push(`${message.text()}${location ? ` (${location})` : ''}`);
  });
  page.on('pageerror', (error) => pageErrors.push(error.message));

  try {
    const response = await page.goto(route, { waitUntil: 'networkidle', timeout: 30_000 });
    check(
      profile.name,
      'route returns a successful response',
      Boolean(response?.ok()),
      `${response?.status()}`
    );
    check(
      profile.name,
      'canonical protected-sharing route remains loaded',
      new URL(page.url()).pathname.replace(/\/$/u, '') === '/docs/protected-sharing',
      page.url()
    );

    const figure = page.getByRole('figure', { name: 'Where the scenario goes' });
    await requireVisible(figure, profile, 'protected-sharing figure');

    await checkTheme(page, profile);
    await checkRequiredContent(page, profile);
    await checkOverflow(page, figure, profile);
    await checkStaticOutput(figure, profile);

    await checkLayout(page, figure, profile);
    await page.screenshot({
      path: path.join(screenshotDirectory, `${profile.name}.png`),
      animations: 'disabled',
    });
    await checkDisclosures(page, profile);
  } catch (error) {
    failures.push(`${profile.name}: browser walk threw ${formatError(error)}`);
  } finally {
    for (const error of consoleErrors) failures.push(`${profile.name}: console error: ${error}`);
    for (const error of pageErrors) failures.push(`${profile.name}: page error: ${error}`);
    await context.close();
  }
}

async function checkTheme(page: Page, profile: Profile): Promise<void> {
  const state = await page.evaluate(() => ({
    dark: document.documentElement.classList.contains('dark'),
    forcedColors: matchMedia('(forced-colors: active)').matches,
  }));

  if ('forcedColors' in profile) {
    check(profile.name, 'forced-colors emulation is active', state.forcedColors);
    return;
  }

  check(
    profile.name,
    `${profile.colorScheme} color scheme is active`,
    state.dark === (profile.colorScheme === 'dark')
  );
}

async function checkRequiredContent(page: Page, profile: Profile): Promise<void> {
  const guide = page.locator('.docs-prose');
  await requireVisible(
    page.getByRole('heading', { level: 1, name: 'Share a scenario with a password' }),
    profile,
    'guide title'
  );
  const steps = guide.locator('figure + h2 + ol');
  await requireVisible(steps, profile, 'instructions immediately after illustration');
  const link = steps.getByRole('link', { name: 'Protect & share' });
  await requireVisible(link, profile, 'link to workspace');
  check(
    profile.name,
    'steps link to the protection workspace',
    (await link.getAttribute('href')) === '/protect'
  );
  const rows = await steps.locator(':scope > li').allInnerTexts();
  const actions = [
    /select your scenario.*set the package password/i,
    /unzip.*upload.*index\.json.*original locations/i,
    /uploaded index\.json.*Hosted index\.json URL.*Verify host/i,
    /send.*link|send it to your participants/i,
  ];
  check(
    profile.name,
    'four instructions cover the real workflow in order',
    rows.length === actions.length &&
      actions.every((pattern, i) => pattern.test(rows[i])) &&
      /password through a separate channel/i.test(rows[3])
  );
  await requireVisible(
    steps.locator('+ p').filter({ hasText: 'One password unlocks every scenario in the package' }),
    profile,
    'package-wide password warning beside steps'
  );
}

async function checkOverflow(page: Page, figure: Locator, profile: Profile): Promise<void> {
  const documentOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
  );
  check(profile.name, 'document has no horizontal overflow', !documentOverflow);

  if ((await figure.count()) === 1) {
    const figureOverflow = await figure.evaluate(
      (element) => element.scrollWidth > element.clientWidth + 1
    );
    check(profile.name, 'figure has no horizontal overflow', !figureOverflow);
  }
}

async function checkStaticOutput(figure: Locator, profile: Profile): Promise<void> {
  if ((await figure.count()) !== 1) return;
  const generatedOutput = await figure.locator('astro-island, .mermaid, [data-mermaid-id]').count();
  check(
    profile.name,
    'figure uses semantic static HTML without Astro islands or Mermaid output',
    generatedOutput === 0,
    `${generatedOutput} generated nodes`
  );
}

async function checkLayout(page: Page, figure: Locator, profile: Profile): Promise<void> {
  const stages = await figure.locator(':scope > div').evaluateAll((elements) =>
    elements.map((el) => {
      const { top, right, bottom, left } = el.getBoundingClientRect();
      return { top, right, bottom, left, label: el.querySelector('strong')?.textContent };
    })
  );
  const desktop = profile.viewport.width >= 1000;
  check(
    profile.name,
    'three stages in reading order',
    stages.map((s) => s.label).join('|') === 'Your device|Your web host|Participant’s browser'
  );
  check(
    profile.name,
    desktop ? 'stages share one row' : 'stages stack without overlap',
    stages.every(
      (stage, i) =>
        !i ||
        (desktop
          ? stage.top === stages[0].top && stage.left >= stages[i - 1].right
          : stage.top >= stages[i - 1].bottom && stage.left === stages[0].left)
    )
  );
  const bounds = await figure.boundingBox();
  check(
    profile.name,
    'illustration is compact',
    !!bounds && bounds.height < (desktop ? 170 : 300),
    `${bounds?.height}px`
  );
  const first = await page.locator('.sharing-flow + h2 + ol > li').first().boundingBox();
  check(
    profile.name,
    'first action is on the opening screen',
    !!first && first.y + first.height <= profile.viewport.height
  );
}

async function checkDisclosures(page: Page, profile: Profile): Promise<void> {
  const details = page.locator('details.sharing-reference');
  check(
    profile.name,
    'all five reference topics start closed',
    (await details.count()) === 5 &&
      (await page.locator('details.sharing-reference[open]').count()) === 0
  );
  const topic = details.filter({ has: page.locator('#what-infrastructure-can-learn') });
  const summary = topic.locator('summary');
  await requireVisible(summary, profile, 'host visibility topic');
  if ('hasTouch' in profile) await summary.tap();
  else {
    await summary.focus();
    await page.keyboard.press('Enter');
  }
  check(
    profile.name,
    'reference opens with keyboard or touch',
    await topic.locator('#what-infrastructure-can-learn').isVisible()
  );
  if (profile.name === 'mobile-light') {
    await summary.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await page.screenshot({ path: path.join(screenshotDirectory, 'mobile-reference-open.png') });
  }
  if ('hasTouch' in profile) await summary.tap();
  else await page.keyboard.press('Space');
  check(
    profile.name,
    'reference closes again',
    !(await topic.locator('#what-infrastructure-can-learn').isVisible())
  );
  // Check direct arrivals, not a test-only click handler or a manually opened disclosure.
  for (const id of [
    'same-origin-storage',
    'separate-static-origin',
    '3-choose-who-may-reach-the-origin',
    'what-infrastructure-can-learn',
    '1-choose-how-participants-open-content',
    'reopening-a-link',
    'keep-the-handoff-artifacts-separate',
    '2-choose-how-the-source-is-discovered',
    'common-combinations',
    'a-practical-default',
  ]) {
    await page.goto(`${route}/#${id}`);
    const target = page.locator(`[id="${id}"]`);
    await target.waitFor({ state: 'visible', timeout: 3000 });
    check(
      profile.name,
      `bookmark #${id} reveals the matching reference`,
      await target.evaluate((el) => el.closest('details')?.open === true)
    );
  }
}

async function requireVisible(locator: Locator, profile: Profile, label: string): Promise<void> {
  const count = await locator.count();
  check(profile.name, `${label} exists exactly once`, count === 1, `${count} matches`);
  if (count === 1) check(profile.name, `${label} is visible`, await locator.isVisible());
}

function check(profile: string, label: string, ok: boolean, detail = ''): void {
  const suffix = detail ? ` — ${detail}` : '';
  console.log(`${ok ? '✓' : '✗'} [${profile}] ${label}${suffix}`);
  if (!ok) failures.push(`${profile}: ${label}${suffix}`);
}

function isExpectedOptionalConfigMiss(message: string, location: string): boolean {
  if (!message.startsWith('Failed to load resource: the server responded with a status of 404')) {
    return false;
  }
  try {
    return new URL(location).pathname === '/config.json';
  } catch {
    return false;
  }
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function waitForRoute(url: string, child: ChildProcessWithoutNullStreams): Promise<void> {
  const deadline = Date.now() + 30_000;
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += String(chunk);
  });

  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `Astro preview exited before becoming ready (code ${child.exitCode})${stderr ? `: ${stderr.trim()}` : ''}`
      );
    }
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // Preview has not started accepting connections yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for protected-sharing preview at ${url}`);
}
