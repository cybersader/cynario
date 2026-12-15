import { DEFAULT_VIDEO_MAX_BYTES } from '@/lib/assets/assetRef';

const SAFE_PACKAGE_PATH_RE = /^[A-Za-z0-9._/-]+$/;
const SAFE_SEGMENT_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const HASH_RE = /^[0-9a-f]{64}$/;

export const SCORM12_MANIFEST_PATH = 'imsmanifest.xml';
export const SCORM12_ENTRY_PATH = 'index.html';
export const SCORM12_LICENSE_PATH = 'LICENSE.txt';
export const SCORM12_NOTICES_PATH = 'THIRD-PARTY-NOTICES.txt';
export const SCORM12_DESCRIPTOR_PATH = 'content/package.json';
export const SCORM12_SCENARIO_PATH = 'content/scenario.json';
export const SCORM12_ASSET_MANIFEST_PATH = 'content/asset-manifest.json';

export const SCORM12_FONT_PATHS = [
  'fonts/inter-latin.woff2',
  'fonts/inter-latin-ext.woff2',
  'fonts/jetbrains-mono-latin.woff2',
  'fonts/jetbrains-mono-latin-ext.woff2',
] as const;

export const SCORM12_PACKAGE_LIMITS = Object.freeze({
  members: 512,
  pathChars: 240,
  segmentChars: 96,
  memberBytes: 200 * 1024 * 1024,
  expandedBytes: 512 * 1024 * 1024,
  compressedBytes: 512 * 1024 * 1024,
});

/** Shared by SCORM assembly and ZIP preflight, before member MIME is available. */
export function assertScorm12MemberSize(path: string, size: number): void {
  // Only canonical assets need video headroom; collection still enforces MIME-specific caps.
  const maxBytes = /^content\/assets\/[0-9a-f]{64}$/.test(path)
    ? DEFAULT_VIDEO_MAX_BYTES
    : SCORM12_PACKAGE_LIMITS.memberBytes;
  if (size > maxBytes) throw new Error(`SCORM package member is too large: ${path}`);
}

export function assertSafePackagePath(path: string): void {
  if (!path || path.length > SCORM12_PACKAGE_LIMITS.pathChars) {
    throw new Error('Package path is empty or too long.');
  }
  if (!SAFE_PACKAGE_PATH_RE.test(path) || path.startsWith('/') || path.includes('\\')) {
    throw new Error(`Unsafe package path: ${path}`);
  }
  const segments = path.split('/');
  if (
    segments.some(
      (segment) =>
        !segment ||
        segment === '.' ||
        segment === '..' ||
        segment.length > SCORM12_PACKAGE_LIMITS.segmentChars ||
        !SAFE_SEGMENT_RE.test(segment)
    )
  ) {
    throw new Error(`Unsafe package path: ${path}`);
  }
}

export function assertUniqueSafePackagePaths(paths: readonly string[]): void {
  if (paths.length > SCORM12_PACKAGE_LIMITS.members) {
    throw new Error(`Package has more than ${SCORM12_PACKAGE_LIMITS.members} members.`);
  }
  const seen = new Map<string, string>();
  for (const path of paths) {
    assertSafePackagePath(path);
    const collisionKey = path.toLowerCase();
    const collision = seen.get(collisionKey);
    if (collision) throw new Error(`Package path collides: ${collision} and ${path}`);
    seen.set(collisionKey, path);
  }
}

export function packageAssetPath(hash: string): `content/assets/${string}` {
  if (!HASH_RE.test(hash)) {
    throw new Error('Asset hash must be 64 lowercase hexadecimal characters.');
  }
  return `content/assets/${hash}`;
}

export function sanitizeScorm12Filename(title: string): string {
  const ascii = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96)
    .replace(/-+$/g, '');
  return `${ascii || 'scenario'}.scorm12.zip`;
}
