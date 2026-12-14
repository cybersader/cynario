import assert from 'node:assert/strict';
import type { Page } from 'playwright';
import { WHATS_NEW, releaseDay } from '../src/lib/whatsNew';

/** Starts and ends on Home. Also exercise native hash navigation below both sticky headers. */
export async function checkHomeRelease(page: Page): Promise<void> {
  const home = page.url();
  const [latest] = WHATS_NEW;
  const cue = page.locator('[data-home-release]');
  assert.equal(await cue.count(), latest ? 1 : 0);
  if (!latest) return;

  const link = page.getByRole('link', {
    name: `Updated ${releaseDay(latest.date)} ${latest.title}`,
    exact: true,
  });
  const header = page.locator('[data-site-header]');
  const bounds = await link.boundingBox();
  assert.ok(bounds && bounds.y === 0);
  assert.equal((await header.boundingBox())?.y, bounds.height);
  if (page.viewportSize()!.width < 640) assert.ok(bounds.height >= 44);
  assert.equal(await link.locator('time').getAttribute('datetime'), latest.date);
  assert.equal(await link.getAttribute('href'), `/whats-new#${latest.id}`);

  try {
    await page.waitForFunction(
      () => {
        // Reissue the scroll event if the interaction module initialises after the first scroll.
        window.scrollTo({ top: 200, behavior: 'instant' });
        window.dispatchEvent(new Event('scroll'));
        return document
          .querySelector('[data-home-nav="solid"]')
          ?.checkVisibility({ visibilityProperty: true });
      },
      undefined,
      { timeout: 30_000, polling: 100 }
    );
  } catch (error) {
    throw new Error('Home navigation did not become visible and solid after scrolling for 30s', {
      cause: error,
    });
  }
  assert.equal((await header.boundingBox())?.y, 0);
  assert.ok(await cue.evaluate((el) => el.getBoundingClientRect().bottom <= 0));

  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.locator('[data-home-nav="overlay"]').waitFor();
  await link.focus();
  assert.ok(
    await link.evaluate(
      (el) => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none'
    )
  );
  await link.press('Enter');
  await page.waitForURL(`**/whats-new#${latest.id}`);
  const entry = page.locator('li:target');
  assert.equal(await entry.locator('h3').innerText(), latest.title);
  assert.equal(await entry.locator('time').getAttribute('datetime'), latest.date);
  assert.equal(await cue.count(), 0);
  // Native fragment navigation aligns the row's scroll margin to the viewport. Wait for
  // that offset, not for visibility mid-animation or a scrollend that a no-op won't emit.
  const landing = await page.waitForFunction(
    () => {
      const row = document.querySelector('li:target')!;
      const root = document.scrollingElement!;
      const rowTop = row.getBoundingClientRect().top;
      const margin = parseFloat(getComputedStyle(row).scrollMarginTop);
      const padding = parseFloat(getComputedStyle(root).scrollPaddingTop) || 0;
      const targetY = Math.round(window.scrollY + rowTop - margin - padding);
      if (window.scrollY !== Math.max(0, Math.min(targetY, root.scrollHeight - root.clientHeight)))
        return false;

      const month = row.closest('section')!.querySelector('h2')!;
      return {
        rowTop,
        monthBottom: month.getBoundingClientRect().bottom,
        height: window.innerHeight,
        visible:
          row.checkVisibility({ visibilityProperty: true }) &&
          month.checkVisibility({ visibilityProperty: true }),
      };
    },
    undefined,
    { timeout: 5_000 }
  );
  const geometry = await landing.jsonValue();
  assert.ok(
    geometry && geometry.visible,
    'Expected visible month and release row after fragment navigation'
  );
  const { rowTop, monthBottom, height } = geometry;
  assert.ok(
    rowTop >= monthBottom && rowTop < height,
    `Release row at ${rowTop}, month ends at ${monthBottom}, viewport height ${height}`
  );
  await page.goto(home, { waitUntil: 'networkidle' });
}
