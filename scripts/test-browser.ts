/**
 * Interactive Playwright Test Browser
 *
 * Run with: bun scripts/test-browser.ts
 *
 * This opens a visible browser window for testing.
 * You can interact with it manually OR paste commands from Claude.
 */

import { chromium, type Page, type Browser } from 'playwright';
import * as readline from 'readline';
import * as fs from 'fs';
import * as path from 'path';

let browser: Browser;
let page: Page;

// Log file for Claude to read
const logFile = path.join(process.cwd(), 'test-logs.txt');
fs.writeFileSync(logFile, `=== Test Session Started: ${new Date().toISOString()} ===\n`);

function log(message: string) {
  const entry = `[${new Date().toISOString()}] ${message}\n`;
  console.log(message);
  fs.appendFileSync(logFile, entry);
}

async function setup() {
  log('🚀 Launching browser...');

  browser = await chromium.launch({
    headless: false, // Visible browser!
    slowMo: 100, // Slow down actions so you can see them
    // Use Linux Chromium, not Windows Chrome
    args: ['--no-sandbox', '--disable-gpu'],
  });

  page = await browser.newPage();
  await page.setViewportSize({ width: 1400, height: 900 });

  // Navigate to the builder
  await page.goto('http://localhost:4321/builder');
  log('✅ Browser ready at http://localhost:4321/builder');
  log('');
  log('📋 Paste commands from Claude, or type your own:');
  log('   Examples:');
  log('   - click("+ Decision")');
  log('   - press("ControlOrMeta+z")');
  log('   - type("#title", "My Node")');
  log('   - snapshot()');
  log('   - errors()');
  log('   - quit()');
  log('');
  log(`📄 Logs written to: ${logFile}`);
}

// Simple command helpers
const commands: Record<string, Function> = {
  // Click a button or element by text
  async click(text: string) {
    await page
      .getByRole('button', { name: text })
      .click()
      .catch(async () => {
        await page.getByText(text).click();
      });
    log(`✅ Clicked: ${text}`);
  },

  // Press a key combo
  async press(key: string) {
    await page.keyboard.press(key);
    log(`✅ Pressed: ${key}`);
  },

  // Type into focused element or selector
  async type(selectorOrText: string, text?: string) {
    if (text) {
      await page.locator(selectorOrText).fill(text);
    } else {
      await page.keyboard.type(selectorOrText);
    }
    log(`✅ Typed: ${text || selectorOrText}`);
  },

  // Get page snapshot (accessibility tree)
  async snapshot() {
    const snapshot = await page.accessibility.snapshot();
    const snapshotStr = JSON.stringify(snapshot, null, 2);
    log('📸 Snapshot:');
    log(snapshotStr.slice(0, 3000) + (snapshotStr.length > 3000 ? '...' : ''));
  },

  // Get console errors
  async errors() {
    log('🔍 Watching for errors... (errors will print as they occur)');
  },

  // Navigate to URL
  async goto(url: string) {
    await page.goto(url);
    log(`✅ Navigated to: ${url}`);
  },

  // Quit
  async quit() {
    log('👋 Browser closed');
    await browser.close();
    process.exit(0);
  },
};

// Capture console messages and errors
function setupConsoleCapture() {
  page.on('console', (msg) => {
    const type = msg.type();
    if (type === 'error') {
      log(`❌ Console Error: ${msg.text()}`);
    } else if (type === 'warning') {
      log(`⚠️ Console Warn: ${msg.text()}`);
    }
    // Log all console messages to file (but only errors/warnings to stdout)
    fs.appendFileSync(logFile, `[CONSOLE ${type.toUpperCase()}] ${msg.text()}\n`);
  });

  page.on('pageerror', (err) => {
    log(`❌ Page Error: ${err.message}`);
  });
}

// Simple REPL
async function repl() {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: '> ',
  });

  rl.prompt();

  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) {
      rl.prompt();
      return;
    }

    try {
      // Parse command like: click("+ Decision") or press("ControlOrMeta+z")
      const match = trimmed.match(/^(\w+)\((.*)\)$/);
      if (match) {
        const [, cmd, argsStr] = match;
        // Parse arguments (simple string args)
        const args = argsStr
          .split(',')
          .map((a) => a.trim())
          .map((a) => a.replace(/^["']|["']$/g, ''))
          .filter((a) => a);

        if (commands[cmd]) {
          await commands[cmd](...args);
        } else {
          console.log(`❓ Unknown command: ${cmd}`);
        }
      } else if (trimmed === 'quit' || trimmed === 'exit') {
        await commands.quit();
      } else {
        // Try to eval as raw Playwright
        log('💡 Tip: Use command format like click("text") or press("key")');
      }
    } catch (err: any) {
      log(`❌ Error: ${err.message}`);
    }

    rl.prompt();
  });
}

// Main
async function main() {
  await setup();
  setupConsoleCapture();
  await repl();
}

main().catch(console.error);
