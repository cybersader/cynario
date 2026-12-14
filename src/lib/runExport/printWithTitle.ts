/**
 * Print with a temporary document title, so Save as PDF suggests a run-derived filename
 * (browsers use the page title for it), and keep one print job open until the browser is done.
 *
 * Desktop browsers block in `print()` and fire `afterprint` when the dialog closes, printed or
 * cancelled. Some mobile browsers return from `print()` while their sheet is still open, render
 * the printed copy later, and fire `afterprint` late or never. So a job stays open after `print()`
 * returns and ends on the first of:
 *
 * - `afterprint`;
 * - the next interaction with the page (`pointerdown`, `keydown`, including Ctrl+P), which means
 *   the sheet has closed;
 * - a print this job did not start: a second `beforeprint` (a browser menu Print, for example);
 * - `pagehide`, a newer job, `print()` throwing, or the caller calling `end()` (the report
 *   changed, consent was withdrawn, the component closed).
 *
 * Ending restores the title (unless other code changed it meanwhile) and calls `onEnd` once, so a
 * caller can couple what it allows to print with the title: whatever the job authorized must stop
 * being printable in `onEnd`. A job accepts at most one `beforeprint`: the one its own `print()`
 * causes, during the call or, on browsers that fire it late, the first one after it returns.
 */

export interface PrintJob {
  /** End the job now: restore the title and run `onEnd`. Safe to call more than once. */
  readonly end: () => void;
  readonly ended: () => boolean;
}

export interface PrintTitleTarget {
  readonly document: Pick<Document, 'title'>;
  readonly window: Pick<Window, 'addEventListener' | 'removeEventListener' | 'print'>;
}

let active: PrintJob | null = null;

const INTERACTION_EVENTS = ['pointerdown', 'keydown'] as const;

export function printWithTitle(
  title: string,
  target: PrintTitleTarget = { document, window },
  onEnd?: () => void
): PrintJob {
  // One print sheet at a time: a newer job ends the older one (restoring its title) first.
  active?.end();
  const { document: doc, window: win } = target;
  const original = doc.title;

  let ended = false;
  let beforePrints = 0;
  const listeners: Array<[string, () => void, boolean]> = [];
  const listen = (type: string, fn: () => void, capture = false) => {
    win.addEventListener(type, fn, capture);
    listeners.push([type, fn, capture]);
  };

  const end = () => {
    if (ended) return;
    ended = true;
    for (const [type, fn, capture] of listeners) win.removeEventListener(type, fn, capture);
    listeners.length = 0;
    // Leave a title some other code set meanwhile.
    if (doc.title === title) doc.title = original;
    if (active === job) active = null;
    onEnd?.();
  };
  const job: PrintJob = Object.freeze({ end, ended: () => ended });

  const onBeforePrint = () => {
    beforePrints += 1;
    // The first beforeprint is this job's own print; any other is a print it did not start.
    if (beforePrints > 1) end();
  };

  active = job;
  doc.title = title;
  listen('beforeprint', onBeforePrint);
  listen('afterprint', end);
  listen('pagehide', end);
  try {
    win.print();
  } catch (error) {
    end();
    throw error;
  }
  if (!ended) for (const type of INTERACTION_EVENTS) listen(type, end, true);
  return job;
}
