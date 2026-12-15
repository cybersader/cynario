#!/usr/bin/env node
/**
 * federation:publish — turn a directory of scenarios into a complete,
 * hostable federation source in ONE command.
 *
 * Plain mode preserves the existing marketplace-index/1 output. Protected mode
 * is explicit and emits only encrypted-marketplace/1 index metadata plus opaque
 * binary objects; passwords are acquired outside the process argument list.
 */
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  existsSync,
  readdirSync,
  realpathSync,
  lstatSync,
  unlinkSync,
} from 'node:fs';
import { resolve, join, extname, basename, dirname, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { etc as edEtc, getPublicKeyAsync } from '@noble/ed25519';
import { publishSource, parseScenarioFileText } from '../src/lib/federationPublish.ts';
import {
  assertProtectedPublisherPassphrase,
  publishProtectedSource,
} from '../src/lib/encryptedMarketplacePublish.ts';
import { generateProtectedPassphrase } from '../src/lib/protectedPassphrase.ts';
import { parseOptionalPublisherSourceIdentity } from '../src/lib/sourceIdentity.ts';
import {
  parseOptionalSourceLifecyclePublication,
  parseSourceLifecycleSequenceText,
} from '../src/lib/sourceLifecycle.ts';
import {
  ASSET_BUNDLE_IMPORT_LIMITS,
  isUnpackError,
  unpackScenarioBundle,
} from '../src/lib/assets/scenarioBundle.ts';
import { parseAssetRef } from '../src/lib/assets/assetRef.ts';
import { sniffCoverImageMimeType } from '../src/lib/assets/cover.ts';

const VALUE_FLAGS = new Set([
  'in',
  'out',
  'base-url',
  'name',
  'trust',
  'note',
  'key',
  'content-dir',
  'source-id',
  'revision',
  'key-id',
  'password-file',
  'lifecycle',
  'lifecycle-sequence',
  'successor-url',
  'reason',
  'stamped-at',
]);
const BOOLEAN_FLAGS = new Set(['force', 'protected', 'generate-passphrase', 'help', 'h']);
const rawArgs = process.argv.slice(2);
const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code, value) => (useColor ? `\x1b[${code}m${value}\x1b[0m` : value);
const bold = (value) => paint('1', value);
const dim = (value) => paint('2', value);
const green = (value) => paint('32', value);
const yellow = (value) => paint('33', value);
const red = (value) => paint('31', value);
const cyan = (value) => paint('36', value);
const MAX_RETAINED_PUBLIC_COVER_BYTES = 256 * 1024 * 1024;

export function parsePublisherArgs(argv) {
  const values = new Map();
  const booleans = new Set();
  let separatorSeen = false;

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--' && !separatorSeen) {
      separatorSeen = true;
      continue;
    }
    if (token === '-h') {
      if (booleans.has('help')) throw new Error('Duplicate option: --help');
      booleans.add('help');
      continue;
    }
    if (typeof token !== 'string' || !token.startsWith('--') || token.length <= 2) {
      throw new Error('Unexpected positional argument. Use --help for usage.');
    }

    const equalsIndex = token.indexOf('=');
    const name = token.slice(2, equalsIndex >= 0 ? equalsIndex : undefined);
    if (name === 'password') {
      throw new Error(
        '--password is intentionally unsupported; use a hidden prompt or --password-file.'
      );
    }
    if (!VALUE_FLAGS.has(name) && !BOOLEAN_FLAGS.has(name)) {
      throw new Error(`Unknown option: --${name}`);
    }
    if (values.has(name) || booleans.has(name)) throw new Error(`Duplicate option: --${name}`);

    if (BOOLEAN_FLAGS.has(name)) {
      if (equalsIndex >= 0) throw new Error(`Option --${name} does not accept a value.`);
      booleans.add(name);
      continue;
    }

    let value;
    if (equalsIndex >= 0) {
      value = token.slice(equalsIndex + 1);
    } else {
      value = argv[index + 1];
      if (typeof value !== 'string' || value.startsWith('--')) {
        throw new Error(`Option --${name} requires a value.`);
      }
      index += 1;
    }
    if (value.length === 0) throw new Error(`Option --${name} requires a non-empty value.`);
    values.set(name, value);
  }

  return {
    value: (name) => values.get(name),
    has: (name) => booleans.has(name),
  };
}

function printHelp() {
  console.log(`
${bold('bun run federation:publish')} — publish a directory of scenarios as a federation source

  bun run federation:publish -- --in <dir> --out <dir> --base-url <url> [flags]

Required:
  --in=<dir>         Directory of .cynario / .json / .cynario.zip exports (top-level)
  --out=<dir>        Where to write the source files (created if missing)
  --base-url=<url>   Absolute http(s) URL <out> will be hosted at

Optional plaintext mode:
  --name=<str>       Source display name (default: the --out directory's name)
  --trust=<t>        community (default) | org
  --note=<str>       One-line note shown on the source
  --source-id=<id>   Opaque publisher source label (optional with --revision)
  --revision=<id>    Opaque publisher revision label (optional with --source-id)
  --key=<path>       A federation:keygen keyfile — sign every entry with it
  --content-dir=<d>  Content subdirectory name (default: content)
                     Supply both identity flags together, or omit both

Signed lifecycle (plain or protected):
  --lifecycle=<state> active | deprecated | replaced | withdrawn
  --lifecycle-sequence=<n>
                     Positive publisher-managed sequence; increase when the notice changes
  --successor-url=<url>
                     Required only for replaced
  --reason=<text>    Optional one-line public publisher message
  --stamped-at=<utc> Optional exact UTC stamp (YYYY-MM-DDTHH:mm:ssZ)
                     Requires --key, --source-id, and --revision
                     Protected mode writes public lifecycle.json; reason and successor URL
                     are visible to anyone who can fetch the source URL

Protected mode:
  --protected        Emit encrypted-marketplace/1 + opaque .cynenc objects
  --source-id=<id>   Stable source identifier (required in protected mode)
  --revision=<id>    Publisher revision identifier (required in protected mode)
  --password-file=<path>
                     Read the password without putting it in shell history
  --generate-passphrase
                     Generate and print one high-entropy multiword passphrase once
  --key-id=<id>      Optional signature key identifier (requires --key)

  With neither protected password option, an interactive TTY prompts twice with
  input hidden. There is intentionally no --password VALUE option.

General:
  --force            Overwrite an existing, non-empty --out directory
  --help             This message

See: bun run federation:keygen  —  mint a signing identity first.
`);
}

export function readScenarioFiles(dir) {
  const abs = resolve(process.cwd(), dir);
  if (!existsSync(abs)) throw new Error(`--in directory not found: ${abs}`);
  const inputEntry = lstatSync(abs);
  if (!inputEntry.isDirectory()) throw new Error(`--in is not a directory: ${abs}`);
  const names = readdirSync(abs).filter(
    (name) => name.endsWith('.cynario.zip') || ['.cynario', '.json'].includes(extname(name))
  );
  if (names.length === 0) {
    throw new Error(`no .cynario/.json/.cynario.zip files found in ${abs}`);
  }
  const scenarios = [];
  const fileErrors = [];
  const assetWarnings = [];
  const assets = new Map();
  let retainedAssetBytes = 0;
  for (const name of names) {
    const inputPath = join(abs, name);
    let text;
    let bundleAssets = [];
    if (name.endsWith('.cynario.zip')) {
      const entry = lstatSync(inputPath);
      if (!entry.isFile()) {
        fileErrors.push({ file: name, reason: 'bundle input is not a regular file' });
        continue;
      }
      if (entry.size > ASSET_BUNDLE_IMPORT_LIMITS.compressedBytes) {
        fileErrors.push({
          file: name,
          reason: `bundle exceeds the ${ASSET_BUNDLE_IMPORT_LIMITS.compressedBytes}-byte compressed-size limit`,
        });
        continue;
      }
      const unpacked = unpackScenarioBundle(new Uint8Array(readFileSync(inputPath)));
      if (isUnpackError(unpacked)) {
        fileErrors.push({ file: name, reason: unpacked.error });
        continue;
      }
      text = unpacked.scenarioText;
      bundleAssets = unpacked.assets;
      if (unpacked.skipped > 0) {
        assetWarnings.push(
          `${name}: ${unpacked.skipped} asset member(s) failed bundle validation.`
        );
      }
    } else {
      text = readFileSync(inputPath, 'utf8');
    }

    const parsed = parseScenarioFileText(text);
    if (!parsed.ok) {
      fileErrors.push({ file: name, reason: parsed.reason });
      continue;
    }
    scenarios.push(parsed.scenario);

    const coverHash = parseAssetRef(parsed.scenario.meta?.cover?.image)?.hash;
    if (!coverHash || assets.has(coverHash)) continue;
    const coverAsset = bundleAssets.find((asset) => asset.hash === coverHash);
    if (!coverAsset) continue;

    const actualHash = createHash('sha256').update(coverAsset.bytes).digest('hex');
    if (actualHash !== coverHash) {
      assetWarnings.push(`${name}: asset ${coverHash} failed explicit SHA-256 verification.`);
      continue;
    }
    const coverType = sniffCoverImageMimeType(coverAsset.bytes);
    if (!coverType) {
      assetWarnings.push(`${name}: cover ${coverHash} is not a supported passive raster image.`);
      continue;
    }
    if (retainedAssetBytes + coverAsset.bytes.byteLength > MAX_RETAINED_PUBLIC_COVER_BYTES) {
      assetWarnings.push(
        `${name}: cover ${coverHash} was not retained because public cover inputs exceeded the ${MAX_RETAINED_PUBLIC_COVER_BYTES}-byte aggregate limit.`
      );
      continue;
    }

    assets.set(coverHash, new Blob([coverAsset.bytes.slice()], { type: coverType }));
    retainedAssetBytes += coverAsset.bytes.byteLength;
  }
  return { scenarios, fileErrors, assetWarnings, assets, dirAbs: abs };
}

async function loadIdentity(keyPath) {
  const abs = resolve(process.cwd(), keyPath);
  if (!existsSync(abs)) throw new Error(`--key file not found: ${abs}`);
  let record;
  try {
    record = JSON.parse(readFileSync(abs, 'utf8'));
  } catch {
    throw new Error(`--key file is not valid JSON: ${abs}`);
  }
  if (typeof record?.privateKey !== 'string' || typeof record?.publicKey !== 'string') {
    throw new Error(`--key file is missing privateKey/publicKey: ${abs}`);
  }
  if (!/^[0-9a-f]{64}$/.test(record.privateKey) || !/^[0-9a-f]{64}$/.test(record.publicKey)) {
    throw new Error(`--key file contains non-canonical Ed25519 key hex: ${abs}`);
  }
  const privateKey = edEtc.hexToBytes(record.privateKey);
  const publicKey = edEtc.hexToBytes(record.publicKey);
  if (privateKey.byteLength !== 32 || publicKey.byteLength !== 32) {
    throw new Error(`--key file contains an invalid Ed25519 key length: ${abs}`);
  }
  const derivedPublicKey = await getPublicKeyAsync(privateKey);
  let difference = 0;
  for (let index = 0; index < publicKey.byteLength; index += 1) {
    difference |= derivedPublicKey[index] ^ publicKey[index];
  }
  if (difference !== 0) {
    throw new Error(`--key file Ed25519 private/public keys do not match: ${abs}`);
  }
  return {
    privateKey,
    publicKey: record.publicKey,
    created: typeof record.created === 'string' ? record.created : '',
  };
}

export function removeOneTerminalNewline(value) {
  if (value.endsWith('\r\n')) return value.slice(0, -2);
  if (value.endsWith('\n') || value.endsWith('\r')) return value.slice(0, -1);
  return value;
}

export function readPublisherPasswordFile(passwordPath) {
  const abs = resolve(process.cwd(), passwordPath);
  if (!existsSync(abs)) throw new Error(`--password-file not found: ${abs}`);
  const entry = lstatSync(abs);
  if (!entry.isFile()) throw new Error(`--password-file is not a regular file: ${abs}`);
  let value;
  try {
    value = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(abs));
  } catch {
    throw new Error(`--password-file is not valid UTF-8: ${abs}`);
  }
  return removeOneTerminalNewline(value);
}

export const generatePublisherPassphrase = generateProtectedPassphrase;

async function readHiddenLine(prompt) {
  const input = process.stdin;
  const output = process.stdout;
  if (!input.isTTY || !output.isTTY || typeof input.setRawMode !== 'function') {
    throw new Error(
      'A hidden password prompt requires a TTY; use --password-file or --generate-passphrase.'
    );
  }

  output.write(prompt);
  input.setEncoding('utf8');
  input.setRawMode(true);
  input.resume();

  return await new Promise((resolvePassword, rejectPassword) => {
    let value = '';
    const cleanup = () => {
      input.removeListener('data', onData);
      input.setRawMode(false);
      input.pause();
      output.write('\n');
    };
    const finish = () => {
      cleanup();
      resolvePassword(value);
    };
    const abort = () => {
      cleanup();
      rejectPassword(new Error('Password entry cancelled.'));
    };
    const onData = (chunk) => {
      for (const character of String(chunk)) {
        if (character.charCodeAt(0) === 3) {
          abort();
          return;
        }
        if (character === '\r' || character === '\n') {
          finish();
          return;
        }
        if (character.charCodeAt(0) === 127 || character === '\b') {
          value = Array.from(value).slice(0, -1).join('');
          continue;
        }
        if (character >= ' ') value += character;
      }
    };
    input.on('data', onData);
  });
}

async function acquireProtectedPassphrase(options) {
  const passwordFile = options.value('password-file');
  const generated = options.has('generate-passphrase');
  if (passwordFile && generated) {
    throw new Error('--password-file and --generate-passphrase are mutually exclusive.');
  }

  let passphrase;
  if (passwordFile) {
    passphrase = readPublisherPasswordFile(passwordFile);
  } else if (generated) {
    passphrase = generatePublisherPassphrase();
    assertProtectedPublisherPassphrase(passphrase);
    console.log(yellow(`  Generated passphrase (shown once): ${passphrase}`));
    return passphrase;
  } else {
    const first = await readHiddenLine('  Protected passphrase: ');
    const second = await readHiddenLine('  Confirm passphrase:   ');
    if (first !== second) throw new Error('Protected passphrase confirmation did not match.');
    passphrase = first;
  }

  return assertProtectedPublisherPassphrase(passphrase);
}

function isWithinRoot(root, target) {
  const rel = relative(root, target);
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel));
}

/** Resolve one publisher file path without allowing it to escape the selected output root. */
export function resolveOutputTarget(root, filePath) {
  if (typeof filePath !== 'string' || filePath.length === 0) {
    throw new Error('publisher output path must be a non-empty string');
  }
  const hasControlCharacter = [...filePath].some(
    (character) => character.charCodeAt(0) <= 31 || character.charCodeAt(0) === 127
  );
  if (filePath.includes('\\') || isAbsolute(filePath) || hasControlCharacter) {
    throw new Error(`unsafe publisher output path: ${JSON.stringify(filePath)}`);
  }
  const segments = filePath.split('/');
  if (
    segments.some(
      (segment) => !segment || segment === '.' || segment === '..' || /^[a-zA-Z]:/.test(segment)
    )
  ) {
    throw new Error(`unsafe publisher output path segment: ${JSON.stringify(filePath)}`);
  }

  const rootAbs = resolve(root);
  const target = resolve(rootAbs, ...segments);
  if (target === rootAbs || !isWithinRoot(rootAbs, target)) {
    throw new Error(
      `publisher output target escapes the selected root: ${JSON.stringify(filePath)}`
    );
  }
  return target;
}

function ensureContainedParent(root, target, filePath) {
  const parent = dirname(target);
  const relParent = relative(root, parent);
  let current = root;
  for (const segment of relParent ? relParent.split(sep) : []) {
    current = join(current, segment);
    if (existsSync(current)) {
      const entry = lstatSync(current);
      if (entry.isSymbolicLink() || !entry.isDirectory()) {
        throw new Error(`refusing unsafe publisher output directory: ${JSON.stringify(filePath)}`);
      }
    } else {
      mkdirSync(current);
    }
  }

  const realParent = realpathSync(current);
  if (!isWithinRoot(root, realParent)) {
    throw new Error(
      `publisher output target escapes the selected root: ${JSON.stringify(filePath)}`
    );
  }
  return realParent;
}

function outputDirectoryState(outDir) {
  const abs = resolve(process.cwd(), outDir);
  if (!existsSync(abs)) return { abs, exists: false, entries: [] };
  const entry = lstatSync(abs);
  if (entry.isSymbolicLink() || !entry.isDirectory()) {
    throw new Error(`refusing unsafe --out directory: ${abs}`);
  }
  return {
    abs,
    exists: true,
    entries: readdirSync(abs).filter((name) => name !== '.gitkeep'),
  };
}

function assertOutputDirectoryAvailable(outDir, force) {
  const state = outputDirectoryState(outDir);
  if (state.entries.length > 0 && !force) {
    throw new Error(
      `${state.abs} already has content (${state.entries.length} entr${state.entries.length === 1 ? 'y' : 'ies'}) — pass --force to overwrite.`
    );
  }
}

export function writeOutput(outDir, files, force) {
  const initial = outputDirectoryState(outDir);
  if (initial.entries.length > 0 && !force) {
    throw new Error(
      `${initial.abs} already has content (${initial.entries.length} entr${initial.entries.length === 1 ? 'y' : 'ies'}) — pass --force to overwrite.`
    );
  }
  if (!initial.exists) mkdirSync(initial.abs, { recursive: true });
  const root = realpathSync(initial.abs);
  const planned = [];
  const seenPaths = new Set();

  for (const file of files) {
    if (seenPaths.has(file.path)) throw new Error(`duplicate publisher output path: ${file.path}`);
    seenPaths.add(file.path);
    const lexicalTarget = resolveOutputTarget(root, file.path);
    const realParent = ensureContainedParent(root, lexicalTarget, file.path);
    const target = join(realParent, basename(lexicalTarget));
    if (!isWithinRoot(root, target)) {
      throw new Error(
        `publisher output target escapes the selected root: ${JSON.stringify(file.path)}`
      );
    }
    if (existsSync(target)) {
      const existingTarget = lstatSync(target);
      if (existingTarget.isSymbolicLink() || !existingTarget.isFile()) {
        throw new Error(
          `refusing to overwrite unsafe publisher output target: ${JSON.stringify(file.path)}`
        );
      }
    }
    if (typeof file.content !== 'string' && !(file.content instanceof Uint8Array)) {
      throw new Error(`publisher output content is invalid for ${JSON.stringify(file.path)}`);
    }
    planned.push({ file, target });
  }

  for (const { file, target } of planned) {
    if (existsSync(target)) unlinkSync(target);
    if (typeof file.content === 'string') {
      writeFileSync(target, file.content, { encoding: 'utf8', flag: 'wx' });
    } else {
      writeFileSync(target, file.content, { flag: 'wx' });
    }
  }
  return initial.abs;
}

function lifecycleFromOptions(options) {
  const state = options.value('lifecycle');
  const ancillary = ['lifecycle-sequence', 'successor-url', 'reason', 'stamped-at'];
  if (state === undefined) {
    const unexpected = ancillary.find((name) => options.value(name) !== undefined);
    if (unexpected) throw new Error(`--${unexpected} requires --lifecycle.`);
    return undefined;
  }
  if (!options.value('key')) throw new Error('--lifecycle requires --key.');
  if (!options.value('source-id') || !options.value('revision')) {
    throw new Error('--lifecycle requires --source-id and --revision.');
  }
  const sequenceText = options.value('lifecycle-sequence');
  if (sequenceText === undefined) {
    throw new Error('--lifecycle requires --lifecycle-sequence.');
  }
  const sequence = parseSourceLifecycleSequenceText(sequenceText);
  const raw = {
    sequence: sequence ?? Number.NaN,
    state,
    ...(options.value('successor-url') === undefined
      ? {}
      : { successorUrl: options.value('successor-url') }),
    ...(options.value('reason') === undefined ? {} : { reason: options.value('reason') }),
    ...(options.value('stamped-at') === undefined
      ? {}
      : { stampedAt: options.value('stamped-at') }),
  };
  const parsed = parseOptionalSourceLifecyclePublication(raw, true);
  if (!parsed.ok) {
    throw new Error(`Invalid lifecycle flags: ${parsed.reason}.`);
  }
  return parsed.publication;
}

function validateModeOptions(options) {
  const protectedMode = options.has('protected');
  const trust = options.value('trust');
  if (trust !== undefined && trust !== 'community' && trust !== 'org') {
    throw new Error('--trust must be community or org.');
  }
  const lifecycle = lifecycleFromOptions(options);

  if (protectedMode) {
    if (options.value('content-dir'))
      throw new Error('--content-dir is not used in protected mode.');
    if (!options.value('source-id') || !options.value('revision')) {
      throw new Error('--source-id and --revision are required in protected mode.');
    }
    if (options.value('key-id') && !options.value('key')) {
      throw new Error('--key-id requires --key.');
    }
  } else {
    for (const name of ['key-id', 'password-file']) {
      if (options.value(name)) throw new Error(`--${name} requires --protected.`);
    }
    if (options.has('generate-passphrase')) {
      throw new Error('--generate-passphrase requires --protected.');
    }

    const sourceId = options.value('source-id');
    const revision = options.value('revision');
    const publisherIdentity = parseOptionalPublisherSourceIdentity(
      sourceId,
      revision,
      sourceId !== undefined,
      revision !== undefined
    );
    if (!publisherIdentity.ok) {
      if (publisherIdentity.reason === 'incomplete') {
        throw new Error('--source-id and --revision must be supplied together in plaintext mode.');
      }
      if (publisherIdentity.reason === 'invalid-source-id') {
        throw new Error(
          '--source-id must be a non-empty, control-free string of at most 256 characters.'
        );
      }
      throw new Error(
        '--revision must be a non-empty, control-free string of at most 256 characters.'
      );
    }
  }
  return { protectedMode, lifecycle };
}

async function main() {
  const options = parsePublisherArgs(rawArgs);
  if (options.has('help') || options.has('h')) {
    printHelp();
    return;
  }

  const inDir = options.value('in');
  const outDir = options.value('out');
  const baseUrl = options.value('base-url');
  if (!inDir || !outDir || !baseUrl) {
    throw new Error('--in, --out, and --base-url are all required (see --help).');
  }
  const { lifecycle } = validateModeOptions(options);
  assertOutputDirectoryAvailable(outDir, options.has('force'));
  const keyPath = options.value('key');
  const identity = keyPath ? await loadIdentity(keyPath) : null;

  console.log('');
  console.log(cyan('─'.repeat(58)));
  console.log(cyan('  ') + bold('Cynario') + cyan(' — federation:publish'));
  console.log(cyan('─'.repeat(58)));

  const { scenarios, fileErrors, assetWarnings, assets, dirAbs } = readScenarioFiles(inDir);
  console.log('');
  console.log(`  Read ${dim(dirAbs)}`);
  console.log(green(`  ✓ ${scenarios.length} scenario(s) parsed`));
  for (const error of fileErrors) {
    console.log(yellow(`  ⚠ skipped ${error.file}: ${error.reason}`));
  }
  for (const warning of assetWarnings) console.log(yellow(`  ⚠ ${warning}`));

  const name = options.value('name') || basename(resolve(process.cwd(), outDir));
  const trust = options.value('trust') || 'community';
  const note = options.value('note');

  if (options.has('protected')) {
    if (fileErrors.length > 0) {
      throw new Error(
        'Protected publishing refuses malformed input files; fix every skipped file.'
      );
    }
    const passphrase = await acquireProtectedPassphrase(options);
    const result = await publishProtectedSource(
      scenarios,
      {
        id: options.value('source-id'),
        revision: options.value('revision'),
        name,
        trust,
        note,
        ...(lifecycle ? { lifecycle } : {}),
      },
      baseUrl,
      {
        passphrase,
        identity,
        keyId: options.value('key-id'),
      }
    );
    const outAbs = writeOutput(outDir, result.files, options.has('force'));

    console.log('');
    for (const warning of result.warnings) console.log(yellow(`  ⚠ ${warning}`));
    console.log(green(`  ✓ protected ${result.catalog.entries.length} scenario(s) to ${outAbs}`));
    console.log(
      dim(
        `    ${result.files.length} file(s): index.json${result.lifecycle ? ' + lifecycle.json' : ''} + objects/`
      )
    );
    if (result.signed) {
      console.log(
        green(
          `  ✓ signed ${result.lifecycle ? 'bootstrap and lifecycle notice' : 'bootstrap'} with publisher key ${result.publicKey}`
        )
      );
    } else {
      console.log(dim('    unsigned (pass --key to sign — see bun run federation:keygen)'));
    }

    console.log('');
    console.log(bold('  Next steps'));
    console.log(
      `    ${cyan('$')} cd ${outAbs} && python3 -m http.server 8000   # or any static host`
    );
    console.log(`    Protected source bootstrap: ${bold(`${baseUrl}/index.json`)}`);
    console.log('    Distribute the passphrase separately from the bootstrap URL.');
    console.log('    Encrypted media objects are not included in protected publisher v1.');
    if (result.signed) {
      console.log(`    Pin the separately distributed publisher key: ${result.publicKey}`);
    }
    console.log('');
    return;
  }

  const contentDir = options.value('content-dir') || 'content';
  const result = await publishSource(
    scenarios,
    {
      name,
      trust,
      note,
      ...(options.value('source-id') !== undefined
        ? { sourceId: options.value('source-id'), revision: options.value('revision') }
        : {}),
      ...(lifecycle ? { lifecycle } : {}),
    },
    baseUrl,
    {
      identity,
      contentDir,
      resolveAsset: async (hash) => assets.get(hash) ?? null,
    }
  );

  console.log('');
  if (result.skipped.length) {
    console.log(yellow(`  ⚠ ${result.skipped.length} scenario(s) skipped:`));
    for (const skipped of result.skipped) {
      console.log(
        yellow(`      ${skipped.title ?? skipped.id ?? '(untitled)'}: ${skipped.reason}`)
      );
    }
  }
  if (result.warnings.length) {
    for (const warning of result.warnings) console.log(yellow(`  ⚠ ${warning}`));
  }
  if (result.index.entries.length === 0) {
    throw new Error('nothing publishable — every scenario was skipped.');
  }

  const outAbs = writeOutput(outDir, result.files, options.has('force'));

  console.log('');
  console.log(green(`  ✓ published ${result.index.entries.length} scenario(s) to ${outAbs}`));
  console.log(dim(`    ${result.files.length} file(s): index.json + ${contentDir}/`));
  if (result.signed) {
    console.log(
      green(
        `  ✓ signed Scenario content${result.index.source.lifecycle ? ' and lifecycle notice' : ''} with publisher key ${result.publicKey}`
      )
    );
  } else {
    console.log(dim('    unsigned (pass --key to sign — see bun run federation:keygen)'));
  }

  console.log('');
  console.log(bold('  Next steps'));
  console.log(
    `    ${cyan('$')} cd ${outAbs} && python3 -m http.server 8000   # or any static host`
  );
  console.log(`    Add as a source: ${bold(`${baseUrl}/index.json`)}`);
  console.log(`      → in Cynario: /marketplace/sources → "Add from a URL"`);
  if (result.signed) {
    console.log(`      → then "Pin a publisher key…" with: ${result.publicKey}`);
  }
  console.log('');
}

const isEntrypoint = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  main().catch((error) => {
    console.error(
      red(
        `\nfederation:publish failed: ${error instanceof Error ? error.message : 'unknown error'}`
      )
    );
    process.exitCode = 1;
  });
}
