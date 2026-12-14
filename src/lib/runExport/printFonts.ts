/** The font faces printed slides and pages need, taken from the same @font-face rules the player
 * loads for slides (revealAssets LOCAL_FONT_STYLE: Inter, and JetBrains Mono for code), which
 * match the app's own faces in Layout.astro. Briefing slides and Presenter slides use the system
 * stack, which needs no face.
 *
 * The sandboxed preview document has `default-src 'none'`, so it cannot fetch fonts itself. The
 * parent reads the same-origin files once and adds them as binary faces, which no CSP fetch rule
 * covers. */
import { REVEAL_LOCAL_FONTS } from '@/lib/slides/revealAssets';

export interface PrintFontFace {
  readonly family: string;
  readonly url: string;
  readonly weight: string;
  readonly style: string;
  readonly unicodeRange?: string;
}

/** Read same-origin `/fonts/…` faces out of @font-face rules. Anything else is skipped. */
export function fontFacesFromCss(css: string): PrintFontFace[] {
  const faces: PrintFontFace[] = [];
  for (const [, body] of css.matchAll(/@font-face\s*{([^{}]*)}/g)) {
    const read = (name: string) =>
      new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`).exec(body)?.[1].trim();
    const family = read('font-family')?.replace(/^['"]|['"]$/g, '');
    const url = /url\(\s*['"]?(\/fonts\/[\w.-]+\.woff2)['"]?\s*\)/.exec(read('src') ?? '')?.[1];
    if (!family || !url) continue;
    const unicodeRange = read('unicode-range');
    faces.push({
      family,
      url,
      weight: read('font-weight') ?? '400',
      style: read('font-style') ?? 'normal',
      ...(unicodeRange ? { unicodeRange } : {}),
    });
  }
  return faces;
}

export const PRINT_FONT_FACES: readonly PrintFontFace[] = fontFacesFromCss(REVEAL_LOCAL_FONTS);

let files: Promise<ArrayBuffer[]> | undefined;

function readFaces() {
  files ??= Promise.all(
    PRINT_FONT_FACES.map(async ({ url }) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`font ${url}: ${response.status}`);
      return response.arrayBuffer();
    })
  ).catch((error) => {
    files = undefined;
    throw error;
  });
  return files;
}

/** Adds the player's slide fonts to a same-origin frame document. Resolves false when the fonts
 * are unavailable or slow, so callers print with the fallback stack rather than not at all. */
export async function addPrintFonts(win: Window, timeoutMs = 4000): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs);
  });
  try {
    return await Promise.race([late, addFaces(win)]);
  } finally {
    clearTimeout(timer);
  }
}

async function addFaces(win: Window): Promise<boolean> {
  try {
    const buffers = await readFaces();
    const Face = (win as Window & typeof globalThis).FontFace;
    const set = win.document.fonts;
    if (!Face || !set || !buffers.length) return false;
    const faces = buffers.map((data, i) => {
      const { family, weight, style, unicodeRange } = PRINT_FONT_FACES[i];
      return new Face(family, data, { weight, style, ...(unicodeRange ? { unicodeRange } : {}) });
    });
    await Promise.all(faces.map((face) => face.load()));
    for (const face of faces) set.add(face);
    return true;
  } catch {
    return false;
  }
}
