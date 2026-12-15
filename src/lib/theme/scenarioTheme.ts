/**
 * Scenario Theme — Slice 1 of the styled-content pipeline (dd-2026-07-06).
 *
 * A scenario carries a small, CONSTRAINED theme spec that overrides a subset of
 * the app's semantic CSS-var tokens (src/styles/tokens.css), scoped to the
 * per-Mode render root — so a scenario re-skins its OWN rendered content without
 * touching app chrome, and WITHOUT ever admitting an author CSS string.
 *
 * ── Trust boundary (feedback_security_passes) ──────────────────────────────
 * A theme spec may arrive from an imported / P2P scenario and is UNTRUSTED.
 * Every value is validated against a CLOSED vocabulary here; anything that fails
 * is DROPPED (fail-closed), so a hostile or garbled theme degrades to the
 * inherited app tokens — never to an injection. The theme is DATA (enums +
 * "r g b" channel triples), resolved into CSS custom properties by this trusted
 * app code — never a raw `style`/CSS string. `sanitize.ts` keeps `style`
 * forbidden as tag + attr; this module does not bypass that (it sets vars on a
 * trusted Svelte element, not on sanitized content).
 *
 * ── Forward-compat (owner mandate, research-doc §6) ────────────────────────
 * The spec is a VERSIONED contract. New roles / enums are append-only; a
 * removed or renamed field must coerce on load (see `coerceScenarioTheme`).
 * Bump `THEME_CONTRACT_VERSION` and add a coercion step rather than silently
 * breaking saved `.cynario` files.
 *
 * ── Extensibility (owner mandate) ──────────────────────────────────────────
 * This is DATA-DRIVEN: the overridable roles, font/radius/density vocabularies,
 * and the preset set are all arrays/maps below. Adding a role or a preset is an
 * append here — the same shape a construct registry will later take, co-located
 * with MODE_REGISTRY. The first *palette values* (the presets) are deliberately
 * PLACEHOLDERS the owner A/Bs live; the color model itself stays owner-gated.
 */

/** Contract version the theme spec is authored against. Bump on shape changes. */
export const THEME_CONTRACT_VERSION = 1;

// ── Palette roles ────────────────────────────────────────────────────────────
// A SAFE SUBSET of the tokens.css roles, exposed for scenario override.
// Append-only. Status roles (success/failure/warning/info) are intentionally
// NOT author-overridable yet — the player leans on their semantic meaning.
export const PALETTE_ROLES = [
  'canvas',
  'surface',
  'surface2',
  'inset',
  'border',
  'borderStrong',
  'fg',
  'fgMuted',
  'fgFaint',
  'accent',
  'accentStrong',
  'accentFg',
] as const;
export type PaletteRole = (typeof PALETTE_ROLES)[number];

/** role → the CSS custom property it drives (mirrors tokens.css). */
const ROLE_TO_VAR: Record<PaletteRole, string> = {
  canvas: '--canvas',
  surface: '--surface',
  surface2: '--surface-2',
  inset: '--inset',
  border: '--border',
  borderStrong: '--border-strong',
  fg: '--fg',
  fgMuted: '--fg-muted',
  fgFaint: '--fg-faint',
  accent: '--accent',
  accentStrong: '--accent-strong',
  accentFg: '--accent-fg',
};

// ── Non-color token vocabularies (closed enums) ──────────────────────────────
export const FONT_CHOICES = ['sans', 'serif', 'mono'] as const;
export type FontChoice = (typeof FONT_CHOICES)[number];
const FONT_STACK: Record<FontChoice, string> = {
  sans: 'Inter, ui-sans-serif, system-ui, sans-serif',
  serif: 'Georgia, Cambria, "Times New Roman", Times, serif',
  mono: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
};

export const RADIUS_CHOICES = ['none', 'sm', 'md', 'lg'] as const;
export type RadiusChoice = (typeof RADIUS_CHOICES)[number];
const RADIUS_VALUE: Record<RadiusChoice, string> = {
  none: '0px',
  sm: '0.375rem',
  md: '0.75rem',
  lg: '1rem',
};

export const DENSITY_CHOICES = ['compact', 'cozy', 'comfortable'] as const;
export type DensityChoice = (typeof DENSITY_CHOICES)[number];
const DENSITY_PAD: Record<DensityChoice, string> = {
  compact: '0.75rem',
  cozy: '1.25rem',
  comfortable: '1.75rem',
};

/** Palette overrides for a single light/dark mode (channel triples "r g b"). */
export type PaletteOverrides = Partial<Record<PaletteRole, string>>;

/** The scenario theme spec (persisted under `settings.theme`). All optional. */
export interface ScenarioTheme {
  /** Contract version this spec was authored against. */
  v?: number;
  /** Named preset id (from THEME_PRESETS); explicit fields layer on top. */
  preset?: string;
  font?: FontChoice;
  radius?: RadiusChoice;
  density?: DensityChoice;
  /** Palette overrides, per resolved mode. */
  light?: PaletteOverrides;
  dark?: PaletteOverrides;
}

// ── Preset registry (PLACEHOLDER palettes — owner A/Bs these live) ───────────
export interface ThemePreset {
  id: string;
  label: string;
  /** Short human blurb for the picker. */
  hint: string;
  theme: ScenarioTheme;
}

/**
 * Default preset set. These VALUES are placeholders to A/B against — NOT a
 * committed color model (that stays owner-gated per the landscape guide). Add a
 * preset by appending here; the picker + resolver pick it up with no other edit.
 */
export const THEME_PRESETS: ThemePreset[] = [
  {
    id: 'default',
    label: 'Default',
    hint: 'Inherit the app theme: no scenario override.',
    theme: {},
  },
  {
    id: 'slate',
    label: 'Slate',
    hint: 'Neutral, restrained: a muted slate accent.',
    theme: {
      font: 'sans',
      radius: 'md',
      density: 'cozy',
      light: { accent: '71 85 105', accentStrong: '51 65 85' },
      dark: { accent: '148 163 184', accentStrong: '203 213 225' },
    },
  },
  {
    id: 'warm',
    label: 'Warm',
    hint: 'Serif, softer surfaces, amber accent: a briefing-document feel.',
    theme: {
      font: 'serif',
      radius: 'lg',
      density: 'comfortable',
      light: { accent: '194 120 3', accentStrong: '146 90 2', surface: '255 251 245' },
      dark: { accent: '245 190 100', accentStrong: '250 210 140', surface: '30 27 22' },
    },
  },
  {
    id: 'contrast',
    label: 'High contrast',
    hint: 'Maximal legibility: hard edges, black/white accent.',
    theme: {
      font: 'sans',
      radius: 'none',
      density: 'cozy',
      light: { fg: '0 0 0', border: '0 0 0', accent: '0 0 0', accentFg: '255 255 255' },
      dark: { fg: '255 255 255', border: '255 255 255', accent: '255 255 255', accentFg: '0 0 0' },
    },
  },
];

// ── Validators (the fail-closed core) ────────────────────────────────────────

/**
 * Accept ONLY a colour VALUE: an "r g b" channel triple (0–255 each, the exact
 * format tokens.css uses) or a #hex, normalized to a channel triple. Everything
 * else → null (fail-closed): no `url()`, no `expression()`, no `;`, no `var()`,
 * no functions, no extra tokens. This is the whole trust boundary for colour.
 */
export function normalizeChannelTriple(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  const hex = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(s);
  if (hex) {
    let h = hex[1];
    if (h.length === 3)
      h = h
        .split('')
        .map((c) => c + c)
        .join('');
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    return `${r} ${g} ${b}`;
  }
  const m = /^(\d{1,3}) (\d{1,3}) (\d{1,3})$/.exec(s);
  if (!m) return null;
  const chans = [m[1], m[2], m[3]].map(Number);
  if (chans.some((c) => c < 0 || c > 255)) return null;
  return chans.join(' ');
}

function guard<T extends readonly string[]>(choices: T, v: unknown): T[number] | undefined {
  return typeof v === 'string' && (choices as readonly string[]).includes(v)
    ? (v as T[number])
    : undefined;
}

// ── Resolution → CSS custom properties ───────────────────────────────────────

/** Merge a preset (if named) under the explicit spec; explicit fields win. */
export function resolveScenarioTheme(theme: ScenarioTheme | undefined): ScenarioTheme {
  if (!theme) return {};
  const base = theme.preset ? (THEME_PRESETS.find((p) => p.id === theme.preset)?.theme ?? {}) : {};
  return {
    font: guard(FONT_CHOICES, theme.font) ?? base.font,
    radius: guard(RADIUS_CHOICES, theme.radius) ?? base.radius,
    density: guard(DENSITY_CHOICES, theme.density) ?? base.density,
    light: { ...base.light, ...theme.light },
    dark: { ...base.dark, ...theme.dark },
  };
}

/**
 * Build the CSS-var map for a resolved theme in a given mode. Fail-closed: only
 * validated values appear; an all-invalid theme yields `{}` (→ inherit app).
 */
export function scenarioThemeVars(
  theme: ScenarioTheme | undefined,
  mode: 'light' | 'dark'
): Record<string, string> {
  const t = resolveScenarioTheme(theme);
  const out: Record<string, string> = {};
  const palette = mode === 'dark' ? t.dark : t.light;
  if (palette) {
    for (const role of PALETTE_ROLES) {
      const val = normalizeChannelTriple(palette[role]);
      if (val) out[ROLE_TO_VAR[role]] = val;
    }
  }
  const font = guard(FONT_CHOICES, t.font);
  if (font) out['--font-scenario'] = FONT_STACK[font];
  const radius = guard(RADIUS_CHOICES, t.radius);
  if (radius) out['--radius-scenario'] = RADIUS_VALUE[radius];
  const density = guard(DENSITY_CHOICES, t.density);
  if (density) out['--pad-scenario'] = DENSITY_PAD[density];
  return out;
}

/**
 * Serialize the var map into an inline `style` string for the scope root.
 * Trusted app code (not sanitized content), so inline style here is legitimate.
 * Empty theme → '' (the scope adds nothing, content inherits app tokens).
 */
export function scenarioThemeStyle(
  theme: ScenarioTheme | undefined,
  mode: 'light' | 'dark'
): string {
  const vars = scenarioThemeVars(theme, mode);
  const decls = Object.entries(vars).map(([k, v]) => `${k}: ${v}`);
  // Apply the scenario font to the whole scoped subtree when set.
  if (vars['--font-scenario']) decls.push('font-family: var(--font-scenario)');
  return decls.join('; ');
}

/** True when a theme actually produces overrides in at least one mode. */
export function themeHasEffect(theme: ScenarioTheme | undefined): boolean {
  return (
    Object.keys(scenarioThemeVars(theme, 'light')).length > 0 ||
    Object.keys(scenarioThemeVars(theme, 'dark')).length > 0
  );
}

// ── Load-time coercion (validation + legacy/forward-compat) ──────────────────

function coercePalette(raw: unknown): PaletteOverrides | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const out: PaletteOverrides = {};
  for (const role of PALETTE_ROLES) {
    const val = normalizeChannelTriple(r[role]);
    if (val) out[role] = val;
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * Validate + normalize a possibly-untrusted / legacy theme value from a loaded
 * scenario into a safe `ScenarioTheme` (or undefined). Legacy `theme: string`
 * (a bare preset id) coerces to `{ preset }`; anything unrecognized is dropped.
 * Returns undefined when nothing valid survives (so we don't persist noise).
 */
export function coerceScenarioTheme(raw: unknown): ScenarioTheme | undefined {
  if (raw == null) return undefined;
  if (typeof raw === 'string') {
    return THEME_PRESETS.some((p) => p.id === raw)
      ? { v: THEME_CONTRACT_VERSION, preset: raw }
      : undefined;
  }
  if (typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const out: ScenarioTheme = { v: THEME_CONTRACT_VERSION };
  if (typeof r.preset === 'string' && THEME_PRESETS.some((p) => p.id === r.preset))
    out.preset = r.preset;
  const font = guard(FONT_CHOICES, r.font);
  if (font) out.font = font;
  const radius = guard(RADIUS_CHOICES, r.radius);
  if (radius) out.radius = radius;
  const density = guard(DENSITY_CHOICES, r.density);
  if (density) out.density = density;
  const light = coercePalette(r.light);
  if (light) out.light = light;
  const dark = coercePalette(r.dark);
  if (dark) out.dark = dark;
  return out.preset || out.font || out.radius || out.density || out.light || out.dark
    ? out
    : undefined;
}
