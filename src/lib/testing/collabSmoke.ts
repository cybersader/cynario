/**
 * Live-collaboration smoke-test harness — shared library.
 *
 * Mirrors the mobile/desktop smoke architecture (`src/lib/testing/mobileSmoke.ts`,
 * `src/lib/testing/desktopSmoke.ts`): this module holds the *policy* — the
 * selectors/config a live-collaboration build plugs into, and the pure,
 * browser-free evaluators that turn raw observations into pass/fail verdicts.
 * The *runner* that spawns multiple browser contexts and drives Playwright
 * lives in `scripts/collab-smoke.ts` and imports from here.
 *
 * WHY THIS EXISTS NOW, BEFORE THE FEATURE DOES: live collaboration (Trystero
 * rooms, op sync, presence) is being built on a separate branch in parallel
 * with this harness (dd-2026-07-12-sharing-collab-design.md §3-4, roadmap
 * 2026-07-12 "LIVE COLLABORATION greenlit for DESKTOP"). This harness must
 * compile and run its own scaffolding self-test — spawn contexts, navigate,
 * report the feature's absence honestly — WITHOUT the feature merged, so it
 * is ready the moment the sibling branch lands. No assertion here is allowed
 * to report a pass it didn't actually observe: a missing feature is reported
 * as "not present," never silently skipped into a green checkmark.
 *
 * Pure module: no Playwright import at the top level. Functions that need a
 * live page take a minimal `PageLike` (same pattern as mobileSmoke.ts) so the
 * evaluators are unit-testable without a browser.
 */

// ---------------------------------------------------------------------------
// CONFIG — the seam the live-collaboration build plugs into.
//
// Everything a real session-join test needs is named ONCE, here. If the
// sibling build ships different copy/roles, update ONLY this block — no
// other function in this file (or the runner) should need to change.
//
// Where possible these already point at SHIPPED selectors (AvatarStack's
// real aria-label, the scene editor's real "Scene name" field) so the
// scaffolding self-test exercises real, present UI today, and will keep
// working unmodified once the collaboration build adds the missing pieces
// (the start-session action, a session URL) alongside them.
// ---------------------------------------------------------------------------

export type ElementDescriptor =
  | { kind: 'role'; role: string; name: string | RegExp; exact?: boolean }
  | { kind: 'label'; text: string | RegExp }
  | { kind: 'css'; selector: string };

export interface CollabSelectors {
  /** Path every context starts from before probing for the feature. */
  entryPath: string;
  /**
   * The action that starts a live session (NOT YET SHIPPED as of this
   * harness's authoring — dd-2026-07-12 §2 marks the share modal's
   * Collaboration section "Coming later"). Its absence is exactly the
   * signal `detectFeaturePresent` uses to report "not present."
   */
  startSessionAction: ElementDescriptor;
  /**
   * Where the session link can be read back once a session exists. Tried in
   * order; the first that resolves to a non-empty string wins (a live build
   * may expose this as a readable input, a copy-link button's clipboard
   * write, or a URL-fragment change — this harness doesn't assume which).
   */
  sessionLinkLocators: ElementDescriptor[];
  /**
   * The presence roster. Reuses AvatarStack.svelte's real, shipped
   * `role="group"` + `aria-label="Who's on this scenario"` — true today,
   * even though only the local participant renders until a collab layer
   * calls `upsertParticipant`.
   */
  presenceGroup: ElementDescriptor;
  /** CSS selector for one avatar item inside the presence group, for counting. */
  presenceItemSelector: string;
  /**
   * A real, already-editable field every context can read/write to check
   * convergence. Reuses the scene editor's shipped "Scene name" field
   * (the same locator `scripts/mobile-smoke.ts` already drives).
   */
  probeField: ElementDescriptor;
  /**
   * The Scene-prose CRDT convergence surface (dd-2026-07-13-concurrent-
   * editing.md) — `SceneSource.svelte`'s markup column, tagged
   * `data-testid="scene-prose-editor"` specifically so this harness (and
   * `scripts/collab-e2e.ts`'s flag-on run) don't depend on CodeMirror's
   * internal class names. The actual typable region is CodeMirror's
   * `.cm-content` inside it — CodeMirror's contenteditable does not respond
   * to a plain `.fill()`, drive it with `.click()` + `.pressSequentially()`.
   */
  proseEditorSelector: string;
}

export const COLLAB_SELECTORS: CollabSelectors = {
  entryPath: '/builder',
  startSessionAction: {
    kind: 'role',
    role: 'button',
    name: /start (a )?live session|start collaborating|start session/i,
  },
  sessionLinkLocators: [
    { kind: 'role', role: 'textbox', name: /session link|live link/i },
    { kind: 'label', text: /session link|live link/i },
  ],
  presenceGroup: { kind: 'role', role: 'group', name: "Who's on this scenario" },
  presenceItemSelector:
    '[role="group"][aria-label="Who\'s on this scenario"] [aria-label^="Open Share for "]',
  probeField: { kind: 'label', text: 'Scene name' },
  proseEditorSelector: '[data-testid="scene-prose-editor"] .cm-content',
};

// ---------------------------------------------------------------------------
// Console / resource noise — the same idea as mobileSmoke.ts's ignore lists,
// duplicated small rather than imported: dev-server noise (a by-design
// config.json 404 fail-safe, favicon, Vite/HMR chatter) is not a product
// fault and must not make context-load look broken. Keep this list short and
// justified so a real error can't hide behind a broad pattern.
// ---------------------------------------------------------------------------

export const CONSOLE_IGNORE_PATTERNS = [
  'favicon',
  '[vite] connected',
  'Download the Svelte devtools',
  // URL-less duplicate of a failed-resource event; the runner tracks the
  // precise URL via a `page.on('response')` listener instead (see below).
  'Failed to load resource',
];

export function isIgnoredConsoleText(text: string): boolean {
  return CONSOLE_IGNORE_PATTERNS.some((p) => text.includes(p));
}

export const RESOURCE_IGNORE_PATTERNS = [
  { pattern: 'favicon', reason: 'favicon 404 is cosmetic.' },
  { pattern: 'apple-touch-icon', reason: 'iOS touch icon 404 fallback; cosmetic.' },
  {
    pattern: '/config.json',
    reason: 'Optional deploy config: 404 is a BY-DESIGN fail-safe to the public app, not a fault.',
  },
] as const;

export function isIgnoredResourceUrl(url: string): boolean {
  return RESOURCE_IGNORE_PATTERNS.some((e) => url.includes(e.pattern));
}

// ---------------------------------------------------------------------------
// Result model (shared shape with mobileSmoke.ts / desktopSmoke.ts)
// ---------------------------------------------------------------------------

export type CheckStatus = 'pass' | 'fail' | 'not-present' | 'skip';

export interface CheckResult {
  name: string;
  status: CheckStatus;
  detail: string;
  evidence?: unknown;
}

/** Minimal surface any evaluator needs — no live Playwright import here. */
export interface PageLike {
  evaluate<T>(fn: (arg: unknown) => T, arg?: unknown): Promise<T>;
}

// ---------------------------------------------------------------------------
// Pure evaluators — take raw observations, return a verdict. No I/O.
// ---------------------------------------------------------------------------

/**
 * Did the runner find the start-session affordance at all? This is the ONE
 * gate that decides whether the rest of the flow (join/presence/convergence)
 * runs for real, or the harness falls back to its scaffolding-only self-test.
 * `found` is supplied by the runner (a Playwright locator count > 0) — this
 * function only turns that boolean into an honestly-worded result.
 */
export function evaluateFeaturePresence(found: boolean): CheckResult {
  if (found) {
    return {
      name: 'featurePresent',
      status: 'pass',
      detail: 'Live-session start action found: running the full join/presence/convergence flow.',
    };
  }
  return {
    name: 'featurePresent',
    status: 'not-present',
    detail:
      'No live-session start action found in this build. This is EXPECTED before the ' +
      'collaboration feature merges (dd-2026-07-12 §2: "Coming later"), not a failure: ' +
      'falling back to the scaffolding self-test (contexts spawn + navigate cleanly, the ' +
      'shipped presence/probe selectors still resolve).',
  };
}

/**
 * A session-URL string was read (or wasn't). Kept separate from
 * `evaluateFeaturePresence` because a build could ship the start action
 * before the link is readable — this names that gap precisely instead of
 * lumping every failure into one vague "not present."
 */
export function evaluateSessionLink(url: string | undefined): CheckResult {
  if (url && url.length > 0) {
    return {
      name: 'sessionLink',
      status: 'pass',
      detail: `session link read (${url.length} chars).`,
    };
  }
  return {
    name: 'sessionLink',
    status: 'fail',
    detail:
      'Start-session action is present but no session link could be read back from any configured locator.',
  };
}

/**
 * Presence count observed vs. how many contexts joined. Pass only when the
 * observed count matches exactly — under-counting silently hides a broken
 * join, over-counting would hide stale/leaked participants from a prior run.
 */
export function evaluatePresenceCount(observed: number, expectedContexts: number): CheckResult {
  if (observed === expectedContexts) {
    return {
      name: 'presenceCount',
      status: 'pass',
      detail: `presence roster shows ${observed}/${expectedContexts} joined context(s).`,
    };
  }
  return {
    name: 'presenceCount',
    status: 'fail',
    detail: `presence roster shows ${observed}, expected ${expectedContexts} joined context(s).`,
    evidence: { observed, expectedContexts },
  };
}

/**
 * Convergence check: after context A writes a probe value, do all OTHER
 * joined contexts read back the same value within the polling window? Pure
 * over an already-collected array of {contextIndex, value} snapshots so the
 * polling/timing lives in the runner, not here.
 */
export function evaluateConvergence(
  probeValue: string,
  observedByContext: { contextIndex: number; value: string }[]
): CheckResult {
  const mismatches = observedByContext.filter((o) => o.value !== probeValue);
  if (mismatches.length === 0) {
    return {
      name: 'convergence',
      status: 'pass',
      detail: `all ${observedByContext.length} other context(s) converged on the probe edit.`,
    };
  }
  return {
    name: 'convergence',
    status: 'fail',
    detail: `${mismatches.length}/${observedByContext.length} context(s) never converged on the probe edit.`,
    evidence: { probeValue, mismatches },
  };
}

// ---------------------------------------------------------------------------
// Overall run verdict
// ---------------------------------------------------------------------------

export interface RunSummary {
  featurePresent: boolean;
  results: CheckResult[];
}

/**
 * Turn the collected results into a process exit code.
 *
 * 0 — every scaffolding check passed. This includes the honest
 *     "feature not present" case: the harness proved it CAN drive N
 *     contexts against a real page and that the shipped selectors it
 *     depends on still resolve, and it truthfully declined to claim
 *     more than that.
 * 1 — a real assertion failed: either the scaffolding itself is broken
 *     (contexts didn't spawn/navigate, a shipped selector vanished), or
 *     the feature IS present and join/presence/convergence failed.
 */
export function exitCodeFor(summary: RunSummary): number {
  const hardFails = summary.results.filter((r) => r.status === 'fail');
  return hardFails.length > 0 ? 1 : 0;
}
