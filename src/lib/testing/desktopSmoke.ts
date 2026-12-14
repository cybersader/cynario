/**
 * Desktop smoke-test harness — shared library.
 *
 * Mirrors the architecture of `mobileSmoke.ts` (mobile arc, 2026-07-11): this
 * module holds the *policy* (the desktop viewport, the surfaces walked, the
 * known-bad allowlist, and small assertion helpers) while the *runner* that
 * spawns a dev server and drives Playwright lives in `scripts/desktop-smoke.ts`.
 *
 * Why this gate exists: two dev-server-staleness / stale-rename regressions
 * slipped past green unit suites in one week because nothing actually opened
 * the editor in a real desktop browser. Unit tests can't catch "the app
 * doesn't boot" — this does.
 *
 * Console-noise and failed-resource policy are NOT duplicated here — they are
 * genuinely the same policy as mobile (the same dev server, the same known
 * static-asset gaps), so this module imports `isIgnoredConsole` /
 * `isIgnoredResource` / `assertNoConsoleErrors` straight from `mobileSmoke.ts`
 * and adapts the result shape locally. Surfaces/assertions specific to the
 * desktop pass (a persistent markup+preview split, the base lens rail) are
 * new and live here.
 *
 * Pure module: no Playwright import at the top level, same as mobileSmoke.ts.
 */

import { assertNoConsoleErrors as mobileAssertNoConsoleErrors } from './mobileSmoke.ts';

export { isIgnoredConsole, isIgnoredResource } from './mobileSmoke.ts';

// ---------------------------------------------------------------------------
// Viewport
// ---------------------------------------------------------------------------

/**
 * One profile, not a matrix: this gate is about "does the desktop app boot
 * and open the editor," not a breakpoint sweep (that's the mobile gate's
 * job). 1280×800 is the project's baseline laptop viewport.
 */
export const DESKTOP_VIEWPORT = {
  width: 1280,
  height: 800,
  label: 'Desktop-1280x800',
} as const;

// ---------------------------------------------------------------------------
// Surfaces (the critical path this smoke walks)
// ---------------------------------------------------------------------------

export type DesktopSurfaceId = 'home' | 'builder' | 'scene-editor' | 'preview' | 'marketplace';

export interface DesktopSurface {
  id: DesktopSurfaceId;
  label: string;
  /** Path to navigate to, or null when the surface is reached by interaction. */
  path: string | null;
  assertions: DesktopAssertionName[];
}

export const DESKTOP_SURFACES: DesktopSurface[] = [
  {
    id: 'home',
    label: 'Home (/)',
    path: '/',
    assertions: ['surfaceUsable', 'noConsoleErrors'],
  },
  {
    id: 'builder',
    label: 'Builder (/builder)',
    path: '/builder',
    assertions: ['surfaceUsable', 'noConsoleErrors'],
  },
  {
    id: 'scene-editor',
    label: 'Scene editor (double-click Start node: markup pane + lens rail)',
    path: null, // reached by interaction inside the builder
    assertions: ['surfaceUsable', 'noConsoleErrors'],
  },
  {
    id: 'preview',
    label: 'Preview pane (same surface as the scene editor, persistent split)',
    path: null, // already on-screen once the scene editor is open
    assertions: ['surfaceUsable'],
  },
  {
    id: 'marketplace',
    label: 'Marketplace (/marketplace)',
    path: '/marketplace',
    assertions: ['surfaceUsable', 'noConsoleErrors'],
  },
];

// ---------------------------------------------------------------------------
// Known-bad allowlist
// ---------------------------------------------------------------------------

/**
 * Same honesty contract as mobile's ALLOWLIST: a surface that legitimately
 * fails today gets a dated, reasoned entry here — never a deleted assertion.
 * Starts EMPTY on purpose. Unlike the mobile gate (which inherited known
 * density gaps from day one), the desktop pass has no known-bad surfaces yet;
 * an entry here should be rare and should name a tracked follow-up.
 */
export interface DesktopAllowlistEntry {
  surface: DesktopSurfaceId;
  assertion: DesktopAssertionName;
  reason: string;
  added: string; // ISO date
}

export const DESKTOP_ALLOWLIST: DesktopAllowlistEntry[] = [];

export function findDesktopAllowlist(
  surface: DesktopSurfaceId,
  assertion: DesktopAssertionName
): DesktopAllowlistEntry | undefined {
  return DESKTOP_ALLOWLIST.find((e) => e.surface === surface && e.assertion === assertion);
}

// ---------------------------------------------------------------------------
// Assertions
// ---------------------------------------------------------------------------

export type DesktopAssertionName = 'noConsoleErrors' | 'surfaceUsable';
export type AssertionStatus = 'pass' | 'fail' | 'allowlisted' | 'skip';

export interface AssertionResult {
  name: DesktopAssertionName;
  status: AssertionStatus;
  detail: string;
  evidence?: unknown;
}

/**
 * No console errors — thin adapter over mobile's identical policy (same
 * ignore list, same message shape). Not reimplemented; just re-typed to this
 * module's narrower assertion-name union so callers don't need to know two
 * different `AssertionResult` shapes exist.
 */
export function assertNoConsoleErrors(errors: string[]): AssertionResult {
  const r = mobileAssertNoConsoleErrors(errors);
  return { name: 'noConsoleErrors', status: r.status, detail: r.detail, evidence: r.evidence };
}

/**
 * A surface is "present" when the runner's resilient-selector probe for that
 * surface found what it was looking for (markup pane, lens rail, search box,
 * etc). The probe itself lives in the runner (Playwright locators aren't
 * available to this pure module) — this just shapes the result consistently.
 */
export function surfaceUsableResult(found: boolean, detail: string): AssertionResult {
  return { name: 'surfaceUsable', status: found ? 'pass' : 'fail', detail };
}

/** Apply the allowlist to a raw result, downgrading a known-bad fail. */
export function applyDesktopAllowlist(
  raw: AssertionResult,
  surface: DesktopSurfaceId
): { result: AssertionResult; firedAllowlist?: DesktopAllowlistEntry } {
  if (raw.status !== 'fail') return { result: raw };
  const entry = findDesktopAllowlist(surface, raw.name);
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
