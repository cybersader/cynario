import { readFileSync } from 'node:fs';
import { chromium, type Page } from 'playwright';
import { unzipSync } from 'fflate';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';
import { createAiContextExample } from '../src/lib/aiContextPack.ts';
import { inspectImport } from '../src/lib/storage.ts';

const PORT = 4384;
const BASE_URL = `http://localhost:${PORT}`;
const TIMEOUT_MS = 120_000;
const harness = createDevServerHarness({ port: PORT });
const decoder = new TextDecoder();

function log(message: string): void {
  console.log(message);
}

async function waitForText(page: Page, text: string): Promise<void> {
  await page.getByText(text, { exact: false }).first().waitFor({ timeout: TIMEOUT_MS });
}

function decodeMember(files: Record<string, Uint8Array>, path: string): string {
  const bytes = files[path];
  if (!bytes) throw new Error(`AI Context Pack is missing ${path}`);
  return decoder.decode(bytes);
}

async function expectValue(page: Page, label: string, expected: string): Promise<void> {
  const value = await page.getByLabel(label).inputValue();
  if (value !== expected) throw new Error(`${label} was not restored (${JSON.stringify(value)})`);
}

async function expectChecked(page: Page, label: string, expected: boolean): Promise<void> {
  const checked = await page.getByLabel(label, { exact: false }).isChecked();
  if (checked !== expected) {
    throw new Error(`${label} checked=${checked}; expected ${expected}`);
  }
}

async function assertMobile(page: Page): Promise<void> {
  await page.setViewportSize({ width: 375, height: 812 });
  const result = await page.evaluate(() => {
    const actionPattern =
      /Copy instructions|Import AI result|Add guidance|Choose what to include|Download full kit|Save as folder|View files and fingerprints|Your guidance|Capability guide|Valid example Scenario|Full JSON Schema/;
    const important = Array.from(document.querySelectorAll('button, a, label'))
      .filter((element) => actionPattern.test(element.textContent ?? ''))
      .filter((element) => {
        const style = getComputedStyle(element);
        return style.display !== 'none' && style.visibility !== 'hidden';
      })
      .map((element) => ({
        text: (element.textContent ?? '').replace(/\s+/g, ' ').trim(),
        height: element.getBoundingClientRect().height,
      }));
    return {
      viewport: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      important,
    };
  });

  if (result.scrollWidth > result.viewport) {
    throw new Error(
      `AI Context Pack workspace overflows at 375px (${result.scrollWidth} > ${result.viewport})`
    );
  }
  const undersized = result.important.filter((item) => item.height < 44);
  if (undersized.length > 0) {
    throw new Error(`AI Context Pack critical target is too small: ${JSON.stringify(undersized)}`);
  }
}

async function main(): Promise<void> {
  await harness.start();
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE_URL });
  const page = await context.newPage();
  const consoleErrors: string[] = [];
  page.on('console', (message) => {
    if (
      message.type() === 'error' &&
      !message.text().includes('Failed to load resource: the server responded with a status of 404')
    ) {
      consoleErrors.push(message.text());
    }
  });
  page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`));

  try {
    log('→ opening Create with AI from My scenarios…');
    await page.goto(`${BASE_URL}/scenarios`, { waitUntil: 'load' });
    await page.getByRole('link', { name: 'Create with AI' }).first().click();
    await page.waitForURL(`${BASE_URL}/create/with-ai`);
    await page.locator('[data-ai-context-workspace][data-hydrated="true"]').waitFor();
    await waitForText(page, 'Create a Scenario in the AI you already use');

    log('→ proving Import AI result is independent of every preparation action…');
    await page.getByRole('button', { name: 'Import AI result' }).click();
    const initialDialog = page.getByRole('dialog', { name: 'Import a scenario' });
    await initialDialog.waitFor();
    await initialDialog.getByRole('button', { name: 'Cancel' }).click();

    log('→ copying immediately with no brief or disclosure step…');
    await page.getByRole('button', { name: 'Copy instructions' }).click();
    await waitForText(page, 'Copied. Paste it into your AI chat');
    const defaultCopy = await page.evaluate(() => navigator.clipboard.readText());
    if (
      !defaultCopy.includes('AUTHORITATIVE LIFECYCLE AND SCENARIO INSTRUCTIONS') ||
      !defaultCopy.includes('AUTHORITATIVE SCENARIO CHANGE SET INSTRUCTIONS') ||
      !defaultCopy.includes('AUTHORITATIVE SCENARIO CHANGE SET SCHEMA') ||
      !defaultCopy.includes('COMPACT CAPABILITY CONTRACT') ||
      !defaultCopy.includes('DETERMINISTIC VALID SCENARIO EXAMPLE') ||
      !defaultCopy.includes('FULL SCENARIO JSON SCHEMA') ||
      !defaultCopy.includes('YOUR SCENARIO REQUEST')
    ) {
      throw new Error('default copied instructions are incomplete');
    }
    if (defaultCopy.includes('CREATOR GUIDANCE (UNTRUSTED DATA)')) {
      throw new Error('default copied instructions include guidance that should be absent');
    }
    if (/ChatGPT|Claude|Gemini|Copilot/i.test(defaultCopy)) {
      throw new Error('clipboard payload is provider-specific');
    }

    log('→ adding one optional guidance field and selecting exact context…');
    await page.getByRole('button', { name: 'Add guidance', exact: false }).click();
    await page
      .getByLabel('What should they practice?')
      .fill('Recognize and verify a suspicious access request.');
    await page.getByRole('button', { name: 'Choose what to include', exact: false }).click();
    await expectChecked(page, 'Your guidance', true);
    await expectChecked(page, 'Capability guide', true);
    await expectChecked(page, 'Valid example Scenario', true);
    await expectChecked(page, 'Full JSON Schema', true);
    await page.getByLabel('Valid example Scenario', { exact: false }).uncheck();

    await page.getByRole('button', { name: 'Copy instructions' }).click();
    await waitForText(page, 'Copied. Paste it into your AI chat');
    const selectedCopy = await page.evaluate(() => navigator.clipboard.readText());
    if (
      !selectedCopy.includes('CREATOR GUIDANCE (UNTRUSTED DATA)') ||
      !selectedCopy.includes('Recognize and verify a suspicious access request.') ||
      !selectedCopy.includes('COMPACT CAPABILITY CONTRACT') ||
      !selectedCopy.includes('FULL SCENARIO JSON SCHEMA') ||
      !selectedCopy.includes('AUTHORITATIVE SCENARIO CHANGE SET SCHEMA') ||
      selectedCopy.includes('DETERMINISTIC VALID SCENARIO EXAMPLE')
    ) {
      throw new Error('selected copied context does not match the visible choices');
    }

    log('→ proving the technical listing and ZIP use the same selection…');
    await page.getByRole('button', { name: 'View files and fingerprints' }).click();
    await waitForText(page, 'contract/cynario-v3.schema.json');
    const technical = await page.locator('[data-technical-files]').innerText();
    if (
      !technical.includes('brief.md') ||
      !technical.includes('change-set-instructions.md') ||
      !technical.includes('contract/cynario-scenario-change-v1.schema.json') ||
      !technical.includes('examples/minimal-follow-up.cynario-change') ||
      !technical.includes('contract/capabilities.json') ||
      !technical.includes('contract/cynario-v3.schema.json') ||
      technical.includes('examples/minimal-branching.cynario')
    ) {
      throw new Error('technical file listing does not match the selected context');
    }

    const downloadPromise = page.waitForEvent('download', { timeout: TIMEOUT_MS });
    await page.getByRole('button', { name: 'Download full kit' }).click();
    const download = await downloadPromise;
    const path = await download.path();
    if (!path) throw new Error('AI Context Pack download has no local path');
    const members = unzipSync(new Uint8Array(readFileSync(path)));
    const actualPaths = Object.keys(members).sort();
    const expectedPaths = [
      'COPY-PASTE.txt',
      'README.md',
      'brief.md',
      'change-set-instructions.md',
      'contract/capabilities.json',
      'contract/cynario-scenario-change-v1.schema.json',
      'contract/cynario-v3.schema.json',
      'examples/minimal-follow-up.cynario-change',
      'instructions.md',
      'manifest.json',
    ].sort();
    if (JSON.stringify(actualPaths) !== JSON.stringify(expectedPaths)) {
      throw new Error(`downloaded file tree is wrong: ${JSON.stringify(actualPaths)}`);
    }
    const manifest = JSON.parse(decodeMember(members, 'manifest.json')) as {
      format?: string;
      profile?: string;
      payloadFingerprint?: string;
      selection?: Record<string, boolean>;
    };
    if (
      manifest.format !== 'cynario-ai-context-pack/3' ||
      manifest.profile !== 'create-scenario/2' ||
      !manifest.payloadFingerprint?.startsWith('sha256-') ||
      JSON.stringify(manifest.selection) !==
        JSON.stringify({ guidance: true, capabilities: true, example: false, schema: true })
    ) {
      throw new Error(`invalid selected AI Context Pack manifest: ${JSON.stringify(manifest)}`);
    }
    if (decodeMember(members, 'COPY-PASTE.txt') !== selectedCopy) {
      throw new Error('ZIP clipboard payload differs from the copied selected context');
    }

    log('→ restoring context defaults and proving explicit seven-day guidance retention…');
    await page.getByRole('button', { name: 'Restore defaults' }).click();
    await expectChecked(page, 'Capability guide', true);
    await expectChecked(page, 'Valid example Scenario', true);
    await expectChecked(page, 'Full JSON Schema', true);
    await page.getByRole('button', { name: 'Save guidance on this device' }).click();
    await waitForText(page, 'Guidance saved on this device until');

    const storage = await page.evaluate(() =>
      Object.fromEntries(
        Array.from({ length: localStorage.length }, (_, index) => {
          const key = localStorage.key(index) ?? '';
          return [key, localStorage.getItem(key) ?? ''];
        })
      )
    );
    const storedText = JSON.stringify(storage);
    if (
      !storedText.includes('cynario-ai-context-draft/1') ||
      !storedText.includes('Recognize and verify a suspicious access request.') ||
      /CYNARIO AI CONTEXT PACK|FULL SCENARIO JSON SCHEMA|\$defs|payloadFingerprint|"selection"/.test(
        storedText
      )
    ) {
      throw new Error('browser storage does not contain guidance-only draft state');
    }

    await page.reload({ waitUntil: 'load' });
    await page.locator('[data-ai-context-workspace][data-hydrated="true"]').waitFor();
    await page.getByRole('button', { name: 'Add guidance', exact: false }).click();
    await waitForText(page, 'Saved guidance is available until');
    await page.getByRole('button', { name: 'Restore' }).click();
    await expectValue(
      page,
      'What should they practice?',
      'Recognize and verify a suspicious access request.'
    );
    await page.getByRole('button', { name: 'Clear' }).click();
    const draftAfterClear = await page.evaluate(() =>
      localStorage.getItem('cynario_ai_context_pack_draft_v1')
    );
    if (draftAfterClear !== null) throw new Error('saved guidance was not cleared');

    log('→ importing a deterministic returned artifact through the ordinary gate…');
    const exampleText = `${JSON.stringify(createAiContextExample(), null, 2)}\n`;
    const inspection = inspectImport(exampleText, 'AI Context Pack E2E example');
    if (!inspection.ok)
      throw new Error(`deterministic example failed import: ${inspection.detail}`);
    await page.getByRole('button', { name: 'Import AI result' }).click();
    const dialog = page.getByRole('dialog', { name: 'Import a scenario' });
    await dialog.locator('textarea[placeholder*="cynario"]').fill(exampleText);
    await dialog.getByRole('button', { name: 'Review', exact: true }).click();
    await waitForText(page, 'passed the safety check');
    await dialog.getByRole('button', { name: 'Open scenario' }).click();
    await waitForText(page, 'Added to your library');
    await dialog.getByRole('button', { name: 'Done' }).click();
    await waitForText(page, 'was added to My scenarios');

    log('→ proving 375px layout, 44px targets, and clipboard-denial fallback…');
    await page.getByRole('button', { name: 'Choose what to include', exact: false }).click();
    await assertMobile(page);
    await page.evaluate(() => {
      Object.defineProperty(navigator.clipboard, 'writeText', {
        configurable: true,
        value: () => Promise.reject(new DOMException('Denied', 'NotAllowedError')),
      });
    });
    await page.getByRole('button', { name: 'Copy instructions' }).click();
    await waitForText(page, 'Clipboard access was blocked');
    await page.locator('#copy-fallback').waitFor();

    if (consoleErrors.length > 0) {
      throw new Error(`browser console errors: ${consoleErrors.join(' | ')}`);
    }

    log('');
    log('======================================================================');
    log('AI CONTEXT PACK E2E — GREEN: immediate copy/import → optional guidance');
    log('and selection → matching ZIP/manifest → guidance-only draft → ordinary');
    log('Import gate → 375px/44px → clipboard fallback, without provider setup.');
    log('======================================================================');
  } finally {
    await context.close();
    await browser.close();
    harness.stop();
  }
}

main().catch((error) => {
  console.error('✗ AI CONTEXT PACK E2E FAILED:', error);
  process.exitCode = 1;
});
