/**
 * Mobile smoke-test harness — shared library.
 *
 * This module holds the *policy* of the mobile smoke test (the device matrix,
 * the console-noise ignore list, the known-bad allowlist, and the assertion
 * functions). The *runner* that spawns a dev server and drives Playwright lives
 * in `scripts/mobile-smoke.ts` and imports from here.
 *
 * Design intent (mobile arc, 2026-07-11): this file is the gate that every
 * future mobile build wave must pass. Assertions are named and data-driven so a
 * wave can ADD a check (or tighten an allowlist) without rewriting the runner.
 * A surface that legitimately fails today gets an ALLOWLIST entry (documented,
 * dated, with a reason) — never a deleted assertion. Allowlisted failures are
 * reported honestly and do not fail the run; un-allowlisted failures do.
 *
 * Pure module: no Playwright import at the top level so it can be unit-tested
 * without a browser. The assertion functions receive a minimal `PageLike`.
 */

// ---------------------------------------------------------------------------
// Device matrix
// ---------------------------------------------------------------------------

export interface SmokeViewport {
  /** CSS width in px. */
  width: number;
  /** CSS height in px. */
  height: number;
  /** Human label + why this width is in the matrix. */
  label: string;
  why: string;
  deviceScaleFactor: number;
}

/**
 * The widths the project tests, and WHY each earns its slot.
 *
 * We test three widths, not a device zoo: the floor the project pledges to
 * verify (375), the modern-iPhone median (390), and the wide-Android ceiling
 * (412). Between them they bracket the phone range where a one-column layout
 * either holds or breaks; tablets (≥768) fall under the desktop split and are
 * out of scope for THIS gate.
 */
export const VIEWPORTS: SmokeViewport[] = [
  {
    width: 375,
    height: 667,
    label: 'iPhone-SE-class',
    why: 'Smallest common modern width; the floor the project pledges to verify (feedback_test_mobile_viewports).',
    deviceScaleFactor: 2,
  },
  {
    width: 390,
    height: 844,
    label: 'iPhone-13-class',
    why: 'Median modern iPhone; the width most real users hit.',
    deviceScaleFactor: 3,
  },
  {
    width: 412,
    height: 915,
    label: 'Pixel-class',
    why: 'Wide-Android ceiling; catches layouts that only break at the top of the phone range.',
    deviceScaleFactor: 2.625,
  },
];

/**
 * Engine policy. The IDEAL engine is WebKit (the real iOS-Safari engine, where
 * `100dvh`, momentum scroll, and touch quirks actually live). But headless
 * WebKit needs system libraries the sandbox lacks (`browserType.launch: Host
 * system is missing dependencies`), so this gate runs on Chromium mobile
 * emulation (`hasTouch`/`isMobile`/`deviceScaleFactor`) and SAYS SO in output.
 * When a WebKit-capable host is available, flip `preferWebkit` and the runner
 * uses it; the assertions are engine-agnostic.
 */
export const ENGINE_POLICY = {
  ideal: 'webkit',
  fallback: 'chromium-mobile-emulation',
  note: 'Chromium mobile emulation with touch enabled. WebKit (true iOS engine) is preferred but headless WebKit lacks system libs in CI/sandbox: verify dvh/momentum-scroll behaviour on a real device before shipping a wave.',
} as const;

// ---------------------------------------------------------------------------
// Surfaces (the critical paths the smoke walks)
// ---------------------------------------------------------------------------

export type SurfaceId =
  | 'home'
  | 'builder'
  | 'builder-full'
  | 'scene-editor'
  | 'marketplace'
  | 'mobile-landing-a'
  | 'mobile-landing-b'
  | 'mobile-landing-c'
  | 'mobile-scene-radial'
  | 'mobile-scene-thread'
  | 'mobile-scene-checklist'
  | 'mobile-write-editor-minimal'
  | 'mobile-write-editor-labeled'
  | 'mobile-explore-library'
  | 'mobile-explore-grouped'
  | 'mobile-explore-timeline'
  | 'mobile-play'
  | 'mobile-more'
  | 'mobile-share'
  | 'scenario-home';

export interface Surface {
  id: SurfaceId;
  label: string;
  /** Path to navigate to, or null when the surface is reached by interaction. */
  path: string | null;
  /** Assertions to run on this surface. */
  assertions: AssertionName[];
}

export const SCENARIO_HOME_FIXTURE_ID = 'scenario-home-mobile-smoke';

export const SURFACES: Surface[] = [
  {
    id: 'home',
    label: 'Home (/)',
    path: '/',
    assertions: ['surfaceUsable', 'noHorizontalOverflow', 'noConsoleErrors', 'tapTargets'],
  },
  {
    id: 'builder',
    // Mobile arc Wave 1 (dd-2026-07-11): `mobileMode` defaults to 'lite', so
    // this is now the Lightweight reader — the actual default a phone gets at
    // `/builder`, and the surface most real mobile visits will hit.
    label: 'Builder (/builder): Lightweight reader (default)',
    path: '/builder',
    assertions: ['surfaceUsable', 'noHorizontalOverflow', 'noConsoleErrors', 'tapTargets'],
  },
  {
    id: 'builder-full',
    // Preserves the PRE-Wave-1 coverage of the full graph editor on a phone —
    // reached by forcing `mobileMode: 'full'` (the runner's `forceFullMode`)
    // before assertions run, since Full is now one tap away, not the default.
    label: 'Builder (/builder): Full authoring (forced)',
    path: null,
    assertions: ['surfaceUsable', 'noHorizontalOverflow', 'noConsoleErrors', 'tapTargets'],
  },
  {
    id: 'scene-editor',
    label: 'Scene editor (open Start node, Full mode)',
    path: null, // reached by opening a node inside the builder, in Full mode
    assertions: ['surfaceUsable', 'noHorizontalOverflow', 'noConsoleErrors', 'tapTargets'],
  },
  {
    id: 'marketplace',
    label: 'Marketplace (/marketplace)',
    path: '/marketplace',
    assertions: ['surfaceUsable', 'noHorizontalOverflow', 'noConsoleErrors', 'tapTargets'],
  },
  // Mobile beginning-page design review (dd-2026-07-12): the Scenes tab of
  // the new phone shell (`MobileShell.svelte`) has THREE live landing
  // variants behind `settings.mobileLandingVariant`. Reached by interaction
  // (the runner forces the variant via localStorage + reload, mirroring
  // `forceFullMode`) since `mobileMode` already defaults to 'lite'.
  {
    id: 'mobile-landing-a',
    label: 'Mobile Scenes landing: A "Notebook"',
    path: null,
    assertions: ['surfaceUsable', 'noHorizontalOverflow', 'noConsoleErrors', 'tapTargets'],
  },
  {
    id: 'mobile-landing-b',
    label: 'Mobile Scenes landing: B "Cards"',
    path: null,
    assertions: ['surfaceUsable', 'noHorizontalOverflow', 'noConsoleErrors', 'tapTargets'],
  },
  {
    id: 'mobile-landing-c',
    label: 'Mobile Scenes landing: C "Outline"',
    path: null,
    assertions: ['surfaceUsable', 'noHorizontalOverflow', 'noConsoleErrors', 'tapTargets'],
  },
  // Scene-detail ("explode a scene") game-craft explorations (dd-2026-07-12):
  // the Write tab's default sub-view once a scene is open, behind
  // `settings.mobileSceneDetailVariant`. Reached by forcing the variant +
  // opening the seeded "Start" scene from the Notebook landing (a real tap,
  // same as `openSceneEditor`'s pattern for the full builder).
  {
    id: 'mobile-scene-radial',
    label: 'Mobile scene detail: Radial focus',
    path: null,
    assertions: ['surfaceUsable', 'noHorizontalOverflow', 'noConsoleErrors', 'tapTargets'],
  },
  {
    id: 'mobile-scene-thread',
    label: 'Mobile scene detail: Flowing thread',
    path: null,
    assertions: ['surfaceUsable', 'noHorizontalOverflow', 'noConsoleErrors', 'tapTargets'],
  },
  {
    id: 'mobile-scene-checklist',
    label: 'Mobile scene detail: Path list',
    path: null,
    assertions: ['surfaceUsable', 'noHorizontalOverflow', 'noConsoleErrors', 'tapTargets'],
  },
  // Full-screen mobile Write editor + Explore-at-scale (dd-2026-07-12 mobile
  // WRITE + EXPLORE direction). The editor is reached by opening the seeded
  // "Start" scene (Radial variant, for a stable center-card selector) then
  // tapping into edit; Explore is reached by forcing
  // `mobileScenesSurface: 'explore'` and landing on the Scenes tab.
  {
    id: 'mobile-write-editor-minimal',
    label: 'Mobile Write editor: bottom toolbar (Minimal)',
    path: null,
    assertions: ['surfaceUsable', 'noHorizontalOverflow', 'noConsoleErrors', 'tapTargets'],
  },
  {
    id: 'mobile-write-editor-labeled',
    label: 'Mobile Write editor: bottom toolbar (Labeled)',
    path: null,
    assertions: ['surfaceUsable', 'noHorizontalOverflow', 'noConsoleErrors', 'tapTargets'],
  },
  {
    id: 'mobile-explore-library',
    label: 'Mobile Explore: Library',
    path: null,
    assertions: ['surfaceUsable', 'noHorizontalOverflow', 'noConsoleErrors', 'tapTargets'],
  },
  {
    id: 'mobile-explore-grouped',
    label: 'Mobile Explore: Grouped',
    path: null,
    assertions: ['surfaceUsable', 'noHorizontalOverflow', 'noConsoleErrors', 'tapTargets'],
  },
  {
    id: 'mobile-explore-timeline',
    label: 'Mobile Explore: Timeline',
    path: null,
    assertions: ['surfaceUsable', 'noHorizontalOverflow', 'noConsoleErrors', 'tapTargets'],
  },
  // Mobile flow round 2 (dd-2026-07-12): the two surfaces this shell left
  // thin — Play (now real phone-right chrome: progress hint, restart,
  // jump-to-edit, plus the live-session presence bar) and More (reorganized
  // into thumb-reach groups: presence identity, Share, Settings, Design
  // review). Reached by tapping the bottom tab, same gesture a real user
  // makes; `mobileMode` already defaults to 'lite' so no force is needed.
  {
    id: 'mobile-play',
    label: 'Mobile Play tab: phone-right chrome',
    path: null,
    assertions: ['surfaceUsable', 'noHorizontalOverflow', 'noConsoleErrors', 'tapTargets'],
  },
  {
    id: 'mobile-more',
    label: 'Mobile More tab: grouped settings',
    path: null,
    assertions: ['surfaceUsable', 'noHorizontalOverflow', 'noConsoleErrors', 'tapTargets'],
  },
  {
    id: 'mobile-share',
    label: 'Mobile Share sheet: named participant roster',
    path: null,
    assertions: ['surfaceUsable', 'noHorizontalOverflow', 'noConsoleErrors', 'tapTargets'],
  },
  {
    id: 'scenario-home',
    label: 'Scenario Home: local detail',
    path: `/scenarios/detail?id=${SCENARIO_HOME_FIXTURE_ID}`,
    assertions: ['surfaceUsable', 'noHorizontalOverflow', 'noConsoleErrors', 'tapTargets'],
  },
];

// ---------------------------------------------------------------------------
// Console-noise ignore list
// ---------------------------------------------------------------------------

/**
 * Console messages that are NOT product errors — dev-server / browser noise we
 * refuse to fail on. Keep this list SHORT and justified; a real error must not
 * be able to hide behind a broad pattern. Each entry is a substring match.
 */
export const CONSOLE_IGNORE: { pattern: string; reason: string }[] = [
  { pattern: 'favicon', reason: 'favicon 404 in dev is cosmetic.' },
  {
    pattern: '[vite] connected',
    reason: 'Vite HMR handshake, dev-only info.',
  },
  {
    pattern: 'Download the Svelte devtools',
    reason: 'Svelte devtools nudge, dev-only info.',
  },
  {
    pattern: 'received an unexpected slot "default"',
    reason: 'Astro/Svelte dev slot warning, not a runtime fault.',
  },
];

export function isIgnoredConsole(text: string): boolean {
  return CONSOLE_IGNORE.some((e) => text.includes(e.pattern));
}

/**
 * Failed-resource URLs that are KNOWN pre-existing static-asset 404s, NOT
 * runtime faults. The runner tracks failed responses by URL (the console-error
 * line for a failed resource is URL-less, so it can't be filtered precisely) —
 * this list ignores specific known-missing assets by substring while any OTHER
 * 4xx/5xx (a missing JS chunk, a broken API call) still fails the run.
 */
export const RESOURCE_IGNORE: { pattern: string; reason: string }[] = [
  { pattern: 'favicon', reason: 'favicon variants 404 in some contexts; cosmetic.' },
  { pattern: 'apple-touch-icon', reason: 'iOS touch icon 404 fallback; cosmetic.' },
  {
    pattern: '/config.json',
    reason:
      'Optional deploy config: 404 is a BY-DESIGN fail-safe to the public app (Layout.astro:50, deployConfig.ts:229). Not a fault.',
  },
];

export function isIgnoredResource(url: string): boolean {
  return RESOURCE_IGNORE.some((e) => url.includes(e.pattern));
}

// ---------------------------------------------------------------------------
// Known-bad allowlist
// ---------------------------------------------------------------------------

/**
 * A surface+assertion pair that is KNOWN to fail today and is deliberately not
 * gating the build yet. This is how we keep the smoke honest without deleting
 * assertions: the failure still runs and is reported, but it does not turn the
 * run red. Each entry MUST carry a reason and a date so it can be pruned when a
 * build wave fixes the surface.
 *
 * The runner records which allowlist entries actually FIRED, so a stale entry
 * (surface got fixed, assertion now passes) surfaces as "unused" and can be
 * removed — the allowlist can't silently rot.
 */
export interface AllowlistEntry {
  surface: SurfaceId;
  assertion: AssertionName;
  /** Optional width filter; omit to allow at every width. */
  width?: number;
  reason: string;
  added: string; // ISO date
}

export const ALLOWLIST: AllowlistEntry[] = [
  // NOTE: populate from a first honest run. The builder is the known gap
  // (grounding dd-2026-07-09): its lens/explorer controls only bump padding via
  // `coarse:py-*` and many are below 44px; the scene editor crams the lens
  // system behind one Inspect tab. Entries land here after the runner's first
  // pass names the concrete failures, per the "documented allowlist, not a
  // deleted assertion" rule.
  {
    // RELOCATED from `builder` (2026-07-11, mobile Wave 1): `mobileMode`
    // defaults to 'lite' now, so the bare `builder` surface tests the
    // Lightweight reader (clean — no entry needed there). This entry's
    // underlying gap is UNCHANGED (Full mode's graph editor still has it,
    // wave 2's job) — it just moved to the surface that actually forces Full
    // mode, so the ledger keeps pointing at real, still-failing code instead
    // of going stale against a surface that no longer reproduces it.
    surface: 'builder-full',
    assertion: 'tapTargets',
    reason:
      'Builder lens/explorer controls use coarse:py-* padding bumps, not 44px targets (grounding §1). Mobile build wave 2 (scene-editor + lens rail) closes this; until then it is a KNOWN gap, not a regression.',
    added: '2026-07-11',
  },
  {
    surface: 'scene-editor',
    assertion: 'tapTargets',
    reason:
      'Scene editor Write/Preview/Inspect tab bar + lens strip inherit desktop density (grounding §2). Mobile build wave 2 rebuilds this surface; allowlisted until then.',
    added: '2026-07-11',
  },
  // Mobile wave 1 (SiteHeader touch pass, 2026-07-11): the shared SiteHeader
  // nav (logo/theme-toggle/links/hamburger) is now ≥44px on `coarse:` and the
  // prior "home"/"marketplace" allowlist entries that covered it are REMOVED
  // — that assertion is fixed and verified green in isolation. Any OTHER
  // home/marketplace tapTargets failures seen in a run taken from a tree with
  // in-flight sibling edits (e.g. an elementPicker pill or marketplace-card
  // work still mid-build) are transient WIP, not a SiteHeader regression —
  // they are NOT allowlisted here; the lead reconciles the full mobile gate
  // at wave landing once every sibling's slice lands.
];

export function findAllowlist(
  surface: SurfaceId,
  assertion: AssertionName,
  width: number
): AllowlistEntry | undefined {
  return ALLOWLIST.find(
    (e) =>
      e.surface === surface &&
      e.assertion === assertion &&
      (e.width === undefined || e.width === width)
  );
}

// ---------------------------------------------------------------------------
// Assertions
// ---------------------------------------------------------------------------

export type AssertionName =
  | 'surfaceUsable'
  | 'noHorizontalOverflow'
  | 'noConsoleErrors'
  | 'tapTargets';

export type AssertionStatus = 'pass' | 'fail' | 'allowlisted' | 'skip';

export interface AssertionResult {
  name: AssertionName;
  status: AssertionStatus;
  detail: string;
  /** Machine-readable evidence (offending elements, error texts, etc.). */
  evidence?: unknown;
}

/** Minimal surface of a Playwright Page the assertions need. */
export interface PageLike {
  evaluate<T>(fn: (arg: unknown) => T, arg?: unknown): Promise<T>;
}

/** Tolerance (px) for sub-pixel layout rounding on overflow checks. */
export const OVERFLOW_TOLERANCE = 2;
/** Minimum tappable dimension (px) per Apple HIG / Material. */
export const MIN_TAP_PX = 44;

/** Required surfaces fail closed when navigation or their real usability probe fails. */
export function surfaceUsableResult(found: boolean, detail: string): AssertionResult {
  return { name: 'surfaceUsable', status: found ? 'pass' : 'fail', detail };
}

/**
 * No horizontal overflow: the page must not scroll sideways. We check the
 * document scroll width against the viewport, then enumerate the elements whose
 * right edge spills past the viewport so a failure is actionable, not just "it
 * overflows".
 */
export async function assertNoHorizontalOverflow(page: PageLike): Promise<AssertionResult> {
  const res = await page.evaluate((tol) => {
    const tolerance = tol as number;
    const docEl = document.documentElement;
    const vw = window.innerWidth;
    const scrollW = Math.max(docEl.scrollWidth, document.body?.scrollWidth ?? 0);
    const overflowed = scrollW - vw;
    const offenders: { tag: string; cls: string; right: number; width: number }[] = [];
    if (overflowed > tolerance) {
      const all = Array.from(document.querySelectorAll<HTMLElement>('body *'));
      for (const el of all) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (r.right > vw + tolerance && r.width <= vw + tolerance) {
          offenders.push({
            tag: el.tagName.toLowerCase(),
            cls: (el.className || '').toString().slice(0, 80),
            right: Math.round(r.right),
            width: Math.round(r.width),
          });
        }
        if (offenders.length >= 12) break;
      }
    }
    return { vw, scrollW, overflowed, offenders };
  }, OVERFLOW_TOLERANCE);

  if (res.overflowed > OVERFLOW_TOLERANCE) {
    return {
      name: 'noHorizontalOverflow',
      status: 'fail',
      detail: `page scrolls ${res.overflowed}px past ${res.vw}px viewport (scrollWidth ${res.scrollW}). ${res.offenders.length} offending element(s).`,
      evidence: res.offenders,
    };
  }
  return {
    name: 'noHorizontalOverflow',
    status: 'pass',
    detail: `no horizontal overflow (scrollWidth ${res.scrollW} ≤ viewport ${res.vw} + ${OVERFLOW_TOLERANCE}px).`,
  };
}

/**
 * No console errors: the runner collects console.error + pageerror events into
 * `errors`; this turns the collected list (minus ignored noise) into a result.
 * Pure so it can be unit-tested on a synthetic error list.
 */
export function assertNoConsoleErrors(errors: string[]): AssertionResult {
  const real = errors.filter((e) => !isIgnoredConsole(e));
  if (real.length > 0) {
    return {
      name: 'noConsoleErrors',
      status: 'fail',
      detail: `${real.length} console error(s): ${real
        .slice(0, 3)
        .map((e) => e.slice(0, 120))
        .join(' | ')}${real.length > 3 ? ' …' : ''}`,
      evidence: real,
    };
  }
  return { name: 'noConsoleErrors', status: 'pass', detail: 'no console errors.' };
}

/**
 * Tap targets: every VISIBLE, in-viewport interactive control should be at
 * least 44×44px. We measure real interactive elements (button, link, role
 * button, checkbox/radio, summary, tab), skip zero-size/off-screen ones, and
 * report the violators with their label so a fix is targeted. This is the
 * assertion most likely to be allowlisted on the builder today.
 */
export async function assertTapTargets(page: PageLike): Promise<AssertionResult> {
  const res = await page.evaluate((minPx) => {
    const min = minPx as number;
    const sel =
      'button, a[href], [role="button"], [role="tab"], summary, input[type="checkbox"], input[type="radio"], input[type="range"], select';
    // Dev-only debug chrome (the element-picker pill) is not product UI —
    // excluded from tap-target judgment rather than resized to touch spec.
    const els = Array.from(document.querySelectorAll<HTMLElement>(sel)).filter(
      (el) => !el.closest('#__pkbar,[data-dev-chrome]')
    );
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const violators: { tag: string; label: string; w: number; h: number }[] = [];
    let checked = 0;
    for (const el of els) {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0')
        continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      // Only judge controls actually on-screen (in the current viewport).
      if (r.bottom < 0 || r.top > vh || r.right < 0 || r.left > vw) continue;
      checked++;
      // Allow a control that is small itself but sits inside a ≥44px hit area
      // is out of scope here; we measure the element box, the honest signal.
      if (r.width < min - 0.5 || r.height < min - 0.5) {
        const label = (
          el.getAttribute('aria-label') ||
          el.getAttribute('title') ||
          el.textContent ||
          el.tagName
        )
          .trim()
          .slice(0, 40);
        violators.push({
          tag: el.tagName.toLowerCase(),
          label,
          w: Math.round(r.width),
          h: Math.round(r.height),
        });
      }
    }
    return { checked, violators: violators.slice(0, 20), total: violators.length };
  }, MIN_TAP_PX);

  if (res.total > 0) {
    return {
      name: 'tapTargets',
      status: 'fail',
      detail: `${res.total}/${res.checked} on-screen controls below ${MIN_TAP_PX}px: ${res.violators
        .slice(0, 4)
        .map((v) => `"${v.label}"(${v.w}×${v.h})`)
        .join(', ')}${res.total > 4 ? ' …' : ''}`,
      evidence: res.violators,
    };
  }
  return {
    name: 'tapTargets',
    status: 'pass',
    detail: `all ${res.checked} on-screen controls ≥ ${MIN_TAP_PX}px.`,
  };
}

/** Apply the allowlist to a raw result, downgrading a known-bad fail. */
export function applyAllowlist(
  raw: AssertionResult,
  surface: SurfaceId,
  width: number
): { result: AssertionResult; firedAllowlist?: AllowlistEntry } {
  if (raw.status !== 'fail') return { result: raw };
  const entry = findAllowlist(surface, raw.name, width);
  if (!entry) return { result: raw };
  return {
    result: {
      ...raw,
      status: 'allowlisted',
      detail: `${raw.detail}  [ALLOWLISTED: ${entry.reason}]`,
    },
    firedAllowlist: entry,
  };
}
