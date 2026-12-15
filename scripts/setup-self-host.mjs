#!/usr/bin/env bun
/**
 * Guided self-host setup — "either copy-and-pasting or easy script run files
 * that are GUIDED, with colors and prettiness, to set up your servers if
 * you're self-hosting" (the owner's ask, verbatim).
 *
 * All the actual building (the config, the compose/run/TrueNAS artifacts, the
 * next-steps + verify checklist) lives in the PURE module `src/lib/selfHostSetup.ts`
 * — reusing the app's real `validateDeployConfig` so the emitted config is
 * guaranteed to load the way this wizard says it will. This file is just the
 * thin interactive shell: prompts in, colored terminal + files out.
 *
 * Interactive:      bun run setup:self-host
 * Non-interactive:  bun run setup:self-host -- --non-interactive --flavor=compose \
 *                     --port=8080 --source-url=https://intranet.example/index.json
 * Flags:            --help
 *
 * Zero heavy deps — hand-rolled ANSI colors, node's own readline/fs.
 */
import { readFileSync, writeFileSync, existsSync, chmodSync, mkdirSync } from 'node:fs';
import { resolve, dirname, join, basename, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { randomBytes } from 'node:crypto';
import {
  DEFAULT_ANSWERS,
  FLAVOR_LABELS,
  DEPLOY_FLAVORS,
  buildSetup,
  checkProductName,
  checkAccent,
  checkLogoUrl,
  checkSourceUrl,
  checkSourceId,
  checkSourcePublicKey,
  checkTurnRealm,
  checkTurnUser,
  checkTurnPassword,
  checkRoomRelayAdmissionSecret,
} from '../src/lib/selfHostSetup.ts';

/** A random, printable long-term-credential password when the user didn't supply one. */
function generateTurnPassword() {
  return randomBytes(18).toString('base64url'); // 24 chars, no ':'/whitespace
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// ── hand-rolled ANSI colors (zero deps) ─────────────────────────────────────

const rawArgs = process.argv.slice(2);
const noColorFlag = rawArgs.includes('--no-color') || !!process.env.NO_COLOR;
const useColor = process.stdout.isTTY && !noColorFlag;

const CODE = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
};
function paint(code, s) {
  return useColor ? `${code}${s}${CODE.reset}` : s;
}
const bold = (s) => paint(CODE.bold, s);
const dim = (s) => paint(CODE.dim, s);
const red = (s) => paint(CODE.red, s);
const green = (s) => paint(CODE.green, s);
const yellow = (s) => paint(CODE.yellow, s);
const cyan = (s) => paint(CODE.cyan, s);
const magenta = (s) => paint(CODE.magenta, s);

function banner() {
  const line = '─'.repeat(58);
  console.log('');
  console.log(cyan(`  ${line}`));
  console.log(cyan('  ') + bold(magenta('Cynario')) + cyan(' — guided self-host setup'));
  console.log(cyan(`  ${line}`));
  console.log(
    dim(
      '  Zero infrastructure cost, maximum privacy. Answers below\n  become a ready cynario.config.json + deploy files — nothing\n  is sent anywhere.'
    )
  );
  console.log('');
}

function section(title) {
  console.log('\n' + bold(cyan(`▸ ${title}`)));
}

// ── flags ────────────────────────────────────────────────────────────────────

function parseFlags(argv) {
  const flags = { urlSources: [], sourceIds: [], sourcePublicKeys: [], sourceFiles: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') {
      flags.help = true;
      continue;
    }
    if (a === '--non-interactive') {
      flags.nonInteractive = true;
      continue;
    }
    if (a === '--yes' || a === '-y') {
      flags.yes = true;
      continue;
    }
    if (a === '--force') {
      flags.force = true;
      continue;
    }
    if (a === '--no-color') continue; // handled above, already consumed
    if (a === '--official-source') {
      flags.officialSourceEnabled = true;
      continue;
    }
    if (a === '--no-vocab') {
      flags.curatedVocab = false;
      continue;
    }
    if (a === '--with-tracker') {
      flags.withTracker = true;
      continue;
    }
    if (a === '--with-turn') {
      flags.withTurn = true;
      continue;
    }
    if (a === '--with-room-relay') {
      flags.withRoomRelay = true;
      continue;
    }
    const m = /^--([a-z-]+)=([\s\S]*)$/.exec(a);
    if (!m) {
      console.error(red(`Unrecognized argument: ${a} (see --help)`));
      process.exit(1);
    }
    const [, key, val] = m;
    switch (key) {
      case 'flavor':
        flags.flavor = val;
        break;
      case 'port':
        flags.port = Number(val);
        break;
      case 'tls':
        flags.tls = val;
        break;
      case 'product-name':
        flags.productName = val;
        break;
      case 'accent':
        flags.accent = val;
        break;
      case 'logo-url':
        flags.logoUrl = val;
        break;
      case 'source-url':
        flags.urlSources.push({ url: val, sourceKind: 'marketplace', flag: '--source-url' });
        break;
      case 'protected-source-url':
        flags.urlSources.push({
          url: val,
          sourceKind: 'protected',
          flag: '--protected-source-url',
        });
        break;
      case 'source-id':
        flags.sourceIds.push(val);
        break;
      case 'source-public-key':
        flags.sourcePublicKeys.push(val);
        break;
      case 'source-file':
        flags.sourceFiles.push(val);
        break;
      case 'theme':
        flags.theme = val;
        break;
      case 'out-dir':
        flags.outDir = val;
        break;
      case 'image-ref':
        flags.imageRef = val;
        break;
      case 'tracker-port':
        flags.trackerPort = Number(val);
        break;
      case 'turn-realm':
        flags.turnRealm = val;
        break;
      case 'turn-user':
        flags.turnUser = val;
        break;
      case 'turn-password':
        flags.turnPassword = val;
        break;
      case 'turn-external-ip':
        flags.turnExternalIp = val;
        break;
      case 'room-relay-port':
        flags.roomRelayPort = Number(val);
        break;
      case 'room-relay-admission-secret':
        flags.roomRelayAdmissionSecret = val;
        break;
      default:
        console.error(red(`Unknown flag: --${key} (see --help)`));
        process.exit(1);
    }
  }
  return flags;
}

function printHelp() {
  console.log(`
${bold('bun run setup:self-host')} — guided self-host setup for Cynario

${bold('Interactive (default):')}
  bun run setup:self-host

${bold('Non-interactive (scripting):')}
  bun run setup:self-host -- --non-interactive [flags]

${bold('Flags:')}
  --non-interactive          Skip all prompts; use flags + sensible defaults
  --flavor=<f>               ${DEPLOY_FLAVORS.join(' | ')}
  --port=<n>                 Host port (default 8080; proxy-sso always uses HTTPS 443)
  --tls=<none|proxy>         Is a TLS-terminating reverse proxy in front?
  --product-name=<str>       Branding: product name (clamped, no HTML)
  --accent=<"R G B">         Branding: accent token, e.g. "13 150 233"
  --logo-url=<url>           Branding: logo URL (root-relative or http(s))
  --source-url=<url>         Pin an org Marketplace index URL (repeatable)
  --protected-source-url=<url> Pin a password-protected bootstrap URL (repeatable)
  --source-id=<slug>         Stable ID for each source (URL sources first, then files)
  --source-public-key=<hex>  Pin an Ed25519 key for the matching URL source; signatures required
                             (repeat in URL-source order; omit an earlier key with an empty value)
  --source-file=<path>       Pin a bundle JSON file, inlined (repeatable)
  --official-source          Enable Cynario's own curated marketplace (off by default)
  --no-vocab                 Disable Cynario's curated tag vocabulary
  --theme=<light|dark>       Default theme (default dark)
  --image-ref=<ref>          Image reference for compose/run/TrueNAS output
  --out-dir=<dir>            Where to write files (default: current directory)

${bold('Optional relay add-ons')} (siblings to the app — defaults OFF; the public
Trystero trackers and no-TURN already work for most deploys — "hopefully
never" is a fine answer):
  --with-tracker             Emit a self-hosted signaling-tracker compose file + Dockerfile
  --tracker-port=<n>         Tracker host port (default 8000)
  --with-turn                Emit a self-hosted coturn TURN relay compose file + config
  --turn-realm=<str>         TURN realm, shown to clients (default your-org.example)
  --turn-user=<str>          TURN long-term-credential username (default cynario)
  --turn-password=<str>      TURN long-term-credential password (generated if omitted)
  --turn-external-ip=<ip>    Public IP clients reach the TURN relay on (set this in production!)
  --with-room-relay          Emit the boring relay (Excalidraw model) — an ALTERNATIVE to
                             --with-tracker, not an addition (it wins live-collab precedence)
  --room-relay-port=<n>      Room-relay host port (default 8787)
  --room-relay-admission-secret=<str>  Optional shared admission secret (blank = none)

  --yes, -y                  Skip overwrite confirmations
  --force                    Overwrite existing files without asking
  --no-color                 Disable ANSI colors
  --help                     This message
`);
}

// ── readline prompt helpers ─────────────────────────────────────────────────

function makeAsker(rl) {
  const question = (q) => new Promise((res) => rl.question(q, res));
  return {
    async ask(prompt, def) {
      const suffix = def !== undefined && def !== '' ? dim(` [${def}]`) : '';
      const a = (await question(`  ${prompt}${suffix}: `)).trim();
      return a || def || '';
    },
    async askValidated(prompt, def, validate) {
      for (;;) {
        const val = await this.ask(prompt, def);
        const err = validate(val);
        if (!err) return val;
        console.log('    ' + red(`✗ ${err}`));
      }
    },
    async askYesNo(prompt, defYes) {
      const suffix = defYes ? 'Y/n' : 'y/N';
      const a = (await question(`  ${prompt} ${dim(`[${suffix}]`)}: `)).trim().toLowerCase();
      if (!a) return defYes;
      return a === 'y' || a === 'yes';
    },
    async askChoice(prompt, choices, defIndex) {
      console.log(`  ${prompt}`);
      choices.forEach((c, i) => console.log(`    ${bold(String(i + 1))}) ${c}`));
      for (;;) {
        const a = (
          await question(dim(`  Choose [1-${choices.length}] [${defIndex + 1}]: `))
        ).trim();
        if (!a) return defIndex;
        const n = Number(a);
        if (Number.isInteger(n) && n >= 1 && n <= choices.length) return n - 1;
        console.log('    ' + red(`✗ Enter a number 1-${choices.length}`));
      }
    },
  };
}

// ── source collection (interactive) ─────────────────────────────────────────

function suggestedSourceId(label, fallback = 'source') {
  const slug = String(label)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 128)
    .replace(/[._-]+$/g, '');
  return slug || fallback;
}

function sourceIdError(value, sources) {
  const invalid = checkSourceId(value);
  if (invalid) return invalid;
  return sources.some((source) => source.id === value.trim())
    ? 'that source ID is already in use'
    : null;
}

async function collectSources(asker) {
  const sources = [];
  section('Org marketplace sources (optional)');
  console.log(
    dim(
      '  Pin an intranet index URL and/or an offline scenario bundle file.\n  Both are non-removable and pre-trusted once mounted.'
    )
  );

  while (await asker.askYesNo('Add a URL source?', false)) {
    const sourceKind =
      (await asker.askChoice(
        'Source format',
        ['Marketplace index (plaintext listings)', 'Protected source (password unlock)'],
        0
      )) === 0
        ? 'marketplace'
        : 'protected';
    const url = await asker.askValidated(
      sourceKind === 'protected' ? 'Protected bootstrap URL' : 'Index URL',
      '',
      (value) => checkSourceUrl(value, sourceKind)
    );
    const name = await asker.ask(
      'Display name',
      sourceKind === 'protected' ? 'Protected Training' : 'Org Marketplace'
    );
    const id = await asker.askValidated(
      'Stable source ID',
      suggestedSourceId(name || new URL(url).hostname),
      (value) => sourceIdError(value, sources)
    );
    const trust =
      (await asker.askChoice('Trust tier', ['org (IT-pinned)', 'community'], 0)) === 0
        ? 'org'
        : 'community';
    const publicKey = await asker.askValidated(
      'Publisher Ed25519 public key (optional; pinning requires signatures)',
      '',
      checkSourcePublicKey
    );
    sources.push({
      kind: 'url',
      id,
      url,
      name,
      trust,
      sourceKind,
      ...(publicKey
        ? { publicKey: publicKey.trim().toLowerCase(), integrityPolicy: 'signature-required' }
        : {}),
    });
  }

  while (await asker.askYesNo('Add a file-bundle source?', false)) {
    const path = await asker.askValidated(
      'Path to a bundle JSON (exported from Cynario)',
      '',
      (p) => {
        if (!p.trim()) return 'a path is required';
        const abs = resolve(process.cwd(), p);
        if (!existsSync(abs)) return `file not found: ${abs}`;
        try {
          JSON.parse(readFileSync(abs, 'utf8'));
        } catch {
          return 'not valid JSON';
        }
        return null;
      }
    );
    const abs = resolve(process.cwd(), path);
    const bundle = JSON.parse(readFileSync(abs, 'utf8'));
    const defaultName = basename(path, extname(path));
    const name = await asker.ask('Display name', defaultName);
    const id = await asker.askValidated('Stable source ID', suggestedSourceId(name), (value) =>
      sourceIdError(value, sources)
    );
    const trust =
      (await asker.askChoice('Trust tier', ['org (IT-pinned)', 'community'], 0)) === 0
        ? 'org'
        : 'community';
    sources.push({ kind: 'file', id, bundle, name, trust });
    console.log(
      '    ' + green(`✓ ${path} will be inlined (${JSON.stringify(bundle).length} bytes)`)
    );
  }

  return sources;
}

function sourcesFromFlags(flags) {
  const sources = [];
  const totalSources = flags.urlSources.length + flags.sourceFiles.length;
  if (flags.sourceIds.length > totalSources) {
    console.error(red('✗ --source-id has no matching source'));
    process.exit(1);
  }
  const useSourceId = (index, suggested) => {
    const rawId = flags.sourceIds[index] === undefined ? suggested : flags.sourceIds[index];
    const id = rawId.trim();
    const err = sourceIdError(id, sources);
    if (err) {
      console.error(red(`✗ --source-id=${id}: ${err}`));
      process.exit(1);
    }
    return id;
  };
  if (flags.sourcePublicKeys.length > flags.urlSources.length) {
    console.error(red('✗ --source-public-key has no matching URL source'));
    process.exit(1);
  }
  flags.urlSources.forEach(({ url, sourceKind, flag }, index) => {
    const err = checkSourceUrl(url, sourceKind);
    if (err) {
      console.error(red(`✗ ${flag}=${url}: ${err}`));
      process.exit(1);
    }
    const rawKey = flags.sourcePublicKeys[index] ?? '';
    const keyErr = checkSourcePublicKey(rawKey);
    if (keyErr) {
      console.error(red(`✗ --source-public-key=${rawKey}: ${keyErr}`));
      process.exit(1);
    }
    const publicKey = rawKey.trim().toLowerCase();
    const defaultName = sourceKind === 'protected' ? 'Protected Training' : 'Org Marketplace';
    const id = useSourceId(index, suggestedSourceId(new URL(url).hostname));
    sources.push({
      kind: 'url',
      id,
      url,
      name: defaultName,
      trust: 'org',
      sourceKind,
      ...(publicKey ? { publicKey, integrityPolicy: 'signature-required' } : {}),
    });
  });
  for (const [fileIndex, p] of flags.sourceFiles.entries()) {
    const abs = resolve(process.cwd(), p);
    if (!existsSync(abs)) {
      console.error(red(`✗ --source-file=${p}: file not found`));
      process.exit(1);
    }
    let bundle;
    try {
      bundle = JSON.parse(readFileSync(abs, 'utf8'));
    } catch {
      console.error(red(`✗ --source-file=${p}: not valid JSON`));
      process.exit(1);
    }
    const name = basename(p, extname(p));
    const id = useSourceId(flags.urlSources.length + fileIndex, suggestedSourceId(name));
    sources.push({ kind: 'file', id, bundle, name, trust: 'org' });
  }
  return sources;
}

// ── the interactive walkthrough ──────────────────────────────────────────────

async function runInteractive(flags) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const asker = makeAsker(rl);
  try {
    section('Deployment flavor');
    const flavorIdx = await asker.askChoice(
      'How are you deploying?',
      DEPLOY_FLAVORS.map((f) => FLAVOR_LABELS[f]),
      DEPLOY_FLAVORS.indexOf('compose')
    );
    const flavor = DEPLOY_FLAVORS[flavorIdx];

    section('Port + TLS posture');
    const port =
      flavor === 'proxy-sso'
        ? 443
        : Number(await asker.ask('Host port', String(DEFAULT_ANSWERS.port)));
    let tls = 'none';
    if (flavor === 'proxy-sso') {
      tls = 'proxy';
      console.log(dim('  (proxy-sso publishes Caddy on 80/443; the auth proxy stays internal)'));
    } else {
      tls = (await asker.askYesNo(
        'Is a TLS-terminating reverse proxy in front of this container?',
        false
      ))
        ? 'proxy'
        : 'none';
    }

    section('Branding (optional — Enter to skip)');
    const productName = await asker.askValidated('Product name', '', checkProductName);
    const accent = await asker.askValidated(
      'Accent color, as "R G B" (e.g. 13 150 233)',
      '',
      checkAccent
    );
    const logoUrl = await asker.askValidated('Logo URL', '', checkLogoUrl);

    const sources = await collectSources(asker);

    section('Marketplace defaults');
    const officialSourceEnabled = await asker.askYesNo(
      "Offer Cynario's own curated marketplace?",
      false
    );
    const curatedVocab = await asker.askYesNo("Enable Cynario's curated tag vocabulary?", true);
    const themeIdx = await asker.askChoice('Default theme', ['dark', 'light'], 0);
    const theme = themeIdx === 0 ? 'dark' : 'light';

    section('Optional relay add-ons (siblings to the app — default: neither)');
    console.log(
      dim(
        '  The public Trystero trackers and no-TURN already work for most deploys.\n  "Hopefully never" is a fine answer to both of these.'
      )
    );
    const withTracker = await asker.askYesNo('Self-host a signaling tracker?', false);
    const trackerPort = withTracker
      ? Number(await asker.ask('Tracker host port', String(DEFAULT_ANSWERS.trackerPort)))
      : DEFAULT_ANSWERS.trackerPort;
    const withTurn = await asker.askYesNo(
      'Self-host a coturn TURN relay (for hard-NAT WebRTC)?',
      false
    );
    let turnRealm = DEFAULT_ANSWERS.turnRealm;
    let turnUser = DEFAULT_ANSWERS.turnUser;
    let turnPassword = DEFAULT_ANSWERS.turnPassword;
    let turnExternalIp;
    let generatedTurnPassword = null;
    if (withTurn) {
      turnRealm = await asker.askValidated('TURN realm', DEFAULT_ANSWERS.turnRealm, checkTurnRealm);
      turnUser = await asker.askValidated('TURN username', DEFAULT_ANSWERS.turnUser, checkTurnUser);
      const useGenerated = await asker.askYesNo('Generate a random TURN password?', true);
      if (useGenerated) {
        turnPassword = generateTurnPassword();
        generatedTurnPassword = turnPassword;
      } else {
        turnPassword = await asker.askValidated('TURN password', '', checkTurnPassword);
      }
      turnExternalIp = await asker.ask(
        'Public IP clients reach this relay on (blank = fill in later)',
        ''
      );
    }

    console.log(
      dim(
        '\n  The boring relay (Excalidraw model) is an ALTERNATIVE to the signaling\n  tracker above, not an addition — it wins live-collaboration precedence if\n  you pick both. Prefer this over the tracker when you want live collab to\n  survive a hard corporate network with the least possible moving parts.'
      )
    );
    const withRoomRelay = await asker.askYesNo('Self-host the boring relay?', false);
    const roomRelayPort = withRoomRelay
      ? Number(await asker.ask('Room-relay host port', String(DEFAULT_ANSWERS.roomRelayPort)))
      : DEFAULT_ANSWERS.roomRelayPort;
    let roomRelayAdmissionSecret = DEFAULT_ANSWERS.roomRelayAdmissionSecret;
    if (withRoomRelay) {
      roomRelayAdmissionSecret = await asker.askValidated(
        'Shared admission secret (blank = anyone with the room id may connect)',
        '',
        checkRoomRelayAdmissionSecret
      );
    }

    return {
      ...DEFAULT_ANSWERS,
      flavor,
      port,
      tls,
      productName,
      accent,
      logoUrl,
      sources,
      officialSourceEnabled,
      curatedVocab,
      theme,
      imageRef: flags.imageRef || DEFAULT_ANSWERS.imageRef,
      withTracker,
      trackerPort,
      withTurn,
      turnRealm,
      turnUser,
      turnPassword,
      turnExternalIp: turnExternalIp || undefined,
      withRoomRelay,
      roomRelayPort,
      roomRelayAdmissionSecret,
      __generatedTurnPassword: generatedTurnPassword,
    };
  } finally {
    rl.close();
  }
}

function answersFromFlags(flags) {
  const flavor = flags.flavor || DEFAULT_ANSWERS.flavor;
  if (!DEPLOY_FLAVORS.includes(flavor)) {
    console.error(red(`✗ --flavor must be one of: ${DEPLOY_FLAVORS.join(', ')}`));
    process.exit(1);
  }
  if (flags.productName !== undefined) {
    const err = checkProductName(flags.productName);
    if (err) {
      console.error(red(`✗ --product-name: ${err}`));
      process.exit(1);
    }
  }
  if (flags.accent !== undefined) {
    const err = checkAccent(flags.accent);
    if (err) {
      console.error(red(`✗ --accent: ${err}`));
      process.exit(1);
    }
  }
  if (flags.logoUrl !== undefined) {
    const err = checkLogoUrl(flags.logoUrl);
    if (err) {
      console.error(red(`✗ --logo-url: ${err}`));
      process.exit(1);
    }
  }

  const withTurn = !!flags.withTurn;
  const turnRealm = flags.turnRealm ?? DEFAULT_ANSWERS.turnRealm;
  const turnUser = flags.turnUser ?? DEFAULT_ANSWERS.turnUser;
  let turnPassword = flags.turnPassword;
  let generatedTurnPassword = null;
  if (withTurn) {
    if (turnPassword === undefined) {
      turnPassword = generateTurnPassword();
      generatedTurnPassword = turnPassword;
    }
    const realmErr = checkTurnRealm(turnRealm);
    if (realmErr) {
      console.error(red(`✗ --turn-realm: ${realmErr}`));
      process.exit(1);
    }
    const userErr = checkTurnUser(turnUser);
    if (userErr) {
      console.error(red(`✗ --turn-user: ${userErr}`));
      process.exit(1);
    }
    const passErr = checkTurnPassword(turnPassword);
    if (passErr) {
      console.error(red(`✗ --turn-password: ${passErr}`));
      process.exit(1);
    }
  }

  const roomRelayAdmissionSecret =
    flags.roomRelayAdmissionSecret ?? DEFAULT_ANSWERS.roomRelayAdmissionSecret;
  if (flags.withRoomRelay) {
    const secretErr = checkRoomRelayAdmissionSecret(roomRelayAdmissionSecret);
    if (secretErr) {
      console.error(red(`✗ --room-relay-admission-secret: ${secretErr}`));
      process.exit(1);
    }
  }

  return {
    ...DEFAULT_ANSWERS,
    flavor,
    port: flavor === 'proxy-sso' ? 443 : (flags.port ?? DEFAULT_ANSWERS.port),
    tls: flags.tls === 'proxy' || flavor === 'proxy-sso' ? 'proxy' : 'none',
    productName: flags.productName,
    accent: flags.accent,
    logoUrl: flags.logoUrl,
    sources: sourcesFromFlags(flags),
    officialSourceEnabled: flags.officialSourceEnabled ?? DEFAULT_ANSWERS.officialSourceEnabled,
    curatedVocab: flags.curatedVocab ?? DEFAULT_ANSWERS.curatedVocab,
    theme: flags.theme === 'light' ? 'light' : DEFAULT_ANSWERS.theme,
    imageRef: flags.imageRef || DEFAULT_ANSWERS.imageRef,
    withTracker: !!flags.withTracker,
    trackerPort: flags.trackerPort ?? DEFAULT_ANSWERS.trackerPort,
    withTurn,
    turnRealm,
    turnUser,
    turnPassword: turnPassword ?? DEFAULT_ANSWERS.turnPassword,
    turnExternalIp: flags.turnExternalIp,
    withRoomRelay: !!flags.withRoomRelay,
    roomRelayPort: flags.roomRelayPort ?? DEFAULT_ANSWERS.roomRelayPort,
    roomRelayAdmissionSecret,
    // stashed for main() to print once, not part of the pure schema
    __generatedTurnPassword: generatedTurnPassword,
  };
}

// ── write files, idempotent + safe ───────────────────────────────────────────

/** Shared overwrite-confirmation gate for both generated `files` and copied
 * `copyFiles` below — one prompt/skip/force policy, not two. */
async function confirmOverwrite(name, target, flags) {
  if (!existsSync(target) || flags.force) return true;
  if (flags.nonInteractive) {
    console.log(yellow(`  ⚠ ${name} already exists — skipping (pass --force to overwrite).`));
    return false;
  }
  if (flags.yes) return true;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const overwrite = await new Promise((res) =>
    rl.question(yellow(`  ⚠ ${name} already exists. Overwrite? [y/N]: `), (a) => {
      rl.close();
      res(a.trim().toLowerCase() === 'y');
    })
  );
  if (!overwrite) console.log(dim(`    skipped ${name}`));
  return overwrite;
}

async function writeFiles(result, outDir, flags) {
  mkdirSync(outDir, { recursive: true });
  const written = [];
  const skipped = [];

  for (const [name, content] of Object.entries(result.files)) {
    const target = join(outDir, name);
    if (!(await confirmOverwrite(name, target, flags))) {
      skipped.push(name);
      continue;
    }
    writeFileSync(target, content, 'utf8');
    if (result.executableFiles.includes(name)) chmodSync(target, 0o755);
    written.push(name);
  }

  // `copyFiles`: output name -> REPO-RELATIVE source path (e.g. `server.mjs`
  // -> `relays/room-relay/server.mjs`). Copied byte-for-byte from THIS repo
  // checkout (`ROOT`) rather than re-emitted as a template string — see
  // `ROOM_RELAY_SERVER_SOURCE_PATH`'s doc comment in `selfHostSetup.ts` for
  // why the pure module hands back a path instead of the content itself.
  for (const [name, srcRelPath] of Object.entries(result.copyFiles ?? {})) {
    const target = join(outDir, name);
    if (!(await confirmOverwrite(name, target, flags))) {
      skipped.push(name);
      continue;
    }
    const srcAbsPath = join(ROOT, srcRelPath);
    if (!existsSync(srcAbsPath)) {
      console.log(
        yellow(
          `  ⚠ ${name}: source file missing at ${srcAbsPath} — skipping (is this a full checkout?).`
        )
      );
      skipped.push(name);
      continue;
    }
    writeFileSync(target, readFileSync(srcAbsPath, 'utf8'), 'utf8');
    written.push(name);
  }

  return { written, skipped };
}

// ── main ─────────────────────────────────────────────────────────────────────

async function main() {
  const flags = parseFlags(rawArgs);
  if (flags.help) {
    printHelp();
    return;
  }

  banner();

  const interactive = !flags.nonInteractive && process.stdin.isTTY;
  const rawAnswers = interactive ? await runInteractive(flags) : answersFromFlags(flags);
  const { __generatedTurnPassword, ...answers } = rawAnswers;

  section('Building your config');
  const result = await buildSetup(answers);

  if (result.warnings.length) {
    console.log(yellow('  Heads up — the real validator dropped a few things:'));
    for (const w of result.warnings) console.log(yellow(`    ⚠ ${w}`));
  } else {
    console.log(green('  ✓ Config validated cleanly — nothing was dropped.'));
  }

  const outDir = resolve(process.cwd(), flags.outDir || '.');
  section(`Writing files to ${outDir}`);
  const { written, skipped } = await writeFiles(result, outDir, flags);
  for (const name of written) console.log(green(`  ✓ ${name}`));
  for (const name of skipped) console.log(dim(`  – ${name} (skipped)`));

  if (__generatedTurnPassword) {
    console.log(
      yellow(
        `\n  ⚠ Generated a random TURN password (no --turn-password given): ${bold(__generatedTurnPassword)}`
      )
    );
    console.log(
      dim('    It is already written into turnserver.conf — save it somewhere safe too.')
    );
  }

  if (result.nextSteps.length) {
    section('Next steps');
    for (const step of result.nextSteps) console.log(`  ${cyan('$')} ${step}`);
  }

  section('Verify it works');
  for (const check of result.verifyChecklist) {
    console.log(`  ${bold(check.label)}`);
    if (check.command) console.log(`    ${cyan('$')} ${check.command}`);
    if (check.expect) console.log(`    ${dim('→ ' + check.expect)}`);
  }

  console.log('\n' + bold(green('  Done. Happy self-hosting.')) + '\n');
}

main().catch((err) => {
  console.error(red(`\nSetup failed: ${err?.message || err}`));
  process.exit(1);
});
