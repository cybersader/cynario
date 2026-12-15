import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { APP_THEME_OPTIONS, SYSTEM_THEME } from '../src/lib/theme/appTheme';

// Port of the approved appearance study's WCAG checker. Read production CSS and
// source instead of the study snapshots. The matrix tests app token roles, not
// scenario palettes, image content, or every possible rendered pixel.
type RGB = readonly number[];
type Palette = Record<string, RGB>;
type Pair = { fg: string; bg: string; ratio: number; minimum: number };
const inks = [
  'fg',
  'fg-muted',
  'fg-faint',
  'accent',
  'accent-strong',
  'success',
  'failure',
  'warning',
  'info',
];
const bases = ['canvas', 'surface', 'surface-2', 'inset'];
const washes = ['accent-tint', 'accent', 'success', 'failure', 'warning', 'info'];
const roles = [
  ...inks,
  ...bases,
  'accent-mark',
  'accent-tint',
  'accent-action',
  'accent-fg',
  'accent-action-fg',
  'border',
  'border-strong',
];
const graph = ['graph-start', 'graph-decision', 'graph-success', 'graph-failure', 'graph-neutral'];
const src = resolve(dirname(fileURLToPath(import.meta.url)), '../src');

function luminance(rgb: RGB): number {
  return rgb.reduce((total, channel, i) => {
    const c = channel / 255;
    return (
      total +
      [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
    );
  }, 0);
}

export function contrastRatio(a: RGB, b: RGB): number {
  const [low, high] = [luminance(a), luminance(b)].sort((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
}

const mix = (f: RGB, b: RGB, amount: number): RGB =>
  f.map((c, i) => c * amount + b[i] * (1 - amount));
const rgbIn = (block: string): Palette =>
  Object.fromEntries(
    [...block.matchAll(/--([\w-]+):\s*(\d+)\s+(\d+)\s+(\d+)\s*;/g)].map(([, key, ...channels]) => [
      key,
      channels.map(Number),
    ])
  );
const opacity = (suffix: string): number =>
  suffix.startsWith('[') ? Number(suffix.slice(1, -1)) : Number(suffix) / 100;
const parseUtility = (value: string): [string, number] => {
  const [role, alpha] = value.split('/');
  return [role, alpha ? opacity(alpha) : 1];
};

function readSource(dir: string): { path: string; text: string }[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'dev' ? [] : readSource(path);
    return /\.(svelte|astro|ts|css)$/.test(entry.name) && !entry.name.includes('.test.')
      ? [{ path, text: readFileSync(path, 'utf8') }]
      : [];
  });
}

function sourcePairs(sources: ReturnType<typeof readSource>) {
  const namedRoles = [...roles, 'white', 'black'].sort((a, b) => b.length - a.length).join('|');
  const utilities = new RegExp(
    `(?<![\\w/#-])((?:[\\w-]+:)*)!?(text|bg)-((?:${namedRoles})(?:/(?:\\[0?\\.\\d+\\]|\\d+))?)(?![-\\w/])`,
    'g'
  );
  const explicit = new Map<string, { fg: string; bg: string; label: string }>();
  for (const { path, text } of sources) {
    if (path.endsWith('.css')) continue;
    for (const literal of text.matchAll(/["'`]([!\w-][^`"'<>{};]*?)["'`]/g)) {
      const states: Record<string, { text?: string; bg?: string }> = { '': {} };
      for (const [, state, kind, value] of literal[1].matchAll(utilities)) {
        (states[state] ??= {})[kind as 'text' | 'bg'] = value;
      }
      // A nonsemantic variant can replace one of the base roles.
      for (const [, state, kind] of literal[1].matchAll(
        /(?<![\w-])((?:[\w-]+:)+)(text|bg)-(?:gray|zinc|slate|blue|red|green|orange|pink|yellow|purple|cyan|cynario)-\d+/g
      )) {
        (states[state] ??= {})[kind as 'text' | 'bg'] = undefined;
      }
      for (const [state, variant] of Object.entries(states)) {
        const { text: fg, bg } = { ...states[''], ...variant };
        const key = `${fg} ${bg} ${state}`;
        if (fg && bg && !explicit.has(key)) {
          explicit.set(key, { fg, bg, label: `${state || 'rest'} ${relative(src, path)}` });
        }
      }
    }
  }
  return explicit.values();
}

export function checkAppThemeContrast(): Record<string, Pair[]> {
  const css = readFileSync(join(src, 'styles/tokens.css'), 'utf8');
  const blocks = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]+)\}/g)];
  const shared = Object.assign(
    {},
    ...blocks.filter(([, selector]) => selector.trim() === ':root').map(([, , body]) => rgbIn(body))
  );
  const sources = readSource(src);
  const explicit = [...sourcePairs(sources)];
  const bgOpacity = new RegExp(
    `\\bbg-(${[...roles].sort((a, b) => b.length - a.length).join('|')})/(\\[0?\\.\\d+\\]|\\d+)`,
    'g'
  );
  const modifiers = new Map(roles.map((role) => [role, new Set<number>()]));
  for (const { text } of sources) {
    for (const [, role, alpha] of text.matchAll(bgOpacity))
      modifiers.get(role)!.add(opacity(alpha));
  }

  const results: Record<string, Pair[]> = {};
  for (const { value: name } of APP_THEME_OPTIONS) {
    if (name === 'system') continue;
    const rootSelector =
      name === 'light'
        ? ':root'
        : name === 'dark'
          ? ':root.dark'
          : `:root[data-app-theme="${name}"]`;
    const block = blocks.find(([, selector]) => {
      const selectors = selector
        .replaceAll("'", '"')
        .split(',')
        .map((s) => s.trim());
      return (
        selectors.includes(rootSelector) && selectors.includes(`[data-theme-swatch="${name}"]`)
      );
    });
    if (!block) throw new Error(`${name}: missing matching app and swatch palette in tokens.css`);
    const v: Palette = { ...shared, ...rgbIn(block[2]), white: [255, 255, 255], black: [0, 0, 0] };
    for (const role of [...roles, ...graph, 'graph-header-fg']) {
      if (!v[role] || v[role].some((c) => c > 255))
        throw new Error(`${name}: missing or invalid --${role}`);
    }
    const pairs: Pair[] = [];
    const add = (fg: string, bg: string, f = v[fg], b = v[bg], minimum = 4.5) => {
      pairs.push({ fg, bg, ratio: contrastRatio(f, b), minimum });
    };
    for (const base of bases) {
      for (const ink of inks) {
        add(ink, base);
        for (const wash of [...bases, ...washes, 'fg']) {
          for (const alpha of modifiers.get(wash)!) {
            if (!bases.includes(wash) && alpha > (wash === 'fg' ? 0.05 : 0.2)) continue;
            add(ink, `${wash}/${alpha} on ${base}`, v[ink], mix(v[wash], v[base], alpha));
          }
        }
      }
      for (const ink of ['accent', 'fg']) {
        add(ink, `accent/.25 on ${base}`, v[ink], mix(v.accent, v[base], 0.25));
      }
      add('fg/.85', base, mix(v.fg, v[base], 0.85));
      add('info/.70', base, mix(v.info, v[base], 0.7));
      for (const [ink, alpha] of [
        ['info', 0.18],
        ['warning', 0.16],
        ['success', 0.08],
        ['failure', 0.08],
      ] as const) {
        add(ink, `${ink}/${alpha} on ${base}`, v[ink], mix(v[ink], v[base], alpha));
      }
      for (const outline of ['border-strong', 'accent-action', 'accent-strong', 'accent-mark']) {
        add(outline, base, v[outline], v[base], 3);
      }
      for (const alpha of modifiers.get('accent-tint')!) {
        add(
          'accent-mark',
          `accent-tint/${alpha} on ${base}`,
          v['accent-mark'],
          mix(v['accent-tint'], v[base], alpha),
          3
        );
      }
      if (name === 'high-contrast') add('border', base, v.border, v[base], 3);
    }
    for (const [ink, fill] of [
      ['accent-action-fg', 'accent-action'],
      ['accent-fg', 'accent'],
      ['accent-fg', 'accent-strong'],
      ['surface', 'fg'],
      ['canvas', 'accent'],
      ['canvas', 'warning'],
    ]) {
      add(ink, fill);
    }
    for (const fill of graph) {
      add('graph-header-fg', fill);
      add(
        'graph-header-fg',
        `black/.15 on ${fill}`,
        v['graph-header-fg'],
        mix(v.black, v[fill], 0.15)
      );
    }
    for (const pair of explicit) {
      const [fg, fgAlpha] = parseUtility(pair.fg);
      const [bg, bgAlpha] = parseUtility(pair.bg);
      const backdrops =
        bgAlpha === 1 ? ['canvas'] : bg === 'black' && bgAlpha === 0.15 ? graph : bases;
      const samples =
        bg === 'black' && bgAlpha > 0.35 && bgAlpha < 1 ? [...backdrops, 'white'] : backdrops;
      for (const base of samples) {
        const back = mix(v[bg], v[base], bgAlpha);
        add(
          `${pair.fg} [${pair.label}]`,
          `${pair.bg} on ${base}`,
          mix(v[fg], back, fgAlpha),
          back,
          fg === 'accent-mark' ? 3 : 4.5
        );
      }
    }
    results[name] = pairs;
  }
  results['system (light device)'] = results[SYSTEM_THEME.light];
  results['system (dark device)'] = results[SYSTEM_THEME.dark];
  return results;
}

if (import.meta.url === pathToFileURL(resolve(process.argv[1] ?? '')).href) {
  for (const [theme, pairs] of Object.entries(checkAppThemeContrast())) {
    const text = pairs.filter((pair) => pair.minimum === 4.5);
    const worst = text.reduce((a, b) => (a.ratio <= b.ratio ? a : b));
    const failures = pairs.filter((pair) => pair.ratio < pair.minimum);
    console.log(
      `${theme}: ${pairs.length} checks, worst text ${worst.ratio.toFixed(3)}:1, ${failures.length} below AA`
    );
    for (const { fg, bg, ratio, minimum } of failures)
      console.error(`  ${fg} on ${bg}: ${ratio.toFixed(3)} < ${minimum}`);
    if (failures.length) process.exitCode = 1;
  }
}
