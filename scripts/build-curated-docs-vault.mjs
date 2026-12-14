/* global Buffer, console, process */
import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { lstat, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { editCuratedCopy } from './curated-docs-copy.mjs';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDirectory, '..');
const docsSiteRoot = path.join(projectRoot, 'docs-site');
const allowlistPath = path.join(docsSiteRoot, 'curated-notes.json');
const outputRoot = path.join(docsSiteRoot, '.curated-vault');
const manifestPath = path.join(docsSiteRoot, '.curated-vault-manifest.json');
const publicBase = '/cynario/open-trail';
const legacyGeneratedOutputs = [
  path.join(docsSiteRoot, 'src/content/docs/notes'),
  path.join(docsSiteRoot, 'public/notes'),
];

const rootPolicies = new Map([
  [
    'knowledge-base/01-working',
    {
      section: 'decisions',
      sourceName: /^(?:dd-|adr-).+\.md$/,
    },
  ],
  [
    'knowledge-base/02-learnings',
    {
      section: 'learnings',
      sourceName: /^(?!_README\.md$).+\.md$/,
    },
  ],
]);

const privateMarkers = [
  {
    label: 'publish/public disabled in frontmatter',
    pattern: /^(?:publish|public)\s*:\s*(?:false|no)\s*(?:#.*)?$/imu,
  },
  {
    label: 'private/confidential flag in frontmatter',
    pattern: /^(?:private|confidential)\s*:\s*(?:true|yes)\s*(?:#.*)?$/imu,
  },
  {
    label: 'private visibility/status in frontmatter',
    pattern:
      /^(?:visibility|status)\s*:\s*(?:private|internal(?:-only)?|confidential)\s*(?:#.*)?$/imu,
  },
  {
    label: 'private publication sentinel',
    pattern:
      /<!--\s*(?:private|internal-only|do not publish|not for publication|confidential)\s*-->/iu,
  },
  {
    label: 'do-not-publish statement',
    pattern: /^\s*(?:DO NOT PUBLISH|NOT FOR PUBLICATION|CONFIDENTIAL)\s*$/imu,
  },
];

await clearGeneratedOutput();

try {
  // A snapshot omits both source roots. Still emit an empty vault and manifest so the
  // plugin clears stale pages and the publication check can reject unexpected routes.
  // A partial checkout or an unreadable source must still pass the usual validation.
  const hasSources = [...rootPolicies.keys()].some((root) =>
    lstatSync(path.join(projectRoot, root), { throwIfNoEntry: false })
  );
  const config = hasSources ? await loadAllowlist() : { approvedRoots: [], notes: [] };
  const approvedRoots = await validateApprovedRoots(config.approvedRoots);
  const notes = await validateNotes(config.notes, approvedRoots);
  const wikiRouteMap = buildWikiRouteMap(notes);

  await mkdir(path.join(outputRoot, '.obsidian'), { recursive: true });
  await writeFile(path.join(outputRoot, '.obsidian', 'app.json'), '{}\n', 'utf8');

  const manifestFiles = [];

  for (const note of notes) {
    const destination = path.join(outputRoot, ...note.target.split('/'));
    const publicCopy = editCuratedCopy(note.target, note.text);
    const publishedContent = Buffer.from(rewriteWikiLinks(publicCopy, wikiRouteMap, note.source));
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, publishedContent);

    manifestFiles.push({
      source: note.source,
      target: note.target,
      bytes: publishedContent.byteLength,
      sha256: createHash('sha256').update(publishedContent).digest('hex'),
    });
  }

  const manifest = {
    version: 1,
    generatedAt: new Date().toISOString(),
    allowlist: hasSources
      ? path.relative(projectRoot, allowlistPath).split(path.sep).join('/')
      : null,
    vault: path.relative(projectRoot, outputRoot).split(path.sep).join('/'),
    approvedRoots: [...approvedRoots.keys()],
    fileCount: manifestFiles.length,
    files: manifestFiles,
  };

  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  console.log(
    hasSources
      ? `Staged ${manifest.fileCount} curated notes in ${manifest.vault}; manifest: ${path.relative(projectRoot, manifestPath)}`
      : 'Skipping curated notes: source directories are absent.'
  );
} catch (error) {
  await clearGeneratedOutput();
  console.error(
    `Curated docs staging failed: ${error instanceof Error ? error.message : String(error)}`
  );
  process.exitCode = 1;
}

async function clearGeneratedOutput() {
  await Promise.all([
    rm(outputRoot, { force: true, recursive: true }),
    rm(manifestPath, { force: true }),
    ...legacyGeneratedOutputs.map((generatedPath) =>
      rm(generatedPath, { force: true, recursive: true })
    ),
  ]);
}

async function loadAllowlist() {
  let raw;

  try {
    raw = await readFile(allowlistPath, 'utf8');
  } catch (error) {
    throw new Error(`cannot read ${path.relative(projectRoot, allowlistPath)}: ${error.message}`);
  }

  let config;

  try {
    config = JSON.parse(raw);
  } catch (error) {
    throw new Error(
      `invalid JSON in ${path.relative(projectRoot, allowlistPath)}: ${error.message}`
    );
  }

  if (!isPlainObject(config) || config.version !== 1) {
    throw new Error('allowlist must be an object with version 1');
  }

  const allowedKeys = new Set(['version', 'approvedRoots', 'notes']);
  const unknownKeys = Object.keys(config).filter((key) => !allowedKeys.has(key));
  if (unknownKeys.length > 0) {
    throw new Error(`allowlist contains unknown keys: ${unknownKeys.join(', ')}`);
  }

  if (!Array.isArray(config.approvedRoots) || config.approvedRoots.length === 0) {
    throw new Error('approvedRoots must be a non-empty array');
  }

  if (!Array.isArray(config.notes) || config.notes.length === 0) {
    throw new Error('notes must be a non-empty array');
  }

  return config;
}

async function validateApprovedRoots(configuredRoots) {
  const approvedRoots = new Map();
  const seenRoots = new Set();

  for (const configuredRoot of configuredRoots) {
    const root = validateRelativePath(configuredRoot, 'approved root');
    const duplicateKey = root.toLocaleLowerCase('en-US');

    if (seenRoots.has(duplicateKey)) {
      throw new Error(`duplicate approved root: ${root}`);
    }
    seenRoots.add(duplicateKey);

    const policy = rootPolicies.get(root);
    if (!policy) {
      throw new Error(
        `unapproved publication root: ${root}; permitted roots are ${[...rootPolicies.keys()].join(', ')}`
      );
    }

    const absoluteRoot = path.join(projectRoot, ...root.split('/'));
    const stats = await statRequired(absoluteRoot, `approved root ${root}`);
    if (!stats.isDirectory() || stats.isSymbolicLink()) {
      throw new Error(`approved root must be a real directory, not a symlink: ${root}`);
    }

    approvedRoots.set(root, {
      ...policy,
      absolute: absoluteRoot,
      real: await realpath(absoluteRoot),
    });
  }

  return approvedRoots;
}

async function validateNotes(configuredNotes, approvedRoots) {
  const seenSources = new Set();
  const seenTargets = new Set();
  const validatedNotes = [];

  for (const [index, configuredNote] of configuredNotes.entries()) {
    if (!isPlainObject(configuredNote)) {
      throw new Error(`notes[${index}] must be an object`);
    }

    const unknownKeys = Object.keys(configuredNote).filter(
      (key) => key !== 'source' && key !== 'target'
    );
    if (unknownKeys.length > 0) {
      throw new Error(`notes[${index}] contains unknown keys: ${unknownKeys.join(', ')}`);
    }

    const source = validateRelativePath(configuredNote.source, `notes[${index}].source`);
    const target = validateRelativePath(configuredNote.target, `notes[${index}].target`);

    rejectDuplicate(seenSources, source, 'source');
    rejectDuplicate(seenTargets, target, 'target');

    const rootEntry = [...approvedRoots.entries()].find(
      ([root]) => source.startsWith(`${root}/`) && source.length > root.length + 1
    );
    if (!rootEntry) {
      throw new Error(`source is outside the configured approved roots: ${source}`);
    }

    const [root, policy] = rootEntry;
    const sourceRelativeToRoot = source.slice(root.length + 1);
    if (sourceRelativeToRoot.includes('/') || !policy.sourceName.test(sourceRelativeToRoot)) {
      throw new Error(`source is not an approved ${policy.section} Markdown note: ${source}`);
    }

    if (!target.startsWith(`${policy.section}/`) || !target.endsWith('.md')) {
      throw new Error(
        `target for ${source} must be a Markdown file under ${policy.section}/: ${target}`
      );
    }

    const absoluteSource = path.join(projectRoot, ...source.split('/'));
    const stats = await statRequired(absoluteSource, `allowlisted source ${source}`);
    if (!stats.isFile() || stats.isSymbolicLink()) {
      throw new Error(`allowlisted source must be a real file, not a symlink: ${source}`);
    }

    const realSource = await realpath(absoluteSource);
    if (!isWithin(policy.real, realSource)) {
      throw new Error(`allowlisted source resolves outside its approved root: ${source}`);
    }

    const content = await readFile(absoluteSource);
    const text = content.toString('utf8');
    const frontmatter = getFrontmatter(text);

    for (const marker of privateMarkers) {
      const haystack = marker.pattern.source.includes('<!--') ? text : frontmatter;
      if (marker.pattern.test(haystack)) {
        throw new Error(`allowlisted source is private-marked (${marker.label}): ${source}`);
      }
    }

    validatedNotes.push({
      source,
      target,
      absoluteSource,
      content,
      text,
      title: getFrontmatterTitle(frontmatter),
    });
  }

  return validatedNotes;
}

function getFrontmatterTitle(frontmatter) {
  const title = frontmatter.match(/^title:\s*(.+?)\s*$/mu)?.[1]?.trim();
  return title?.replace(/^['"]|['"]$/gu, '') || null;
}

function stripMarkdownExtension(value) {
  return value.replace(/\.md$/iu, '');
}

function normalizeWikiAlias(value) {
  return stripMarkdownExtension(value.trim().replaceAll('\\', '/')).toLocaleLowerCase('en-US');
}

function buildWikiRouteMap(notes) {
  const aliases = new Map();
  const ambiguous = new Set();

  for (const note of notes) {
    const route = `${publicBase}/${stripMarkdownExtension(note.target)}/`;
    const candidates = [
      note.source,
      stripMarkdownExtension(note.source),
      path.posix.basename(note.source),
      stripMarkdownExtension(path.posix.basename(note.source)),
      note.target,
      stripMarkdownExtension(note.target),
      path.posix.basename(note.target),
      stripMarkdownExtension(path.posix.basename(note.target)),
      note.title,
    ].filter(Boolean);

    for (const candidate of candidates) {
      const alias = normalizeWikiAlias(candidate);
      if (!alias || ambiguous.has(alias)) continue;
      if (aliases.has(alias) && aliases.get(alias) !== route) {
        aliases.delete(alias);
        ambiguous.add(alias);
        continue;
      }
      aliases.set(alias, route);
    }
  }

  return aliases;
}

function rewriteWikiLinks(content, routeMap, source) {
  if (/!\[\[[^\]\n]+\]\]/u.test(content)) {
    throw new Error(`allowlisted source contains an unsupported Obsidian embed: ${source}`);
  }

  return content.replace(/\[\[([^\]\n]+)\]\]/gu, (_match, reference) => {
    const [rawTarget, explicitLabel] = reference.split('|', 2);
    const [target, heading] = rawTarget.split('#', 2);
    const route = routeMap.get(normalizeWikiAlias(target));
    const label = escapeMarkdownText(explicitLabel || wikiFallbackLabel(target));

    if (!route) return label;

    const headingSlug = heading ? slugifyWikiHeading(heading) : '';
    return `[${label}](${route}${headingSlug ? `#${headingSlug}` : ''})`;
  });
}

function wikiFallbackLabel(target) {
  return target.split('/').at(-1)?.replace(/\.md$/iu, '').replace(/[-_]+/gu, ' ') || target;
}

function escapeMarkdownText(value) {
  return value
    .replaceAll('\\', '\\\\')
    .replaceAll('`', '\\`')
    .replaceAll('*', '\\*')
    .replaceAll('_', '\\_')
    .replaceAll('[', '\\[')
    .replaceAll(']', '\\]')
    .replaceAll('<', '\\<')
    .replaceAll('>', '\\>');
}

function slugifyWikiHeading(value) {
  return value
    .trim()
    .toLocaleLowerCase('en-US')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/gu, '')
    .replace(/[^a-z0-9\s-]/gu, '')
    .replace(/\s+/gu, '-')
    .replace(/-+/gu, '-');
}

function validateRelativePath(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${label} must be a non-empty string`);
  }
  if (value !== value.trim() || value.includes('\\') || path.posix.isAbsolute(value)) {
    throw new Error(`${label} must be a normalized repository-relative POSIX path: ${value}`);
  }
  if (/^[A-Za-z]:/.test(value)) {
    throw new Error(`${label} must not be a drive-qualified path: ${value}`);
  }

  const segments = value.split('/');
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    throw new Error(`${label} contains empty or traversal segments: ${value}`);
  }
  if (path.posix.normalize(value) !== value) {
    throw new Error(`${label} is not normalized: ${value}`);
  }

  return value;
}

function rejectDuplicate(seen, value, kind) {
  const duplicateKey = value.toLocaleLowerCase('en-US');
  if (seen.has(duplicateKey)) {
    throw new Error(`duplicate allowlist ${kind}: ${value}`);
  }
  seen.add(duplicateKey);
}

async function statRequired(absolutePath, label) {
  try {
    return await lstat(absolutePath);
  } catch (error) {
    throw new Error(`${label} is missing or unreadable: ${error.message}`);
  }
}

function isWithin(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

function getFrontmatter(text) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u);
  return match?.[1] ?? '';
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
