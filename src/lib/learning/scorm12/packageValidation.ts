import { unzipSync, type UnzipFileInfo } from 'fflate';
import {
  scorm12Identifiers,
  requireContentFingerprint,
  type ContentFingerprint,
} from './identifiers';
export { SCORM12_PACKAGE_LIMITS } from './paths';

import {
  assertSafePackagePath,
  assertUniqueSafePackagePaths,
  assertScorm12MemberSize,
  SCORM12_ASSET_MANIFEST_PATH,
  SCORM12_DESCRIPTOR_PATH,
  SCORM12_ENTRY_PATH,
  SCORM12_FONT_PATHS,
  SCORM12_LICENSE_PATH,
  SCORM12_MANIFEST_PATH,
  SCORM12_NOTICES_PATH,
  SCORM12_PACKAGE_LIMITS,
  SCORM12_SCENARIO_PATH,
} from './paths';

export interface PackageValidationResult {
  ok: boolean;
  errors: string[];
}

interface InspectedEntry extends UnzipFileInfo {
  materialize: boolean;
}

export function validateScorm12ManifestStructure(
  xml: string,
  fingerprint: ContentFingerprint,
  expectedFiles: readonly string[]
): PackageValidationResult {
  const errors: string[] = [];
  let paths: string[] = [];
  try {
    requireContentFingerprint(fingerprint);
    paths = [...expectedFiles].sort();
    assertUniqueSafePackagePaths(paths);
  } catch (error) {
    errors.push(error instanceof Error ? error.message : 'Invalid package inventory.');
    return { ok: false, errors };
  }

  const document = new DOMParser().parseFromString(xml, 'application/xml');
  if (document.querySelector('parsererror')) {
    return { ok: false, errors: ['imsmanifest.xml is not well-formed XML.'] };
  }
  const root = document.documentElement;
  if (
    root.localName !== 'manifest' ||
    root.namespaceURI !== 'http://www.imsproject.org/xsd/imscp_rootv1p1p2'
  ) {
    errors.push('Manifest root or IMS content-package namespace is incorrect.');
  }
  const ids = scorm12Identifiers(fingerprint);
  if (root.getAttribute('identifier') !== ids.manifest)
    errors.push('Manifest identifier is incorrect.');
  if (root.getAttribute('version') !== '1.0') errors.push('Manifest version must be 1.0.');
  if (
    root.getAttributeNS('http://www.w3.org/2001/XMLSchema-instance', 'schemaLocation') !==
    'http://www.imsproject.org/xsd/imscp_rootv1p1p2 imscp_rootv1p1p2.xsd http://www.adlnet.org/xsd/adlcp_rootv1p2 adlcp_rootv1p2.xsd'
  ) {
    errors.push('Manifest schemaLocation is incorrect.');
  }

  const organizationsContainers = directChildren(root, 'organizations');
  const resourcesContainers = directChildren(root, 'resources');
  if (organizationsContainers.length !== 1)
    errors.push('Manifest must contain exactly one organizations element.');
  if (resourcesContainers.length !== 1)
    errors.push('Manifest must contain exactly one resources element.');
  const organizations = organizationsContainers[0]
    ? directChildren(organizationsContainers[0], 'organization')
    : [];
  const resources = resourcesContainers[0]
    ? directChildren(resourcesContainers[0], 'resource')
    : [];
  if (organizations.length !== 1) errors.push('Manifest must contain exactly one organization.');
  if (resources.length !== 1) errors.push('Manifest must contain exactly one resource.');

  const organization = organizations[0];
  const resource = resources[0];
  const items = organization ? directChildren(organization, 'item') : [];
  if (items.length !== 1) errors.push('Manifest must contain exactly one item.');
  if (items[0] && directChildren(items[0], 'item').length > 0)
    errors.push('Manifest must not contain nested items.');
  if (organization?.getAttribute('identifier') !== ids.organization)
    errors.push('Organization identifier is incorrect.');
  if (organizationsContainers[0]?.getAttribute('default') !== ids.organization)
    errors.push('Default organization identifier is incorrect.');
  if (items[0]?.getAttribute('identifier') !== ids.item)
    errors.push('Item identifier is incorrect.');
  if (items[0]?.getAttribute('identifierref') !== ids.resource)
    errors.push('Item resource reference is incorrect.');
  if (resource?.getAttribute('identifier') !== ids.resource)
    errors.push('Resource identifier is incorrect.');
  if (
    resource?.getAttribute('type') !== 'webcontent' ||
    resource?.getAttribute('href') !== 'index.html'
  ) {
    errors.push('The single resource must be webcontent launching index.html.');
  }
  if (resource?.getAttributeNS('http://www.adlnet.org/xsd/adlcp_rootv1p2', 'scormtype') !== 'sco') {
    errors.push('The single resource must be an adlcp:scormtype="sco" resource.');
  }
  if (root.querySelector('dependency, prerequisites, masteryscore, sequencing')) {
    errors.push('Manifest contains a forbidden SCORM extension.');
  }

  const declared = resource
    ? directChildren(resource, 'file')
        .map((file) => file.getAttribute('href') ?? '')
        .sort()
    : [];
  if (declared.length !== paths.length || declared.some((path, index) => path !== paths[index])) {
    errors.push('Manifest file inventory does not exactly match package members.');
  }
  return { ok: errors.length === 0, errors };
}

export function validateScorm12PackageZip(
  bytes: Uint8Array,
  fingerprint: ContentFingerprint
): PackageValidationResult {
  if (bytes.length > SCORM12_PACKAGE_LIMITS.compressedBytes) {
    return { ok: false, errors: ['SCORM package exceeds the compressed byte limit.'] };
  }

  const errors: string[] = [];
  let inspected: Map<string, InspectedEntry>;
  try {
    inspected = inspectZipBeforeExtraction(bytes);
  } catch (error) {
    return {
      ok: false,
      errors: [
        error instanceof Error ? error.message : 'SCORM package ZIP could not be inspected.',
      ],
    };
  }

  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter(info) {
        const expected = inspected.get(info.name);
        if (
          !expected ||
          expected.size !== info.size ||
          expected.originalSize !== info.originalSize ||
          expected.compression !== info.compression
        ) {
          throw new Error('SCORM package metadata changed during extraction.');
        }
        return expected.materialize;
      },
    });
  } catch {
    return { ok: false, errors: ['SCORM package ZIP could not be read.'] };
  }

  const paths = [...inspected.keys()];
  const required = [
    SCORM12_MANIFEST_PATH,
    SCORM12_ENTRY_PATH,
    SCORM12_LICENSE_PATH,
    SCORM12_NOTICES_PATH,
    SCORM12_DESCRIPTOR_PATH,
    SCORM12_SCENARIO_PATH,
    SCORM12_ASSET_MANIFEST_PATH,
    ...SCORM12_FONT_PATHS,
  ];
  for (const path of required)
    if (!inspected.has(path)) errors.push(`SCORM package is missing ${path}.`);
  // A static host can return its HTML fallback with status 200 for a missing text file.
  for (const [path, heading] of [
    [SCORM12_LICENSE_PATH, 'Apache License'],
    [SCORM12_NOTICES_PATH, '# Third-party notices'],
  ]) {
    const bytes = files[path];
    if (
      bytes &&
      !new TextDecoder().decode(bytes.subarray(0, 128)).trimStart().startsWith(heading)
    ) {
      errors.push(`SCORM package contains an invalid ${path}.`);
    }
  }
  for (const [path, data] of Object.entries(files)) {
    if (data.length !== inspected.get(path)?.originalSize) {
      errors.push(`SCORM package member did not expand to its declared size: ${path}`);
    }
  }

  const manifestBytes = files[SCORM12_MANIFEST_PATH];
  if (manifestBytes) {
    let xml = '';
    try {
      xml = new TextDecoder('utf-8', { fatal: true }).decode(manifestBytes);
    } catch {
      errors.push('imsmanifest.xml is not valid UTF-8.');
    }
    if (xml) {
      const manifestResult = validateScorm12ManifestStructure(
        xml,
        fingerprint,
        paths.filter((path) => path !== SCORM12_MANIFEST_PATH)
      );
      errors.push(...manifestResult.errors);
    }
  }
  return { ok: errors.length === 0, errors };
}

function inspectZipBeforeExtraction(bytes: Uint8Array): Map<string, InspectedEntry> {
  const entries = new Map<string, InspectedEntry>();
  const folded = new Set<string>();
  let expandedBytes = 0;
  unzipSync(bytes, {
    filter(info) {
      if (entries.size >= SCORM12_PACKAGE_LIMITS.members) {
        throw new Error('SCORM package exceeds the member limit.');
      }
      assertSafePackagePath(info.name);
      const collisionKey = info.name.toLowerCase();
      if (entries.has(info.name) || folded.has(collisionKey)) {
        throw new Error(`SCORM package has a duplicate or colliding member: ${info.name}`);
      }
      if (info.compression !== 0 && info.compression !== 8) {
        throw new Error(`SCORM package member uses unsupported compression: ${info.name}`);
      }
      if (!Number.isSafeInteger(info.originalSize) || info.originalSize < 0) {
        throw new Error(`SCORM package member has invalid size metadata: ${info.name}`);
      }
      assertScorm12MemberSize(info.name, info.originalSize);
      expandedBytes += info.originalSize;
      if (expandedBytes > SCORM12_PACKAGE_LIMITS.expandedBytes) {
        throw new Error('SCORM package exceeds the expanded byte limit.');
      }
      entries.set(info.name, { ...info, materialize: true });
      folded.add(collisionKey);
      return false;
    },
  });
  assertUniqueSafePackagePaths([...entries.keys()]);
  return entries;
}

function directChildren(element: Element, localName: string): Element[] {
  return [...element.children].filter((child) => child.localName === localName);
}
