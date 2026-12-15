import assert from 'node:assert/strict';
import type { Browser } from 'playwright';

/** Exercise the actual public header, including the native disclosure before hydration. */
export async function checkPhoneMenu(browser: Browser, baseUrl: string) {
  const viewport = { width: 320, height: 740 };
  const context = await browser.newContext({ viewport, colorScheme: 'light', hasTouch: true });
  try {
    const page = await context.newPage();
    await page.goto(baseUrl);
    const trigger = page.locator('summary[aria-controls="phone-navigation"]');
    const sheet = page.getByRole('navigation', { name: 'Site', exact: true });
    const button = (name: string) => sheet.getByRole('button', { name, exact: true });
    const open = async () => {
      await trigger.tap();
      await page.locator('summary[aria-expanded="true"]').waitFor();
      assert.ok(await sheet.isVisible());
    };
    const closed = async () => {
      await page.locator('summary[aria-expanded="false"]').waitFor();
      assert.equal(await sheet.count(), 0);
      assert.ok(await trigger.evaluate((el) => el === document.activeElement));
    };
    await open();
    for (const [label, hrefs] of [
      ['Explore', ['/marketplace', '/use-cases', '/scenarios']],
      ['Learn', ['/docs', '/roadmap', '/whats-new']],
    ] as const) {
      assert.deepEqual(
        await sheet
          .getByRole('group', { name: label })
          .getByRole('link')
          .evaluateAll((links) => links.map((link) => link.getAttribute('href'))),
        hrefs
      );
    }
    await button('Light').waitFor();
    const header = await page.locator('[data-site-header]').boundingBox();
    const box = await sheet.boundingBox();
    assert.ok(box && header && Math.abs(box.y - header.y - header.height) <= 1);
    assert.equal(box.x, 0);
    assert.equal(box.width, viewport.width);
    for (const target of [trigger, ...(await sheet.locator('a, button').all())]) {
      const rect = await target.boundingBox();
      assert.ok(
        rect && rect.width >= 44 && rect.height >= 44,
        'Every phone menu target must be at least 44px'
      );
    }
    await button('Light').tap();
    const saved = () => page.evaluate(() => localStorage.getItem('cynario_theme'));
    assert.equal(
      await saved(),
      null,
      'Opening or reaffirming the active mode must preserve System'
    );
    await page.emulateMedia({ colorScheme: 'dark' });
    await sheet.getByRole('button', { name: 'Dark', pressed: true }).waitFor();
    await button('Light').tap();
    assert.equal(await saved(), 'soft-light');
    await button('Dark').tap();
    assert.equal(await saved(), 'dusk');
    await page.keyboard.press('Escape');
    await closed();
    assert.ok(
      await trigger.evaluate(
        (el) => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none'
      )
    );
    await open();
    await page.touchscreen.tap(box.width / 2, box.y + box.height + 12);
    await closed();
    await open();
    await sheet.getByRole('link', { name: "What's new", exact: true }).tap();
    await page.waitForURL(/\/whats-new\/?$/);
    assert.equal(await page.locator('html').getAttribute('data-app-theme'), 'dusk');
    await open();
    assert.equal(await sheet.locator('a[aria-current="page"]').innerText(), "What's new");
    await page.setViewportSize({ width: 667, height: 320 });
    const builder = sheet.getByRole('link', { name: 'Open builder' });
    await builder.scrollIntoViewIfNeeded();
    const bottom = await builder.boundingBox();
    assert.ok(bottom && bottom.y >= 0 && bottom.y + bottom.height <= 320);
    await page.setViewportSize({ width: 900, height: 700 });
    await page.locator('#phone-menu:not([open])').waitFor({ state: 'attached' });
    assert.equal(await trigger.isVisible(), false);
    assert.ok(
      await page
        .getByRole('navigation', { name: 'Site' })
        .getByRole('link', { name: 'Docs' })
        .isVisible()
    );
  } finally {
    await context.close();
  }

  const noScript = await browser.newContext({ javaScriptEnabled: false, viewport });
  try {
    const page = await noScript.newPage();
    await page.goto(baseUrl);
    await page.locator('summary[aria-controls="phone-navigation"]').click();
    const nav = page.getByRole('navigation', { name: 'Site' });
    assert.equal(await nav.getByRole('link').count(), 7);
    await nav.getByRole('link', { name: 'Use cases' }).click();
    await page.waitForURL(/\/use-cases\/?$/);
  } finally {
    await noScript.close();
  }
}
