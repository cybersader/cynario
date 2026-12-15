import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadScorm12BuildResources } from '../src/lib/learning/scorm12/buildResources';
import { GET as license } from '../src/pages/LICENSE.txt';
import { GET as notices } from '../src/pages/THIRD-PARTY-NOTICES.txt';

// Exercise the browser's resource list against the same static endpoints and public files
// in both the offline archive test and the local LMS emulator, without needing a site build.
export function loadLocalScorm12BuildResources() {
  return loadScorm12BuildResources(async (input) => {
    const path = String(input);
    if (path === '/LICENSE.txt') return license();
    if (path === '/THIRD-PARTY-NOTICES.txt') return notices();
    return new Response(new Uint8Array(await readFile(join('public', path))));
  });
}
