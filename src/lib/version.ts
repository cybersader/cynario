// Single source of truth for the app's version + release channel.
//
// The version string and short commit hash are injected at BUILD time by Vite
// `define` (see astro.config.mjs, which reads package.json + `git rev-parse`).
// Everything downstream — the header channel badge, the app-menu About line —
// reads from here so there is ONE place that knows the version, and ONE parser
// that turns a SemVer string into a channel. No per-component string-slicing.
//
// Under vitest the build-time constants are NOT defined (the test runner uses
// its own Vite config), so each reference is guarded with `typeof … !==
// 'undefined'` and falls back to a dev value. `typeof` on an undeclared name is
// safe (no ReferenceError), so the guard holds in every environment.

declare const __APP_VERSION__: string;
declare const __GIT_HASH__: string;
declare const __BUILD_ID__: string;

/** Development and unbuilt code cannot establish deployment freshness. */
export const buildId: string | null =
  import.meta.env.PROD && typeof __BUILD_ID__ !== 'undefined' ? __BUILD_ID__ : null;

/** The full SemVer version, e.g. `0.9.0-alpha.1`. `0.0.0-dev` when unbuilt. */
export const version: string =
  typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.0.0-dev';

/** Short commit hash, e.g. `1eda226`. `dev` when git is unavailable at build. */
export const commitHash: string = typeof __GIT_HASH__ !== 'undefined' ? __GIT_HASH__ : 'dev';

/** Recognized release channels. `stable` = no prerelease tag. */
export type Channel = 'alpha' | 'beta' | 'rc' | 'stable';

/**
 * Parse the release channel from a SemVer string's prerelease tag.
 *
 * `0.9.0-alpha.1` → `alpha`, `0.9.0-beta.1` → `beta`, `0.9.0-rc.1` → `rc`,
 * `1.0.0` → `stable`. Fail-soft: anything unrecognized (empty, garbage, an
 * unknown prerelease word) resolves to `stable` — the safe, badge-free default,
 * never a throw.
 */
export function parseChannel(v: string): Channel {
  if (typeof v !== 'string') return 'stable';
  // First prerelease identifier: the word after the `-`, before any `.`/`+`.
  const match = /-([0-9a-z-]+)/i.exec(v);
  const tag = match?.[1]?.toLowerCase() ?? '';
  if (tag.startsWith('alpha')) return 'alpha';
  if (tag.startsWith('beta')) return 'beta';
  if (tag.startsWith('rc')) return 'rc';
  return 'stable';
}

/**
 * The short label shown in the header channel badge, or `null` when no badge
 * should render. Stable releases carry no prerelease badge.
 */
export function channelBadge(v: string = version): string | null {
  const channel = parseChannel(v);
  return channel === 'stable' ? null : channel;
}

/**
 * The human-facing release label rendered next to the site brand in the public
 * header, or `null` on stable releases. Keeps alpha's "Early access" copy while
 * automatically flipping to "Beta" once package.json moves to a beta tag.
 */
export function siteReleaseLabel(v: string = version): string | null {
  switch (parseChannel(v)) {
    case 'alpha':
      return 'Early access';
    case 'beta':
      return 'Beta';
    case 'rc':
      return 'Release candidate';
    case 'stable':
      return null;
  }
}

/** `v0.9.0-alpha.1 (1eda226)` — the About-line string. */
export const fullVersion = `v${version} (${commitHash})`;
