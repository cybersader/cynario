/**
 * Mobile bottom-tab set (dd-2026-07-12 mobile beginning-page design review).
 *
 * The tab SET is data — a candidate proposed by the build, pending the
 * owner's confirmation ("BOTTOM TABS for the main stuff"). Nothing in
 * `MobileShell.svelte` hardcodes tab identity; add/remove/reorder an entry
 * here and the shell's bar + routing follow, trivially. `icon` is a static,
 * app-authored SVG string (never user content) rendered via `{@html}` — the
 * same trusted-icon-string convention `ContextMenu.svelte` already uses.
 */

export type MobileTabId = 'scenes' | 'write' | 'play' | 'more';

export interface MobileTabDef {
  id: MobileTabId;
  label: string;
  icon: string;
}

const ICON_STROKE = 'fill="none" stroke="currentColor" stroke-width="2"';

export const MOBILE_TABS: MobileTabDef[] = [
  {
    id: 'scenes',
    label: 'Scenes',
    icon: `<svg viewBox="0 0 24 24" ${ICON_STROKE}><path stroke-linecap="round" stroke-linejoin="round" d="M9 12h6m-6 4h6M12.5 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8.5L12.5 3z"/><path stroke-linecap="round" stroke-linejoin="round" d="M12.5 3v5a1 1 0 001 1h5"/></svg>`,
  },
  {
    id: 'write',
    label: 'Write',
    icon: `<svg viewBox="0 0 24 24" ${ICON_STROKE}><path stroke-linecap="round" stroke-linejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/></svg>`,
  },
  {
    id: 'play',
    label: 'Play',
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path fill="currentColor" stroke="none" d="M10 8.5v7l6-3.5z"/></svg>`,
  },
  {
    id: 'more',
    label: 'More',
    icon: `<svg viewBox="0 0 24 24" fill="currentColor" stroke="none"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>`,
  },
];
