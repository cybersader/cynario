/**
 * Public, plain-language release notes for cynar.io/whats-new and the Roadmap's
 * "Recently shipped" strip. Newest first. One entry per user-visible release;
 * internal-only work (CI gates, refactors) stays in the developer changelog.
 */
export type WhatsNewArea =
  | 'player'
  | 'marketplace'
  | 'sharing'
  | 'facilitation'
  | 'builder'
  | 'ai'
  | 'export';

export type FeatureCopy = string | (string | { text: string; href: `/${string}` | `#${string}` })[];

export type WhatsNewEntry = {
  /** Permanent public fragment. Keep it when editing a title or reordering entries. */
  id: string;
  /** ISO date the change went live. */
  date: string;
  area: WhatsNewArea;
  title: string;
  summary: FeatureCopy;
  /** Optional short points; keep to three or fewer. */
  points?: string[];
};

const dayFormat = new Intl.DateTimeFormat('en', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});
export const releaseDay = (date: string) => dayFormat.format(new Date(`${date}T00:00:00Z`));

export const WHATS_NEW_AREA_LABELS: Record<WhatsNewArea, string> = {
  player: 'Player',
  marketplace: 'Marketplace',
  sharing: 'Sharing',
  facilitation: 'Facilitation',
  builder: 'Builder',
  ai: 'AI',
  export: 'Export',
};

export const WHATS_NEW: WhatsNewEntry[] = [
  {
    id: 'marketplace-scenario-review',
    date: '2026-12-14',
    area: 'marketplace',
    title: 'Submit a scenario for Marketplace review',
    summary: [
      'Choose “Submit a scenario” in ',
      { text: 'Marketplace', href: '/marketplace' },
      ' or My scenarios. Attach a ZIP or share a public link on GitHub. Posts and attachments are public immediately. Without a GitHub account, choose “Send via Feedback” to send a public link for review. Maintainers review submissions before listing them.',
    ],
    points: [
      'If you have more than five saved scenarios, you can filter them by title in Marketplace. Download a ZIP to review before sharing.',
      'Feedback sends a message where delivery is configured. It does not upload a ZIP.',
      'On tablets and in narrower windows, open the menu to find Marketplace, My scenarios and Open builder. The links stay on one line in wider windows.',
    ],
  },
  {
    id: 'marketplace-self-hosting',
    date: '2026-12-14',
    area: 'marketplace',
    title: 'Clearer steps for hosting your own scenarios',
    summary:
      'The publishing guide now ends with your own index entry. Signing a scenario prepares files for you to host. It does not send your work to Cynario for review.',
  },
  {
    id: 'self-hosted-relay-privacy',
    date: '2026-12-14',
    area: 'sharing',
    title: 'Less identifying information in self-hosted relay logs',
    summary:
      'The Bun room relay now leaves addresses, room IDs and peer IDs out of its logs. It disconnects slow readers when their outgoing buffer fills. Rebuild your relay container to apply both changes. Check your reverse proxy logs separately.',
  },
  {
    id: 'self-hosted-turn-restrictions',
    date: '2026-12-14',
    area: 'sharing',
    title: 'Safer defaults for self-hosted TURN servers',
    summary:
      'If you host your own TURN server, the setup guide and generated files now stop it from relaying to addresses inside your network, and they use a fixed coturn version. Copy the new lines into an existing turnserver.conf to get the same protection.',
  },
  {
    id: 'scenario-completion',
    date: '2026-12-12',
    area: 'player',
    title: 'Review your run when a scenario ends',
    summary:
      'Play again or review the run saved on this device. Open Download a copy for a report or data with your answers. Use Save results for a signed file that leaves your answers out.',
  },
  {
    id: 'public-beta-0-9-0',
    date: '2026-12-11',
    area: 'builder',
    title: 'Cynario 0.9.0 Beta',
    summary: [
      'Cynario is now in beta. Live co-editing, QR handoff, and Presenter audience sharing can run over an encrypted relay, and the ',
      { text: 'Privacy page', href: '/privacy' },
      ' explains what data you share when you send feedback or opt into usage reporting.',
    ],
    points: [
      'Builder Preview matches Player View scaling and slide-choice typography.',
      'Accessibility and 44px touch targets are tightened across Player, Presenter, PDF preview, and SCORM exports.',
      'Find feedback links together in the footer. The form now highlights your category and shows full-width fields in every theme.',
    ],
  },
  {
    id: 'encrypted-relay-sharing',
    date: '2026-12-11',
    area: 'sharing',
    title: 'Encrypted sharing through a configured relay',
    summary:
      'Deployments can route live co-editing, QR handoff and participant links through a Cloudflare relay. Scenario content stays encrypted in the browser. The relay must be deployed and configured separately.',
    points: [
      'An absent configuration keeps direct sharing available unless the deployment requires a relay.',
      'A failed or invalid configuration blocks sharing. An unavailable configured relay does not silently switch to direct networking.',
    ],
  },
  {
    id: 'beta-feedback-and-privacy',
    date: '2026-12-11',
    area: 'builder',
    title: 'Review diagnostics and send feedback',
    summary: [
      'Send feedback from the app menu or site footer, preview the exact diagnostic JSON, or copy a report offline. The new ',
      { text: 'Privacy page', href: '/privacy' },
      ' explains what stays on your device and what you choose to send.',
    ],
    points: [
      'Optional telemetry providers are configured through /config.json and are off by default. Background usage requires opt-in; replay is only an eligibility setting, with no recorder.',
      'Configured exports can offer a quiet feedback prompt. Public issue links can be hidden on internal deployments.',
      'A dismissible narrow-screen notice explains that the beta Builder is desktop-first while Player and Presenter support phones.',
    ],
  },
  {
    id: 'player-accessibility-and-touch-targets',
    date: '2026-12-11',
    area: 'player',
    title: 'Clearer announcements and steadier keyboard focus',
    summary:
      'LMS activities announce scene changes and reporting status. Participant views announce revisited scenes, PDF options keep keyboard focus inside the open sheet, and View resets return focus to the selected option. Presenter Home and Copy diagnostics have larger touch targets.',
  },
  {
    id: 'builder-preview-as',
    date: '2026-12-11',
    area: 'builder',
    title: 'Preview a Scene on the screen you will present on',
    summary:
      'Preview as, in the Builder Preview, shows a Scene the way the Player lays it out on a chosen screen: Laptop 1920x1080, Scaled laptop 1366x768, 1280x720 at 150%, Projector 1920x1080, Tablet or Phone. The screen is scaled to fit the pane, so you can see whether a slide overflows before you present.',
    points: [
      'Try the viewer View settings while you write: Appearance, Text size, Slide colors, Slide size with Fit all, and Size with Fit all for Decision scenes.',
      'Step through build steps and see the size each one gets.',
      'It starts from your own Player settings. Changes stay in the Preview and never change your Player settings or the Scenario.',
    ],
  },
  {
    id: 'authored-pdf-paper-play',
    date: '2026-12-08',
    area: 'export',
    title: 'Follow a scenario on paper',
    summary:
      'The authored scenario print preview has a Play on paper layout. Each scene starts on a new page, and each connected choice tells you which printed page to turn to. Long prose now continues across readable pages, and the authored Full report counts its actual printed pages.',
    points: [
      'The start scene comes first. Scenes not connected to it appear at the end.',
      'Simple choice conditions print as words. Conditions that cannot be described say Only in some runs.',
      'Presenter notes and answer keys stay out of this layout. Run-dependent text and media keep their existing print notices.',
    ],
  },
  {
    id: 'pdf-preview-scenes-pages',
    date: '2026-12-08',
    area: 'export',
    title: 'Move through a PDF preview by scene or by page',
    summary:
      'A scene can run across several printed pages, and one page can hold several scenes. The print preview arrows and arrow keys move one printed page at a time, or one scene at a time after you switch from Page to Scene.',
    points: [
      'Select the page counter to see every page as a small picture. Search by scene name or by words on the page, then pick one to go there.',
      'The Scene and Page switch appears only when the two differ in the chosen layout.',
      'The page pictures show the same pages the PDF will print, nothing more.',
    ],
  },
  {
    id: 'pdf-preview-quick-clicks',
    date: '2026-12-08',
    area: 'export',
    title: 'Clicking through a PDF preview no longer highlights the page name',
    summary:
      'Pressing the next or previous arrow quickly in a PDF preview used to select the page name between them, as if you had dragged over it. The arrows now just turn the page.',
  },
  {
    id: 'run-pdf-as-shown',
    date: '2026-12-08',
    area: 'export',
    title: 'Run PDFs print what the player actually saw',
    summary:
      'Text that depends on earlier choices, such as a slide paragraph shown only after a bad outcome or a score in a title, now prints the way it appeared in that run. Self-paced runs also record when each slide and build step was shown, so their PDFs list a time for every slide, like presented runs.',
    points: [
      'Slide times start with runs played after this change; older runs list every slide without a time.',
      'In a Full facilitator copy, page code blocks, aligned tables and images (as their description) now print instead of being left out.',
      'The scene symbol at the bottom of a run summary page is no longer cut off.',
    ],
  },
  {
    id: 'run-pdf-colors-fonts',
    date: '2026-12-07',
    area: 'export',
    title: 'Printed slides keep the colors and type you played with',
    summary:
      'A run you play on this device now remembers, for each slide scene, whether it showed the deck colors or your app colors. Its PDF prints each scene that way, even after you change the setting. Printed slides also use the same fonts the player used, code included.',
    points: [
      'Runs played before this change print with your current setting, as before.',
      'Presented runs print in the deck colors the room saw.',
      'Grayscale and No backgrounds print slide text dark on white paper.',
    ],
  },
  {
    id: 'run-pdf-slide-audit',
    date: '2026-12-07',
    area: 'export',
    title: 'Saved runs print as a short Slide audit',
    summary:
      "A saved run's PDF now opens with a run summary: the route the group took, page numbers for each scene, and the scenes it never reached. Each scene then appears once, with its slides drawn the way the player shows them.",
    points: [
      'For slides that build step by step, print the finished slide or every step, side by side or stacked.',
      'Diagrams draw as pictures, and slides keep their deck theme or your Use app colors choice.',
      'In the preview, the arrows turn one page at a time and show which scene you are on.',
    ],
  },
  {
    id: 'run-pdf-unvisited-scenes-and-map',
    date: '2026-12-05',
    area: 'export',
    title: 'Add skipped scenes and a run map to a saved-run PDF',
    summary:
      'A Full facilitator PDF can end with the scenes this run never visited, as titles or with their content, and a Narrative Map that highlights the path the group took.',
  },
  {
    id: 'visual-pdf-exports',
    date: '2026-12-04',
    area: 'export',
    title: 'Print scenarios and saved runs as visual PDFs',
    summary:
      'Scenario Home prints every Scene, slide and choice on every branch. Saved runs print the slides and diagrams the room saw, and say plainly when an old run cannot be redrawn. Preview the layout before you print.',
  },
  {
    id: 'descriptive-run-export-names',
    date: '2026-12-03',
    area: 'export',
    title: 'Run exports get readable file names',
    summary:
      'PDF, Run data and Spreadsheet files from one run share a name built from the Scenario title, its version, the run date, solo or presented, and who the copy is for. Names never include participant answers.',
  },
  {
    id: 'run-data-and-solo-history',
    date: '2026-12-02',
    area: 'export',
    title: 'Run data, spreadsheets and solo run history',
    summary:
      'Every saved run can be downloaded as a readable report, Run data (JSON) or a Spreadsheet (CSV). Runs you play on your own now appear in Run history too. Give a Scenario a Version in its details and reports show it.',
  },
  {
    id: 'view-settings-cascade',
    date: '2026-12-01',
    area: 'player',
    title: 'View settings for all scenes, a type, or one Scene',
    summary:
      'Set Text size, Slide colors and Slide size once for all scenes, then change them for Slide scenes, Decision scenes or just the Scene on screen. A small mark shows when a Scene uses its own setting, and Reset to default clears it.',
    points: [
      'Decision scenes get Fit all: the whole Scene shrinks evenly to fit the window, and choices stay easy to tap.',
      'Choice buttons under a slide use the Decision scenes Text size, and you can set them while on that slide.',
      'Your earlier Text size choices carry over.',
    ],
  },
  {
    id: 'fit-all-size-hints',
    date: '2026-12-01',
    area: 'player',
    title: 'Fit all size hints: keep a component, let text adapt',
    summary: [
      'Authors and AI assistants can mark a slide element with data-fit="keep" so Fit all never shrinks it; the text around it scales instead. Mark decorative art with data-fit="first" and it shrinks before anything else. See ',
      { text: 'Slide rules for AI agents', href: '/docs/slides-for-ai#fit-all-size-hints' },
      '.',
    ],
  },
  {
    id: 'ai-changes-skip-unchanged-scenes',
    date: '2026-12-01',
    area: 'ai',
    title: 'AI changes skip Scenes that already match',
    summary:
      'When an AI change batch includes a Scene it did not actually change, Cynario now skips that Scene and applies the rest, instead of rejecting the whole batch. The review screen lists each skipped Scene by name. If nothing in the batch would change, it says so plainly.',
  },
  {
    id: 'presenter-slides-choices',
    date: '2026-11-30',
    area: 'facilitation',
    title: 'The Presenter runs slides that end in a choice',
    summary:
      'A Slides Scene with two or more choices no longer stops the Presenter. Step through the slides as usual; on the last slide the choice buttons appear, and picking one moves both the Presenter and the participant window along that Path.',
  },
  {
    id: 'text-size-every-slide',
    date: '2026-11-30',
    area: 'player',
    title: 'Text size works on every slide',
    summary:
      'View, then Slide scenes, then Text size now makes the words bigger on every slide, including slides with diagrams or briefing styling. Diagrams and images keep their size. The View menu also marks which tab belongs to the Scene on screen.',
  },
  {
    id: 'fit-all-slide-size',
    date: '2026-11-30',
    area: 'player',
    title: 'Fit all slide size for dense slides',
    summary:
      'Choose View, then Slide size, then Fit all to see a whole slide without scroll bars. The largest diagram shrinks first, then the whole slide shrinks evenly until everything fits the window.',
  },
  {
    id: 'ai-slide-art-follows-slide-colors',
    date: '2026-11-30',
    area: 'ai',
    title: 'AI-made slide art follows Slide colors',
    summary:
      'AI create and edit packs now ask the assistant to draw slide graphics in the current text color, without fixed backgrounds, so they switch with View, Slide colors, Use app colors. Ask for a fixed look and the assistant keeps that slide as drawn and says so.',
  },
  {
    id: 'share-a-scenario-with-a-password',
    date: '2026-11-28',
    area: 'sharing',
    title: 'Share a scenario with a password',
    summary: [
      'The ',
      { text: 'protected sharing guide', href: '/docs/protected-sharing' },
      ' shows how to prepare the files, check the hosted copy, and give participants a link. Expand a question for details about hosting or privacy.',
    ],
  },
  {
    id: 'three-ways-to-start-a-scenario',
    date: '2026-11-28',
    area: 'marketplace',
    title: 'Three ways to start a scenario',
    summary: [
      'An empty ',
      { text: 'scenario library', href: '/scenarios' },
      ' now shows three starting points: create a scenario, import a file, or use your own AI assistant.',
    ],
    points: ['In Marketplace sources, opening Details keeps the source in place.'],
  },
  {
    id: 'find-and-replace-in-the-builder',
    date: '2026-11-27',
    area: 'builder',
    title: 'Find and replace in the Builder',
    summary: [
      'In the ',
      { text: 'Builder', href: '/builder' },
      ', press Ctrl or Cmd+F in the scene editor to find and replace text in a scene, or Ctrl or Cmd+Shift+F to search the whole scenario.',
    ],
  },
  {
    id: 'add-graphics-with-inline-svg',
    date: '2026-11-27',
    area: 'builder',
    title: 'Add graphics with inline SVG',
    summary: [
      'Paste a ',
      { text: 'static SVG graphic', href: '/docs/builder-guide#add-an-inline-svg-graphic' },
      ' straight into a scene or slide. Anything that could run code or load from elsewhere is stripped out.',
    ],
    points: ['Gradients stay with their own graphic, even with several on one slide'],
  },
  {
    id: 'going-back-shows-the-whole-slide',
    date: '2026-11-27',
    area: 'player',
    title: 'Going back shows the whole slide',
    summary: [
      { text: 'Stepping back to an earlier slide', href: '/docs/player#move-through-slides' },
      ', with the arrow keys or Shift+Space, now shows it fully revealed, the way you left it.',
    ],
  },
  {
    id: 'softer-color-themes',
    date: '2026-11-25',
    area: 'builder',
    title: 'Softer color themes',
    summary:
      'Choose Soft light, Dusk or High contrast from the app menu. Soft light is the new default: warm paper tones instead of bright white.',
    points: [
      'Every theme passes contrast checks for text and controls',
      'Your choice is remembered on this device',
    ],
  },
  {
    id: 'see-where-you-are-in-long-slide-decks',
    date: '2026-11-25',
    area: 'player',
    title: 'See where you are in long slide decks',
    summary:
      'Decks with more than eight slides show a small grid of squares: seen, current and ahead. Hover a square to see the slide name.',
  },
  {
    id: 'share-a-copy-by-qr-code',
    date: '2026-11-25',
    area: 'sharing',
    title: 'Share a copy by QR code',
    summary:
      'Show a QR code from the scenario page or the Builder; whoever scans it gets their own saved copy. The code works for 10 minutes or until you close it.',
    points: ['Scanning never gives live editing access', 'You can see how many people received it'],
  },
  {
    id: 'wide-by-default-and-smoother-slides',
    date: '2026-11-25',
    area: 'player',
    title: 'Wide by default and smoother slides',
    summary:
      'The Player opens in Wide, and switching slides no longer flashes. Space and Shift+Space move through slides.',
    points: ['Back now sits in the bottom bar', 'Choose Standard once and it is remembered'],
  },
  {
    id: 'clearer-scenario-pages',
    date: '2026-11-25',
    area: 'marketplace',
    title: 'Clearer scenario pages',
    summary:
      'Play, Present and Edit are grouped at the top, with everything else tucked behind expandable sections.',
    points: [
      'The Narrative Map shows as a chapter outline, with a full diagram one click away',
      'Cover badges say what they mean when you hover or tap them',
    ],
  },
  {
    id: 'roomier-settings-and-support-documents',
    date: '2026-11-25',
    area: 'builder',
    title: 'Roomier Settings and support documents',
    summary:
      'Settings opens as a wide, searchable sheet. Support documents open in a full-height workspace and can be pinned beside the scene you are writing.',
    points: [
      'One support document can now hold about a million characters',
      'Fixed: long documents were cut short when edited',
    ],
  },
  {
    id: 'a-smaller-ai-edit-kit-for-ongoing-chats',
    date: '2026-11-25',
    area: 'ai',
    title: 'A smaller AI edit kit for ongoing chats',
    summary:
      'Copy "Follow-up only" when your AI conversation already has the scenario. It is about 95% smaller than the full kit.',
    points: ['AI packs now explain how to style scenes on the Builder canvas'],
  },
  {
    id: 'add-scenarios-without-playing-them',
    date: '2026-11-25',
    area: 'marketplace',
    title: 'Add scenarios without playing them',
    summary: [
      'A bookmark beside Play saves a scenario to My scenarios without leaving the ',
      { text: 'Marketplace', href: '/marketplace' },
      '. Adding twice never makes a duplicate, even across tabs.',
    ],
    points: [
      'Small badges on each cover show what a scenario is: in your library, official or verified, facilitator-led, slides or video, new, works offline',
      'Hover or focus the badges for a plain explanation; Details lists them in words',
      'Play is easier to read in dark mode',
    ],
  },
  {
    id: 'slides-that-work-on-phones',
    date: '2026-11-23',
    area: 'player',
    title: 'Slides that work on phones',
    summary:
      'Slide controls now sit at the bottom of the screen, and slides size themselves to the screen instead of a fixed 16:9 box.',
    points: [
      'Short slides shrink to fit; long slides scroll without shrinking the text',
      'Arrow keys move through slides in four directions; choices still need Enter or a tap',
      'The “Saved to My scenarios” notice no longer covers the slide',
    ],
  },
  {
    id: 'quieter-marketplace-cards-and-a-clearer-sources-page',
    date: '2026-11-22',
    area: 'marketplace',
    title: 'Quieter Marketplace cards and a clearer Sources page',
    summary: [
      'Cards show the title, premise, one line of facts and one action, with the rest behind Details. On the ',
      { text: 'Sources page', href: '/marketplace/sources' },
      ', trust labels say only what was actually checked.',
    ],
  },
  {
    id: 'protected-links-keep-their-source-private',
    date: '2026-11-22',
    area: 'sharing',
    title: 'Protected links keep their source private',
    summary: [
      {
        text: 'Protected participant links',
        href: '/docs/protected-sharing#1-choose-how-participants-open-content',
      },
      ' carry the protected source after the “#”, which browsers never send to a server. Older links still work; re-issue sensitive ones.',
    ],
  },
  {
    id: 'review-a-run-when-it-ends',
    date: '2026-11-21',
    area: 'facilitation',
    title: 'Review a run when it ends',
    summary: [
      'Presenter offers ',
      { text: '“Review this run”', href: '/docs/player#present-and-review-a-run' },
      ' at the end: an observer-safe debrief first, a collapsible timeline of every visit, and Print/PDF or Markdown beside it. Earlier runs stay reviewable on this device.',
    ],
  },
  {
    id: 'official-catalog-content-is-checked-before-you-play-it',
    date: '2026-11-21',
    area: 'marketplace',
    title: 'Official catalog content is checked before you play it',
    summary: [
      'Remote official scenarios must match their listing’s ',
      {
        text: 'fingerprint (and signature, when a key is pinned)',
        href: '/docs/sharing#what-signatures-establish',
      },
      ' before they can be opened, played, forked or saved.',
    ],
  },
  {
    id: 'arrow-keys-drive-slides-audit-reports-print-properly',
    date: '2026-11-21',
    area: 'player',
    title: 'Arrow keys drive slides; audit reports print properly',
    summary:
      'Player and Presenter accept slide arrows without a setup click. Reports print the audience you picked, with private notes only in the confirmed facilitator version.',
  },
  {
    id: 'a-view-menu-for-the-standalone-player',
    date: '2026-11-20',
    area: 'player',
    title: 'A View menu for the standalone Player',
    summary:
      'View opens on the current scene type, so facilitators can adjust slide and decision settings without leaving the scene.',
  },
  {
    id: 'readable-audit-reports',
    date: '2026-09-27',
    area: 'facilitation',
    title: 'Readable audit reports',
    summary:
      'Turn a captured run into an observer-safe or full facilitator report, as a printable page or a Markdown download. Text participants never saw is withheld, not guessed.',
  },
  {
    id: 'presentation-defaults-and-preview-zoom',
    date: '2026-09-05',
    area: 'facilitation',
    title: 'Presentation defaults and preview zoom',
    summary:
      'Set how decisions present across a scenario and override per scene, zoom or fit the preview, and hand facilitator context to an AI assistant of your choice.',
  },
  {
    id: 'present-with-a-separate-participant-window',
    date: '2026-09-01',
    area: 'facilitation',
    title: 'Present with a separate participant window',
    summary:
      'Scenario Home gains a Present action: participants see one locked window while you drive slides, choices and notes from the presenter view.',
  },
  {
    id: 'create-and-refine-scenarios-with-any-ai-assistant',
    date: '2026-08-26',
    area: 'ai',
    title: 'Create and refine scenarios with any AI assistant',
    summary: [
      { text: 'Start a scenario in one AI conversation', href: '/create/with-ai' },
      ' and keep refining it through small, checked change files. Each scenario can also export an exact edit kit for the assistant.',
    ],
  },
  {
    id: 'a-home-page-for-every-scenario',
    date: '2026-08-25',
    area: 'builder',
    title: 'A home page for every scenario',
    summary:
      'Opening a scenario from My scenarios shows its facts, current run, media and a read-only map of its paths, with Edit and Play one click away.',
  },
  {
    id: 'video-scenes-trim-a-window-from-their-source',
    date: '2026-08-17',
    area: 'builder',
    title: 'Video scenes trim a window from their source',
    summary:
      'Set where a video scene starts and stops without cutting the file, and drag the trim edges while the video scrubs along.',
  },
  {
    id: 'draw-any-shape-as-a-clickable-region',
    date: '2026-08-14',
    area: 'builder',
    title: 'Draw any shape as a clickable region',
    summary: 'Image and video scenes support rectangles, polygons and freehand lasso regions.',
  },
  {
    id: 'export-to-an-lms-as-scorm-1-2',
    date: '2026-08-12',
    area: 'export',
    title: 'Export to an LMS as SCORM 1.2',
    summary: [
      'Package a scenario as one self-contained ',
      { text: 'SCORM 1.2 module', href: '/roadmap#scorm-validation' },
      '. Branching, media and replay stay inside it; the LMS receives progress and results.',
    ],
  },
];
