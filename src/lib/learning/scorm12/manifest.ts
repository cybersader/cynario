import { scorm12Identifiers, type ContentFingerprint } from './identifiers';
import { assertUniqueSafePackagePaths, SCORM12_MANIFEST_PATH } from './paths';

function xmlText(value: string): string {
  if (!isXml10Text(value)) {
    throw new Error('Manifest title contains a character XML 1.0 cannot represent.');
  }
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export interface Scorm12ManifestInput {
  fingerprint: ContentFingerprint;
  title: string;
  packageFiles: readonly string[];
}

export function createScorm12Manifest(input: Scorm12ManifestInput): string {
  const paths = [...input.packageFiles].sort();
  assertUniqueSafePackagePaths(paths);
  if (paths.includes(SCORM12_MANIFEST_PATH)) {
    throw new Error('Manifest file inventory must exclude imsmanifest.xml.');
  }
  if (!paths.includes('index.html')) {
    throw new Error('SCORM package inventory is missing index.html.');
  }
  const ids = scorm12Identifiers(input.fingerprint);
  const title = xmlText(input.title);
  const files = paths.map((path) => `      <file href="${xmlText(path)}" />`).join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<manifest identifier="${ids.manifest}" version="1.0"
  xmlns="http://www.imsproject.org/xsd/imscp_rootv1p1p2"
  xmlns:adlcp="http://www.adlnet.org/xsd/adlcp_rootv1p2"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xsi:schemaLocation="http://www.imsproject.org/xsd/imscp_rootv1p1p2 imscp_rootv1p1p2.xsd http://www.adlnet.org/xsd/adlcp_rootv1p2 adlcp_rootv1p2.xsd">
  <organizations default="${ids.organization}">
    <organization identifier="${ids.organization}">
      <title>${title}</title>
      <item identifier="${ids.item}" identifierref="${ids.resource}">
        <title>${title}</title>
      </item>
    </organization>
  </organizations>
  <resources>
    <resource identifier="${ids.resource}" type="webcontent" adlcp:scormtype="sco" href="index.html">
${files}
    </resource>
  </resources>
</manifest>
`;
}

function isXml10Text(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code === 0x09 || code === 0x0a || code === 0x0d) continue;
    if (code >= 0x20 && code <= 0xd7ff) continue;
    if (code >= 0xe000 && code <= 0xfffd) continue;
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        index += 1;
        continue;
      }
    }
    return false;
  }
  return true;
}
