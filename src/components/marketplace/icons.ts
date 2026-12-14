/**
 * Inline SVG path data shared by the marketplace surfaces (card, detail, browse).
 * Kept as raw path strings so Astro can `set:html` them into a single <svg>
 * wrapper — matches the locked design-catalog mockups one-for-one.
 */

export const ICON = {
  easel: '<path d="M2 3h20M21 3v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3m4 18 5-5 5 5"/>',
  badgeCheck:
    '<path d="M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z"/><path d="m9 12 2 2 4-4"/>',
  box: '<path d="M12 22 3 17V7l9-5 9 5v10l-9 5Zm0 0V12M3 7l9 5 9-5"/>',
  download: '<path d="M12 15V3m9 12v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4m4-5 5 5 5-5"/>',
  copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M4 16a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2"/>',
  store: '<path d="M3 9l2-5h14l2 5M4 9v11h16V9M3 9h18M9 20v-6h6v6"/>',
  share:
    '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4m0-11-6.8 4"/>',
  layers: '<path d="m12 2 10 5-10 5L2 7l10-5Zm-10 15 10 5 10-5M2 12l10 5 10-5"/>',
  flag: '<path d="M4 22V4c3-2 6-2 8 0s5 2 8 0v11c-3 2-6 2-8 0s-5-2-8 0"/>',
  code: '<path d="m16 18 6-6-6-6M8 6l-6 6 6 6"/>',
  chat: '<path d="M21 11a8 8 0 0 1-8 8H4l2-4a8 8 0 1 1 15-4Z"/>',
  map: '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Zm0 0v14m6-12v14"/>',
  minus: '<path d="M5 12h14"/>',
  fit: '<path d="M3 8V5a2 2 0 0 1 2-2h3m8 0h3a2 2 0 0 1 2 2v3m0 8v3a2 2 0 0 1-2 2h-3m-8 0H5a2 2 0 0 1-2-2v-3"/>',
  pencil: '<path d="m14 5 5 5M4 20l4.5-1L20 7.5 16.5 4 5 15.5Z"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v6m4-6v6"/>',
  link: '<path d="m9 15 6-6m-3-2 2-2a4 4 0 0 1 6 6l-2 2m-6 4-2 2a4 4 0 0 1-6-6l2-2"/>',
  shield: '<path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6z"/>',
  building: '<path d="M4 21h16M6 21V4h12v17M9 8h1m4 0h1m-6 4h1m4 0h1m-5 9v-5h4v5"/>',
  shieldCheck:
    '<path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6z"/><path d="M9 12l2 2 4-4"/>',
  shieldAlert:
    '<path d="M12 3l7 3v5c0 4.5-3 7.6-7 9-4-1.4-7-4.5-7-9V6z"/><path d="M12 9v4M12 16h.01"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  chevronDown: '<path d="M6 9l6 6 6-6"/>',
  chevronRight: '<path d="M9 6l6 6-6 6"/>',
  chevronLeft: '<path d="M15 18l-6-6 6-6"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  diamond: '<path d="M12 3l9 9-9 9-9-9z"/>',
  users:
    '<circle cx="9" cy="8" r="3"/><path d="M4 19a5 5 0 0110 0M16 6a3 3 0 010 6M19 19a5 5 0 00-4-4.9"/>',
  play: '<path d="M8 5v14l11-7z"/>',
  fork: '<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="8" r="2.5"/><path d="M6 8.5v7M6 13a6 6 0 006-6h3.5"/>',
  video:
    '<path d="M15 10l4.5-2.5v9L15 14M4 7h9a2 2 0 012 2v6a2 2 0 01-2 2H4a2 2 0 01-2-2V9a2 2 0 012-2z"/>',
  image: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 9h18M8 5V3M16 5V3"/>',
  file: '<path d="M14 3H6a2 2 0 00-2 2v14a2 2 0 002 2h12a2 2 0 002-2V9z"/><path d="M14 3v6h6"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="2.5"/>',
  bookmark: '<path d="M6 4h12v16l-6-4-6 4z"/>',
  bookmarkCheck:
    '<path d="M6 4h12v16l-6-4-6 4z" fill="currentColor"/><path d="m9 10 2 2 4-4" stroke="var(--bookmark-check, white)"/>',
  refresh:
    '<path d="M20 4v6h-6M4 20v-6h6M5 10a7.5 7.5 0 0 1 13-4l2 4M4 14l2 4a7.5 7.5 0 0 0 13-4"/>',
  slides:
    '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M12 16v5m-4 0h8M7 9h10m-10 3h6"/>',
  quiz: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 4.2 1.8c-1 .9-1.7 1.4-1.7 2.7M12 17h.01"/>',
  sparkle:
    '<path d="M12 3c.7 5.3 3.7 8.3 9 9-5.3.7-8.3 3.7-9 9-.7-5.3-3.7-8.3-9-9 5.3-.7 8.3-3.7 9-9Z"/>',
  offline:
    '<path d="m3 3 18 18M8.5 16a5 5 0 0 1 7-.3M12 20h.01M5 12.5a10.5 10.5 0 0 1 3-2M16 10.5a10.5 10.5 0 0 1 3 2M2 9a15 15 0 0 1 2.8-2M10 5c4.3-.5 8.5.8 12 4"/>',
  facilitator: '<circle cx="8" cy="7" r="3"/><path d="M3 20v-3a5 5 0 0 1 5-5h3l5-5m-1 9h6V4h-7"/>',
  check: '<path d="M20 6L9 17l-5-5"/>',
  list: '<path d="M4 6h10M4 12h16M4 18h7"/>',
  graph:
    '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/><path d="M10 6.5h4a2 2 0 012 2V14"/>',
} as const;

/** Capability-chip icon per capability key. */
export const CAP_ICON: Record<string, string> = {
  variables: '<path d="M12 20v-6M6 20v-4M18 20v-9"/>',
  computed: '<path d="M5 7h6M8 4v3M6 11l-2 6h4zM18 11l-2 6h4z"/>',
  scoring: '<path d="M5 19V9l4-4 4 3 6-2v10M5 19h14M9 19v-5h4v5"/>',
  gated: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/>',
  retry: '<path d="M4 4v6h6M20 20v-6h-6M5 9a8 8 0 0114-3M19 15a8 8 0 01-14 3"/>',
  branching:
    '<path d="M6 3v12"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/>',
  outcomes: '<circle cx="12" cy="12" r="9"/><path d="M8 15l8-8M15 8h-2m2 0v2M9 16h2m-2 0v-2"/>',
};

/** Plain-language chip label per capability key. */
export const CAP_LABEL: Record<string, string> = {
  variables: 'uses variables',
  computed: 'computed values',
  scoring: 'scoring',
  gated: 'gated paths',
  retry: 'retry loops',
  branching: 'branching paths',
  outcomes: 'outcomes',
};

/** Node-type fill colors (the canonical topology palette, stable across the app). */
export const NODE_COLOR: Record<string, string> = {
  start: '#a855f7',
  decision: '#3b82f6',
  info: '#64748b',
  passthrough: '#64748b',
  success: '#22c55e',
  failure: '#ef4444',
  neutral: '#64748b',
  terminal: '#64748b',
  generic: '#64748b',
};

export const TIER_ICON = { community: 'users', org: 'building', official: 'shield' } as const;
