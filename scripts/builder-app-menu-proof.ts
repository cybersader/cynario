import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer';

// One bounded matrix, disposable contexts, localhost only; never follows feedback links.
const output = resolve(process.env.MENU_PROOF_OUTPUT ?? '/tmp/cynario-feedback-proof');
const harness = createDevServerHarness({ port: 4397, externalUrl: process.env.MENU_PROOF_URL });
const viewports = [
  { width: 1280, height: 900 },
  { width: 1280, height: 640 },
  { width: 390, height: 844 },
  { width: 375, height: 667 },
  { width: 320, height: 568 },
  { width: 320, height: 568, root: 32 },
  { width: 667, height: 320 },
  { width: 640, height: 360 }, // reduced viewport, not true browser zoom
];
const results: unknown[] = [];
let browser: Browser | undefined;
try {
  await mkdir(output, { recursive: true });
  await harness.start();
  browser = await chromium.launch({ headless: true });
  for (const viewport of viewports) {
    for (const theme of ['light', 'dusk'] as const) {
      const touch = viewport.width <= 667;
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        hasTouch: touch,
        isMobile: touch,
        colorScheme: theme === 'light' ? 'light' : 'dark',
      });
      await context.route('**/*', (route) => {
        const url = new URL(route.request().url());
        return url.hostname === 'localhost' || url.hostname === '127.0.0.1'
          ? route.continue()
          : route.abort();
      });
      await context.addInitScript((theme) => {
        localStorage.setItem('cynario_theme', theme);
        localStorage.setItem('cynario_settings', JSON.stringify({ mobileMode: 'full' }));
      }, theme);
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(`${harness.baseUrl}/builder`, { waitUntil: 'networkidle' });
      const skip = page.getByRole('button', { name: 'Skip and explore' });
      if (await skip.isVisible()) await skip.click();
      const trigger = page.locator('[data-builder-app-menu-trigger]');
      await trigger.waitFor({ state: 'visible', timeout: 60_000 });
      await page.evaluate((root) => {
        document.documentElement.style.fontSize = `${root}px`;
      }, viewport.root ?? 16);
      for (const anchor of ['top', 'bottom'] as const) {
        // Exercise real measured openUp using the same mounted trigger moved to a bottom anchor.
        if (anchor === 'bottom') {
          await trigger.evaluate((node) => {
            const host = node.parentElement!;
            document.body.appendChild(host);
            Object.assign(host.style, {
              position: 'fixed',
              top: `${innerHeight - 48}px`,
              left: `${innerWidth - 64}px`,
              zIndex: '99',
            });
          });
        }
        await trigger.focus();
        await trigger.press('Enter');
        const menu = page.locator('body > .app-menu');
        await menu.waitFor({ state: 'visible' });
        await page.waitForTimeout(180);
        assert.equal(
          await menu.locator('a[href="/scenarios"]').evaluate((n) => n === document.activeElement),
          true
        );
        const grouped = (await menu.locator('[data-group]').count()) > 0;
        const seen = new Set<string>();
        const measurements = [];
        for (const section of grouped ? ['root', 'files', 'tools', 'help'] : ['flat']) {
          if (grouped && section !== 'root') {
            await menu.locator(`[data-group="${section}"]`).click();
            await page.waitForTimeout(100);
            assert.equal(
              await menu
                .locator('[aria-label="Back to app menu"]')
                .evaluate((n) => n === document.activeElement),
              true
            );
          }
          const geometry = await menu.evaluate((node) => {
            const rect = node.getBoundingClientRect().toJSON();
            return {
              rect,
              width: node.clientWidth,
              height: node.clientHeight,
              scrollWidth: node.scrollWidth,
              scrollHeight: node.scrollHeight,
              openUp: node.classList.contains('origin-bottom-left'),
              overflowingIcons: [...node.querySelectorAll('.menu-page-row svg')].filter((icon) => {
                const row = icon.parentElement!.getBoundingClientRect();
                const box = icon.getBoundingClientRect();
                return box.left < row.left || box.right > row.right;
              }).length,
              labels: [...node.querySelectorAll('.menu-label')].map((n) => n.textContent!.trim()),
              rows: [...node.querySelectorAll<HTMLElement>('[role="menuitem"],button')].map(
                (n) => ({
                  rect: n.getBoundingClientRect().toJSON(),
                  text: n.textContent?.trim(),
                  font: parseFloat(getComputedStyle(n).fontSize),
                  command: n.matches('.menu-row,.menu-page-row'),
                })
              ),
            };
          });
          const { rect } = geometry;
          assert(
            rect.left >= 7.5 &&
              rect.right <= viewport.width - 7.5 &&
              rect.top >= 7.5 &&
              rect.bottom <= viewport.height - 7.5,
            `menu inside viewport ${JSON.stringify({ viewport, section, anchor, rect })}`
          );
          assert.equal(geometry.height, geometry.scrollHeight, 'no vertical overflow');
          assert.equal(
            geometry.overflowingIcons,
            0,
            `group icons fit ${JSON.stringify({ viewport, section, anchor })}`
          );
          assert.equal(
            geometry.width,
            geometry.scrollWidth,
            `no horizontal overflow ${JSON.stringify({ viewport, section, anchor })}`
          );
          assert.equal(geometry.openUp, anchor === 'bottom');
          for (const row of geometry.rows) {
            assert(
              row.rect.top >= rect.top &&
                row.rect.bottom <= rect.bottom &&
                row.rect.left >= rect.left &&
                row.rect.right <= rect.right,
              `uncropped ${row.text}`
            );
            if (row.command)
              assert(
                row.font >= (viewport.root ?? 16) * 0.875 && row.rect.height >= (touch ? 44 : 36),
                `readable target ${row.text}`
              );
          }
          for (const label of geometry.labels) seen.add(label);
          measurements.push({ section, geometry });
          const prefix = `${viewport.width}x${viewport.height}-${viewport.root ?? 16}-${theme}-${anchor}`;
          if (section === 'flat' || section === 'root')
            await page.screenshot({ path: `${output}/${prefix}.png` });
          if (section === 'tools' || section === 'flat') {
            const themeButton = menu.getByRole('menuitem', { name: /^Use .+ theme$/ });
            const before = await themeButton.textContent();
            await themeButton.focus();
            await themeButton.press('Enter');
            assert.notEqual(await themeButton.textContent(), before);
            assert(await themeButton.evaluate((n) => n === document.activeElement));
          }
          if (section === 'help' || section === 'flat') {
            await menu.locator('a[href="/about"]').focus();
            for (const label of ['Send feedback', 'Report a bug', 'Request a feature']) {
              await page.keyboard.press('Tab');
              const focus = await page.evaluate(() => ({
                label: document.activeElement?.textContent?.trim(),
                shadow: getComputedStyle(document.activeElement!).boxShadow,
                warning: document.activeElement?.getAttribute('aria-label'),
              }));
              assert.equal(focus.label, label);
              assert.notEqual(focus.shadow, 'none');
              if (label !== 'Send feedback') assert(focus.warning?.includes('issues are public'));
            }
            assert(await menu.locator('[data-app-freshness]').isVisible());
            await page.screenshot({ path: `${output}/${prefix}-feedback-focus.png` });
          }
          if (grouped && section !== 'root') {
            await menu.getByRole('menuitem', { name: 'Back to app menu' }).click();
            assert(
              await menu
                .locator(`[data-group="${section}"]`)
                .evaluate((n) => n === document.activeElement)
            );
          }
        }
        assert.equal(seen.size, 11, 'every original command remains available');
        await page.keyboard.press('Escape');
        assert.equal(await menu.count(), 0);
        assert(await trigger.evaluate((n) => n === document.activeElement));
        results.push({
          viewport,
          theme,
          anchor,
          grouped,
          bottomAnchorRelocatedForTest: anchor === 'bottom',
          measurements,
          errors,
        });
      }
      // Rendered website footer safety assertions, with no external navigation.
      await page.goto(`${harness.baseUrl}/about`, { waitUntil: 'networkidle' });
      for (const [label, template] of [
        ['Report a bug', 'bug_report.yml'],
        ['Request a feature', 'feature_request.yml'],
      ]) {
        const link = page.locator('footer').getByRole('link', { name: new RegExp(`^${label}`) });
        const url = new URL((await link.getAttribute('href'))!);
        assert.equal(url.origin + url.pathname, 'https://github.com/cybersader/cynario/issues/new');
        assert.deepEqual([...url.searchParams.keys()], ['template', 'version']);
        assert.equal(url.searchParams.get('template'), template);
        assert.equal(await link.getAttribute('target'), '_blank');
        assert.equal(await link.getAttribute('rel'), 'noopener noreferrer');
        assert(
          (await link.getAttribute('aria-label'))?.includes(
            'do not include private scenario content'
          )
        );
      }
      assert.deepEqual(errors, [], 'no page errors');
      await context.close();
    }
  }
  console.log(`Passed ${results.length} menu cases; screenshots and geometry in ${output}`);
} finally {
  await writeFile(`${output}/geometry.json`, JSON.stringify(results, null, 2));
  await browser?.close();
  harness.stop();
}
