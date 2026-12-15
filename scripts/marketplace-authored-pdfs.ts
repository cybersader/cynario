// Print every playable entry shipped on the actual Marketplace Examples shelf.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer';
import { parseDeck } from '../src/lib/slides/parseDeck';
import { getNodeOutputs, type Scenario } from '../src/types/scenario';

const server = createDevServerHarness({ port: 4513 });
const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
const faults: string[] = [];
try {
  await server.start();
  const browser = await chromium.launch();
  try {
    for (const [format, width] of [
      ['A4', 390],
      ['Letter', 1280],
    ] as const) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        serviceWorkers: 'block',
      });
      try {
        const external: string[] = [];
        await ctx.route('**/*', (r) => {
          if (new URL(r.request().url()).origin === server.baseUrl) return r.continue();
          external.push(r.request().url());
          return r.abort();
        });
        const page = await ctx.newPage();
        await page.goto(server.baseUrl + '/robots.txt');
        const entries: string[] = await page.evaluate(async () => {
          const path = '/src/lib/marketplace.ts';
          const { getExamplesCatalog } = await import(path);
          return getExamplesCatalog()
            .filter((e: { content?: unknown }) => !!e.content)
            .map((e: { id: string }) => e.id);
        });
        assert.ok(entries.length >= 3);
        for (const entry of entries) {
          await page.goto(server.baseUrl + '/robots.txt');
          const s: Scenario = await page.evaluate(async (id) => {
            const path = '/src/components/marketplace/actions.client.ts';
            const { performMarketplaceAction } = await import(path);
            return (await performMarketplaceAction('add', id, 'examples')).scenario;
          }, entry);
          const expected = s.nodes.flatMap((n) => {
            const parts =
              n.data.sceneMode === 'slides'
                ? parseDeck(n.data.content).slides.flatMap((slide) => slide.stack)
                : [{ content: n.data.content, note: undefined }];
            return parts.map((p, i) => ({
              title: n.data.title,
              heading: /^# (.+)$/m.exec(p.content)?.[1],
              note: p.note
                ?.split('\n')
                .map((x) => x.trim().replace(/^- /, ''))
                .find((x) => x.length > 35),
              choices:
                i === parts.length - 1
                  ? getNodeOutputs(n)
                      .map((o) => o.label?.trim())
                      .filter(Boolean)
                  : [],
            }));
          });
          await page.goto(`${server.baseUrl}/scenarios/detail/?id=${encodeURIComponent(s.id)}`);
          if (width < 1024) await page.getByRole('button', { name: 'More ways to work' }).click();
          await page.locator('summary[aria-label="Share and export"]').click();
          await page.evaluate(() => {
            window.print = () => {};
          });
          await page.locator('[data-authored-scenario-pdf]').click();
          const pages = page.locator('.authored-pdf-job article');
          await pages.first().waitFor({ state: 'attached' });
          assert.equal(await pages.count(), expected.length);
          const pdf = await page.pdf({ format, printBackground: true });
          const dir = process.env.VISUAL_PDF_DIR;
          if (dir) {
            mkdirSync(dir, { recursive: true });
            writeFileSync(join(dir, `${entry}-${format}.pdf`), pdf);
          }
          // Compare the reading order of the physical page, not the platform PDF paint order.
          const text = execFileSync('pdftotext', ['-', '-'], {
            input: pdf,
            encoding: 'utf8',
          });
          const sheets = text.trimEnd().split('\f').map(norm); // each authored surface starts a new sheet
          const missing: string[] = [];
          if (sheets.length !== expected.length)
            missing.push(`expected ${expected.length} physical sheets, got ${sheets.length}`);
          expected.forEach((p, i) => {
            const sheet = sheets[i] ?? '';
            for (const field of [p.title, p.heading, ...p.choices])
              if (field && !sheet.includes(norm(field))) missing.push(`#${i + 1} missing ${field}`);
            if (p.note && norm(text).includes(norm(p.note)))
              missing.push(`speaker note in PDF #${i + 1}`);
          });
          // A matching title alone must not pass for a lost body. Check representative material
          // from state-dependent scenes without certifying either side of the condition as played.
          const landmarks: Record<string, string[]> = {
            'Technical IR Tabletop': [
              'Discussion pace affects duration',
              'Technology supporting the work',
              'Customers and BranchLink',
              'Will you run the core-role check now?',
            ],
            'Phishing Triage: The Monday Inbox': [
              'The attacker now has your account',
              'Final score: [run value]',
            ],
            'Spot the Phish': [
              'You arrive at work and check your email',
              'You reported the phishing attempt',
            ],
          };
          for (const phrase of landmarks[s.meta.title] ?? [])
            if (!norm(text).includes(phrase)) missing.push(`missing body: ${phrase}`);
          const refused = sheets.filter((p) =>
            /visual preview unavailable|preview unavailable without/i.test(p)
          ).length;
          if (refused) missing.push(`${refused} page bodies replaced with unavailable notices`);
          assert.doesNotMatch(text, /<svg\b|<path\b|\{%|<!-- notes:|data:image\//i);
          const bbox = execFileSync('pdftotext', ['-bbox', '-', '-'], {
            input: pdf,
            encoding: 'utf8',
            maxBuffer: 12 * 1024 * 1024,
          });
          const dims = /<page width="([\d.]+)" height="([\d.]+)"/.exec(bbox)!;
          for (const [, x, y, x2, y2] of bbox.matchAll(
            /<word xMin="([\d.-]+)" yMin="([\d.-]+)" xMax="([\d.-]+)" yMax="([\d.-]+)"/g
          ))
            if (+x < 24 || +y < 24 || +x2 > +dims[1] - 24 || +y2 > +dims[2] - 24) {
              missing.push('text outside print margins');
              break;
            }
          console.log(
            `${format}, ${s.meta.title}: ${s.nodes.length} scenes, ${sheets.length} pages, ${refused} unavailable. ${missing.length ? missing.slice(0, 5).join('; ') : 'PASS'}`
          );
          if (missing.length) {
            // Public Marketplace fixtures only. Show what Poppler read on the first failing page.
            const first = missing.map((m) => /^#(\d+) missing /.exec(m)).find(Boolean);
            const index = first ? Number(first[1]) - 1 : 0;
            console.error(
              `Extracted sheet ${index + 1}: ${JSON.stringify(sheets[index]?.slice(0, 1200))}`
            );
            faults.push(
              `${format}, ${s.meta.title}: ${missing.length} findings: ${missing.slice(-3).join('; ')}`
            );
          }
        }
        assert.deepEqual(external, []);
      } finally {
        await ctx.close();
      }
    }
  } finally {
    await browser.close();
  }
} finally {
  server.stop();
}
assert.deepEqual(faults, []);
