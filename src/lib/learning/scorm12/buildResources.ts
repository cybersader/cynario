import type { Scorm12BuildResources } from './package';
import { SCORM12_FONT_PATHS, SCORM12_LICENSE_PATH, SCORM12_NOTICES_PATH } from './paths';

interface RuntimeResourceManifestV1 {
  format: 'cynario-scorm12-runtime/1';
  runtimeVersion: string;
  index: string;
  runtime: string[];
}

/** Load the compiled SCO runtime, locked fonts and release texts only when exporting. */
export async function loadScorm12BuildResources(
  fetcher: typeof globalThis.fetch = globalThis.fetch.bind(globalThis),
  base = '/scorm12-runtime/'
): Promise<Scorm12BuildResources> {
  const manifest = await fetchJson<RuntimeResourceManifestV1>(`${base}resources.json`, fetcher);
  if (
    manifest.format !== 'cynario-scorm12-runtime/1' ||
    !manifest.runtimeVersion ||
    manifest.index !== 'index.html' ||
    !Array.isArray(manifest.runtime) ||
    manifest.runtime.length === 0 ||
    !manifest.runtime.every((path) => /^runtime\/[A-Za-z0-9._-]+\.(?:js|css)$/.test(path))
  ) {
    throw new Error('The compiled SCORM runtime resource manifest is invalid.');
  }

  const [indexHtml, runtime, fonts, license, notices] = await Promise.all([
    fetchBytes(`${base}${manifest.index}`, fetcher),
    Promise.all(
      [...manifest.runtime]
        .sort()
        .map(async (path) => ({ path, bytes: await fetchBytes(`${base}${path}`, fetcher) }))
    ),
    Promise.all(
      SCORM12_FONT_PATHS.map(async (path) => ({
        path,
        bytes: await fetchBytes(`/${path}`, fetcher),
      }))
    ),
    fetchBytes(`/${SCORM12_LICENSE_PATH}`, fetcher),
    fetchBytes(`/${SCORM12_NOTICES_PATH}`, fetcher),
  ]);

  return {
    runtimeVersion: manifest.runtimeVersion,
    indexHtml,
    runtime,
    fonts,
    license,
    notices,
  };
}

async function fetchJson<T>(url: string, fetcher: typeof globalThis.fetch): Promise<T> {
  const response = await fetcher(url);
  if (!response.ok) throw new Error(`Could not load SCORM runtime resource ${url}.`);
  return (await response.json()) as T;
}

async function fetchBytes(url: string, fetcher: typeof globalThis.fetch): Promise<Uint8Array> {
  const response = await fetcher(url);
  if (!response.ok) throw new Error(`Could not load SCORM runtime resource ${url}.`);
  return new Uint8Array(await response.arrayBuffer());
}
