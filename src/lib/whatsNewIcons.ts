import type { WhatsNewArea } from './whatsNew';

/** Inline 24×24 stroke icon paths for each What's new area (static, trusted markup). */
export const WHATS_NEW_AREA_ICONS: Record<WhatsNewArea, string> = {
  player:
    '<rect x="3" y="5" width="18" height="12" rx="2"/><path stroke-linecap="round" stroke-linejoin="round" d="m10 9 4 2-4 2V9ZM8 21h8"/>',
  marketplace:
    '<path stroke-linecap="round" stroke-linejoin="round" d="M4 10h16l-1 10H5L4 10Zm2-6h12l2 6H4l2-6Zm3 0v6m6-6v6"/>',
  sharing:
    '<rect x="5" y="11" width="14" height="10" rx="2"/><path stroke-linecap="round" d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  facilitation:
    '<circle cx="9" cy="8" r="3"/><path stroke-linecap="round" stroke-linejoin="round" d="M3 20a6 6 0 0 1 12 0M16 5h5v6h-5M18.5 11v3"/>',
  builder:
    '<path stroke-linecap="round" stroke-linejoin="round" d="m14 6 4 4M4 20l4-1L19 8a2.8 2.8 0 0 0-4-4L4 15l-1 4"/>',
  ai: '<path stroke-linecap="round" stroke-linejoin="round" d="M12 3v3m0 12v3M3 12h3m12 0h3M7 7l1.5 1.5M15.5 15.5 17 17M7 17l1.5-1.5M15.5 8.5 17 7"/><circle cx="12" cy="12" r="3"/>',
  export:
    '<path stroke-linecap="round" stroke-linejoin="round" d="m12 3 8 4-8 4-8-4 8-4Zm8 4v10l-8 4-8-4V7m8 4v10"/>',
};
