import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Browser } from 'playwright';

/** Two loopback indexes, 33 listings, 32 distinct cover URLs, one digest mismatch. */
export async function checkFederatedBrowse(
  browser: Browser,
  app: string,
  publisher: string,
  dir: string,
  requests: string[],
  png: Uint8Array
) {
  const digest = createHash('sha256').update(png).digest('hex');
  const entries = Array.from({ length: 33 }, (_, i) => {
    const file = `browse-cover-${i}.png`;
    if (i !== 32) writeFileSync(join(dir, file), png);
    return {
      id: `exercise-${i}`,
      title: i === 0 || i === 16 ? 'Shared exercise' : `Exercise ${i}`,
      description: 'Regional catalog exercise.',
      contentUrl: `${publisher}/unused.cynario`,
      tags: [],
      publisherTags: i === 0 ? Array.from({ length: 30 }, (_, n) => `tag-${n}`) : [],
      ...(i === 32
        ? {}
        : {
            cover: {
              url: `${publisher}/${file}`,
              mimeType: 'image/png',
              sha256: i === 2 ? '0'.repeat(64) : digest,
            },
          }),
    };
  });
  const sources = [entries.slice(0, 16), entries.slice(16)].map((part, i) => {
    const file = ['z7Km', 'maple-river-stone'][i];
    writeFileSync(join(dir, file), JSON.stringify({ entries: part }));
    return {
      id: `src-regional-${i}`,
      name: 'Regional drills',
      trust: 'community',
      trusted: true,
      url: `${publisher}/${file}?token=fixture-private-${i}`,
    };
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    await context.addInitScript(
      (s) => localStorage.setItem('cynario_marketplace_sources', JSON.stringify(s)),
      sources
    );
    const page = await context.newPage();
    await page.goto(`${app}/marketplace?q=Regional+catalog+exercise`);
    const browse = page.locator('[data-shelf="browse"]');
    const cards = browse.locator('article');
    const custom = browse.locator('[data-cover-kind="custom"] img');
    const coverRequests = () => requests.filter((p) => p.startsWith('/browse-cover-'));
    await cards.nth(23).waitFor();
    await custom.nth(22).waitFor();
    await browse.locator('[data-cover-failed="true"]').waitFor();
    assert.equal(await cards.count(), 24);
    assert.equal(coverRequests().length, 24);
    const header = browse.locator('h2 button');
    await header.click();
    await cards.first().waitFor({ state: 'detached' });
    await header.click();
    await custom.nth(22).waitFor();
    assert.equal(
      coverRequests().length,
      24,
      'Reopen must not retry any first-page cover, including the digest mismatch'
    );
    await browse.getByRole('button', { name: /Show more/ }).click();
    await cards.nth(32).waitFor();
    await browse.locator('[data-cover-loading="true"]').first().waitFor({ state: 'detached' });
    const problems: string[] = [];
    if (
      (await custom.count()) !== 31 ||
      coverRequests().length !== 32 ||
      new Set(coverRequests()).size !== 32
    )
      problems.push(
        `Pagination: ${await custom.count()} verified images, ${coverRequests().length} GETs (${new Set(coverRequests()).size} distinct); expected 31 images and exactly one GET per URL`
      );
    const shared = cards.filter({
      has: page.getByRole('heading', { name: 'Shared exercise', exact: true }),
    });
    const labels = await shared.evaluateAll((items) =>
      items.map((el) => ({
        fact: el.textContent ?? '',
        html: el.outerHTML,
        open: el.querySelector('a')!.getAttribute('aria-label')!,
        play: el.querySelector('[data-mp-play]')!.getAttribute('aria-label')!,
      }))
    );
    if (
      labels.length !== 2 ||
      labels[0].open === labels[1].open ||
      labels.some(({ fact, open, play, html }, i) => {
        const origin = `${new URL(publisher).hostname} (${i + 1})`;
        const spoken = `Shared exercise, Community source, Regional drills, ${origin}`;
        return (
          open !== `Open ${spoken}` ||
          !fact.includes(`Regional drills, ${origin}`) ||
          play !== `Play: ${spoken}` ||
          /https?:|\/\//i.test(fact + open + play) ||
          /fixture-private|token=|z7Km|maple-river-stone/.test(html)
        );
      })
    )
      problems.push(
        'HTTP catalogs need distinct visible and accessible source names without private URL data'
      );
    const first = shared.first();
    const premise = first.locator('h3 + p');
    for (const [zoom, expected] of [
      [100, 12.5],
      [200, 25],
    ]) {
      await page.evaluate((z) => {
        document.documentElement.style.fontSize = `${z}%`;
      }, zoom);
      const size = await premise.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      if (Math.abs(size - expected) > 0.1)
        problems.push(`Premise at ${zoom}%: expected ${expected}px, got ${size}px`);
    }
    await page.evaluate(() => document.documentElement.style.removeProperty('font-size'));
    await first.getByRole('button', { name: 'Details', exact: true }).click();
    const more = first.getByRole('button', { name: 'Show 26 more tags' });
    await more.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    if ((await page.evaluate(() => document.activeElement?.textContent?.trim())) !== '#tag-4')
      problems.push('Next Tab after keyboard tag expansion must reach the first revealed tag');
    assert.deepEqual(problems, []);
  } finally {
    await context.close();
  }
}
