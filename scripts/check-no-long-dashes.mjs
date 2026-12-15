import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import ts from 'typescript';

const root = fileURLToPath(new URL('../', import.meta.url));
const [target, ...extra] = process.argv.slice(2);
if (!['app', 'docs'].includes(target) || extra.length) {
  console.error('Usage: bun scripts/check-no-long-dashes.mjs app|docs');
  process.exit(2);
}

const dash = /[\u2013\u2014]/gu;
const htmlEntity = /&(?:[mn]dash;|#(?:0*821[12](?!\d)|[xX]0*201[34](?![a-fA-F\d]));?)/g;
const htmlDash = new RegExp(`${dash.source}|${htmlEntity.source}`, 'u');
const jsDash = new RegExp(`${htmlDash.source}|\\\\u(?:201[34]|\\{0*201[34]\\})`, 'u');
const cssDash = /[\u2013\u2014]|\\0{0,2}201[34](?![a-f\d])/iu;
const copyAttributes = /^(?:alt|title|placeholder|label|aria-(?:label|description|valuetext))$/i;

// Vite hashes the filenames. Each exception resolves to one concrete emitted
// file and permits only the exact upstream tokens in their expected context.
const markdocTokens = [
  ['mcy:"м",mdash:', '"\u2014"', ',mDDot:"∺"'],
  ['ncy:"н",ndash:', '"\u2013"', ',nearhk:"⤤"'],
  ['replace(/(^|[^-])---(?=[^-]|$)/mg,', '"$1\u2014"', ')'],
  ['replace(/(^|\\s)--(?=\\s|$)/mg,', '"$1\u2013"', ')'],
  ['replace(/(^|[^-\\s])--(?=[^-\\s]|$)/mg,', '"$1\u2013"', ')'],
];
const markdownTokens = [
  ['rlm:"\u200f",ndash:', '"\u2013"', ',mdash:'],
  ['ndash:"\u2013",mdash:', '"\u2014"', ',lsquo:"‘"'],
];
const vendorExceptions = [
  {
    directory: 'assets',
    filename: /^markdoc\.[\w-]+\.js$/u,
    reason: 'Markdoc HTML entity mappings and inactive markdown-it typography replacements',
    tokens: markdocTokens,
  },
  {
    directory: 'scorm12-runtime/runtime',
    filename: /^entry-[\w-]+\.js$/u,
    reason: 'the same Markdoc and Markdown parser tokens embedded in the SCORM export',
    tokens: [...markdocTokens, ...markdownTokens],
  },
];

// Vendor tokens that Rollup may place in any hashed app chunk, depending on
// which entry points share the module. Each is matched by its exact literal in
// its surrounding context, and only where that signature appears once.
// - A developer-facing error thrown by Trystero's action wire when code
//   registers an invalid action name. It never reaches the UI.
// - The character-entities-html4 lookup table used by the Markdown parser. It
//   lands in a parser chunk or in a shared chunk such as runReportFormat.
const anywhereJsTokens = [
  {
    reason: 'Trystero developer error for an invalid action name, never shown to users',
    tokens: [['', '"action type must contain 1\u201332 UTF-8 bytes and no null characters"', '']],
  },
  {
    reason: 'character-entities-html4 lookup table used by the Markdown parser',
    tokens: markdownTokens,
  },
];

const buildDir = path.join(root, target === 'app' ? 'dist' : 'docs-site/dist');
const allowedJsTokens = new Map();
if (target === 'app') {
  for (const exception of vendorExceptions) {
    const directory = path.join(buildDir, exception.directory);
    if (!existsSync(directory)) continue;
    const names = readdirSync(directory).filter((name) => exception.filename.test(name));
    if (names.length === 1) {
      allowedJsTokens.set(`dist/${exception.directory}/${names[0]}`, exception);
    }
  }
}

let findings = 0;
let files = 0;

function scanText(file, line, text) {
  for (const match of text.matchAll(dash)) {
    const i = match.index;
    const context = text.slice(Math.max(0, i - 55), i + 56).replace(/\s+/gu, ' ');
    const code = match[0].codePointAt(0).toString(16);
    console.error(`${file}:${line}: U+${code}: ${context}`);
    findings++;
  }
}

function scanMarkup(file, source, isSvg) {
  if (!htmlDash.test(source)) return;
  // Parse as HTML so HTML entities decode as they do in the browser. Standalone
  // SVGs use the same markup traversal; no scripts or network resources run.
  const dom = new JSDOM(isSvg ? `<body>${source}</body>` : source, { includeNodeLocations: true });
  try {
    function visit(node) {
      const location = dom.nodeLocation(node);
      if (node.nodeType === 3) scanText(file, location?.startLine ?? 1, node.data);
      if (node.nodeType === 1) {
        if (['script', 'style'].includes(node.localName)) return;
        for (const { name, value } of node.attributes) {
          if (
            copyAttributes.test(name) ||
            (node.localName === 'input' && name === 'value') ||
            (node.localName === 'meta' && name === 'content')
          ) {
            scanText(file, location?.attrs?.[name]?.startLine ?? location?.startLine ?? 1, value);
          }
        }
      }
      for (const child of node.childNodes) visit(child);
      if (node.localName === 'template') visit(node.content);
    }
    visit(dom.window.document);
  } finally {
    dom.window.close();
  }
}

function decodeHtmlDash(text) {
  return text.replace(htmlEntity, (entity) =>
    /ndash|8211|2013/i.test(entity) ? '\u2013' : '\u2014'
  );
}

function scanJs(file, source) {
  if (!jsDash.test(source)) return;
  // Read actual JS string/template tokens, not comments, regular expressions,
  // or arbitrary spans between quote characters in minified code.
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  const exception = allowedJsTokens.get(file);
  const permitted = new Set();
  // Permit each token whose full signature appears exactly once; report
  // whether any matched.
  function permit(tokens) {
    let matched = false;
    for (const [before, token, after] of tokens) {
      const signature = before + token + after;
      const index = source.indexOf(signature);
      if (index !== -1 && index === source.lastIndexOf(signature)) {
        permitted.add(index + before.length);
        matched = true;
      }
    }
    return matched;
  }
  permit(exception?.tokens ?? []);
  const anywhereReasons = [];
  if (target === 'app') {
    for (const { reason, tokens } of anywhereJsTokens) {
      if (permit(tokens)) anywhereReasons.push(reason);
    }
  }
  let exempted = 0;
  function visit(node) {
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
      const text = decodeHtmlDash(node.text);
      if (/[\u2013\u2014]/u.test(text)) {
        const start = node.getStart(ast);
        if (permitted.has(start)) exempted++;
        else scanText(file, ast.getLineAndCharacterOfPosition(start).line + 1, text);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  if (exempted) {
    const reasons = [exception?.reason, ...anywhereReasons].filter(Boolean).join('; ');
    console.log(`${file}: ${exempted} non-copy token(s), ${reasons}.`);
  }
}

function scanCss(file, source) {
  if (!cssDash.test(source)) return;
  // Consume comments and quoted values as complete tokens. In CSS a Unicode
  // escape is up to six hex digits and can consume one trailing whitespace.
  const tokens = /\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/gu;
  for (const match of source.matchAll(tokens)) {
    if (match[0].startsWith('/*') || !cssDash.test(match[0])) continue;
    const text = match[0].replace(/\\(?:([a-f\d]{1,6})(?:\r\n|[\t\n\f\r ])?|([\s\S]))/giu,
      (_, hex, escape) => {
        if (!hex) return escape;
        const code = Number.parseInt(hex, 16);
        return code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd';
      }
    );
    scanText(file, source.slice(0, match.index).split('\n').length, text);
  }
}

function scanJson(file, source) {
  if (!jsDash.test(source)) return;
  // JSON uses the same escaped Unicode syntax as JS. Scan individual strings
  // (including keys) and keep their source line rather than reserializing.
  for (const match of source.matchAll(/"(?:\\[\s\S]|[^"\\])*"/gu)) {
    if (!jsDash.test(match[0])) continue;
    scanText(file, source.slice(0, match.index).split('\n').length, decodeHtmlDash(JSON.parse(match[0])));
  }
}

const scanners = new Map([
  ['.html', scanMarkup], ['.svg', (file, source) => scanMarkup(file, source, true)],
  ['.js', scanJs], ['.mjs', scanJs], ['.cjs', scanJs], ['.css', scanCss], ['.json', scanJson],
]);

function scan(file) {
  const scanner = scanners.get(path.extname(file));
  if (!scanner) return;
  files++;
  const relative = path.relative(root, file).split(path.sep).join('/');
  scanner(relative, readFileSync(file, 'utf8'));
}

function walk(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(file);
    else if (entry.isFile()) scan(file);
  }
}

walk(buildDir);
if (!files) throw new Error(`No built ${target} files found; build before checking.`);
if (target === 'app') {
  // Scan scenario JSON directly as well as through emitted bundles. Marketplace
  // examples defined in TS are included in the emitted JS scan above.
  const lib = path.join(root, 'src/lib');
  for (const name of readdirSync(lib).sort()) {
    if (/Scenario.*\.json$/u.test(name)) scan(path.join(lib, name));
  }
}

if (findings) {
  console.error(`Found ${findings} long dash occurrence(s) in the ${target} output.`);
  process.exitCode = 1;
} else {
  console.log(`No long dashes in ${files} ${target} files.`);
}
