import assert from 'node:assert/strict';
import type { Browser, Page } from 'playwright';

/** Check the visible board, not one of the alternate responsive layouts. */
export async function checkHeroStory(page: Page) {
  const story = page.getByRole('figure', { name: 'Ransomware drill in the Cynario Builder' });
  const board = story.locator('.board:visible');
  assert.equal(await board.count(), 1);
  assert.equal(await story.locator('a,button,[tabindex]').count(), 1);
  const button = story.getByRole('button', { name: /^(?:Play|Pause) the story$/ });
  await button.waitFor();
  const target = await button.boundingBox();
  assert.ok(target && target.width >= 44 && target.height >= 44);
  assert.match(await story.locator('figcaption').innerText(), /first run[\s\S]*second run/i);
  assert.deepEqual(
    (await board.locator('[data-node="note"] .out').allTextContents()).map((t) => t.trim()),
    ['Unplug the laptop', 'Call IT', 'Pay the ransom']
  );
  assert.deepEqual((await board.locator('.gt b').allTextContents()).sort(), [
    'Files restored',
    'IT takes over',
    'Money gone',
    'Office locked',
    'Ransom note',
    'Spread stopped',
    'They want more',
  ]);
  assert.equal((await board.locator('.on-wire').innerText()).trim(), 'Unplugged');
  const fits = await board.evaluate((el) => {
    const rect = el.getBoundingClientRect(),
      canvas = el.parentElement!.getBoundingClientRect();
    return (
      Math.abs(rect.left + rect.right - canvas.left - canvas.right) < 2 &&
      rect.left >= canvas.left &&
      rect.right <= canvas.right &&
      [...el.querySelectorAll('.gt b,.out')].every((label) => {
        const r = label.getBoundingClientRect(),
          node = label.closest('.gn')!.getBoundingClientRect();
        return (
          r.left >= node.left - 1 &&
          r.right <= node.right + 1 &&
          r.top >= node.top - 1 &&
          r.bottom <= node.bottom + 1
        );
      })
    );
  });
  assert.ok(fits, 'Every graph label must fit in its card and the visible map must be centered');
  const library = page.getByRole('region', { name: 'Your scenarios' });
  const separated = await library.evaluate((el) => {
    const fill = (node: Element) => getComputedStyle(node).backgroundColor;
    return (
      el.getBoundingClientRect().width === document.documentElement.clientWidth &&
      fill(el) !== fill(el.previousElementSibling!) &&
      fill(el) !== fill(document.querySelector('footer')!) &&
      getComputedStyle(el).borderTopWidth !== '0px'
    );
  });
  assert.ok(
    separated,
    'The library needs a full-width boundary from community links and the footer'
  );
}

/** Exercise both complete runs with the browser clock; no production test hooks. */
export async function checkHeroPlayback(browser: Browser, url: string) {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    reducedMotion: 'no-preference',
  });
  try {
    const initial = new Date('2026-01-01T00:00:00Z');
    await page.clock.install({ time: initial });
    await page.clock.pauseAt(new Date(+initial + 1000));
    await page.goto(url);
    const hero = page.locator('[data-hero-story]');
    const button = hero.getByRole('button');
    const state = async () =>
      hero.evaluate((root) => ({
        scene: root.querySelector('.art.on')?.getAttribute('data-scene'),
        picked: root.querySelector('.press')?.textContent?.trim() ?? null,
        edges: [...root.querySelectorAll('.board.tight .hw.hot')]
          .map((e) => e.getAttribute('data-e'))
          .sort(),
        active: root.querySelector('.board.tight .act')?.getAttribute('data-node'),
        layout: [...root.querySelectorAll('.win,.player,.shot,.board.tight')].map((el) => {
          const r = el.getBoundingClientRect();
          return [r.x, r.y, r.width, r.height];
        }),
      }));
    await page.evaluate(() => document.fonts.ready);
    await page.clock.runFor(32);
    await page.locator('[data-hero-story].running').waitFor({ state: 'attached' });
    assert.equal(await button.getAttribute('aria-label'), 'Pause the story');
    await button.focus();
    await page.keyboard.press('Space');
    assert.equal(await button.getAttribute('aria-label'), 'Play the story');
    const first = await state();
    await page.clock.fastForward(6000);
    assert.deepEqual(await state(), first, 'Keyboard pause must hold the first frame');
    await page.keyboard.press('Enter');
    await page.evaluate(() =>
      window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' })
    );
    await page.clock.runFor(48);
    await page.waitForFunction(
      () => !document.querySelector('[data-hero-story]')?.classList.contains('running'),
      undefined,
      { polling: 50 }
    );
    await page.clock.fastForward(6000);
    assert.equal((await state()).picked, null, 'An offscreen story must not advance');
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    // IntersectionObserver delivery uses a real rendering update, not the mocked timer clock.
    await page.locator('[data-hero-story].running').waitFor({ state: 'attached' });
    const verify = async (scene: string, picked: string | null, edges: string[]) => {
      const actual = await state();
      assert.deepEqual(actual, { scene, picked, active: scene, edges, layout: first.layout });
    };
    const advance = async (ms: number, scene: string, picked: string | null, edges: string[]) => {
      await page.clock.fastForward(ms);
      await verify(scene, picked, edges);
    };
    await advance(2100, 'note', 'Unplug the laptop', ['a']);
    await advance(900, 'spread', null, ['a']);
    // Headless Chromium does not background tabs. Exercise the visibility signal explicitly.
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.clock.fastForward(10000);
    await verify('spread', null, ['a']);
    await page.evaluate(() => {
      Reflect.deleteProperty(document, 'hidden');
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await advance(2100, 'spread', 'Continue', ['a', 'b']);
    await advance(900, 'it', null, ['a', 'b']);
    await advance(2100, 'it', 'See what IT finds', ['a', 'b', 'c']);
    await advance(900, 'ok', null, ['a', 'b', 'c']);
    await advance(3400, 'note', null, []);
    await advance(2100, 'note', 'Pay the ransom', ['d']);
    await advance(900, 'more', null, ['d']);
    await advance(2100, 'more', 'Stop paying', ['d', 'e']);
    await advance(900, 'gone', null, ['d', 'e']);
    await advance(3400, 'note', null, []);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.reload();
    await button.waitFor();
    await page.clock.fastForward(24000);
    assert.equal(await button.getAttribute('aria-label'), 'Play the story');
    await verify('note', null, []);
    assert.equal(await hero.evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
    const cards = await hero.evaluate((root) => {
      const style = (selector: string) => getComputedStyle(root.querySelector(selector)!);
      const active = style('.board.tight .gn.act');
      const preview = style('.player');
      return {
        paired:
          active.backgroundColor === preview.backgroundColor &&
          active.boxShadow === preview.boxShadow,
        raised: active.boxShadow !== 'none',
        flat: style('.board.tight .gn:not(.act)').boxShadow === 'none',
        still: active.transform === 'none',
      };
    });
    assert.deepEqual(cards, { paired: true, raised: true, flat: true, still: true });
  } finally {
    await page.close();
  }
}
