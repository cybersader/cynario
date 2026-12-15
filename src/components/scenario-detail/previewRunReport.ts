import { mount, unmount, flushSync, type Component } from 'svelte';
import { openPdfPreview } from '@/lib/runExport/pdfPreview';
import {
  runExportBasename,
  type RunReport as Model,
  type RunTypedDetails,
} from '@/lib/runExport/runExport';
import RunReport from './RunReport.svelte';
import { slideAuditModel, type SlideAuditViewer } from '@/lib/runExport/slideAudit';
import {
  migrateComfortToViewCascade,
  normalizeViewCascade,
  resolveViewValue,
  sceneKey,
  type ViewCascadeV1,
} from '@/lib/presentation/viewCascade';
import { isRoomCanvas, type RoomCanvas } from '@/lib/slides/roomSurface';
import { readRunSlideColors } from '@/lib/runHistory/runSlideColors';
import { runDateText, shortDateText } from '@/lib/runExport/runReportFormat';
import type { SceneAppendixMode } from './SceneAppendixOptions.svelte';

/** How each Slides scene visit printed its colors: what the run recorded when it was played,
 * else (older solo runs) this device's View choice "Use app colors". Presenter windows always
 * show the deck's own colors, so a presented run without a record prints those. */
export function viewerSlideColors(
  scenarioId: string,
  run: { readonly kind: 'presented' | 'solo'; readonly logCreated?: string | null } = {
    kind: 'solo',
  }
): SlideAuditViewer {
  const recorded = run.logCreated ? readRunSlideColors(scenarioId, run.logCreated) : null;
  const device = run.kind === 'solo' ? deviceSlideColors(scenarioId) : null;
  return {
    appColors: (sceneId, visit) => {
      const value = recorded?.(sceneId, visit);
      if (value !== undefined) return value === 'deck' ? null : value;
      return device?.(sceneId) ?? null;
    },
  };
}

/** The player's View choice "Use app colors" for each Slides scene on this device today. Only
 * the Appearance name is used. */
function deviceSlideColors(scenarioId: string): ((sceneId: string) => RoomCanvas | null) | null {
  const root = document.documentElement;
  const appearance = root.dataset.appTheme ?? (root.classList.contains('dark') ? 'dark' : 'light');
  if (!isRoomCanvas(appearance)) return null;
  const cascade = storedViewCascade();
  return (sceneId) =>
    resolveViewValue(cascade, 'slideColors', {
      type: 'slides',
      scene: sceneKey(scenarioId, sceneId),
    }).value === 'app'
      ? appearance
      : null;
}

/** Read-only: the same View settings the player loads, without loading (and rewriting) the
 * whole settings store from a review page. */
function storedViewCascade(): ViewCascadeV1 {
  try {
    const parsed = JSON.parse(localStorage.getItem('cynario_settings') ?? 'null');
    if (!parsed || typeof parsed !== 'object') return normalizeViewCascade(undefined);
    return parsed.viewCascade === undefined
      ? migrateComfortToViewCascade(parsed.participantComfort)
      : normalizeViewCascade(parsed.viewCascade);
  } catch {
    return normalizeViewCascade(undefined);
  }
}

/** Start with the same fully expanded, consented projection as the printable report, never the
 * current scenario or a DOM search across screens. Keep controls out of the static layouts.
 * Slide layouts read the same redacted model; the Full report keeps the readable report's DOM. */
export function previewRunReport(
  report: Model,
  details: RunTypedDetails,
  isCurrent: () => boolean,
  onEnd: () => void,
  appendixMode: SceneAppendixMode = 'off',
  mapEnabled = false,
  /** The run's PlayLog `created` time, which keys its recorded slide colors. */
  logCreated: string | null = null
) {
  const target = document.createElement('div');
  // Render the facilitator additions whenever they exist, so the preview can add or remove them.
  // Observer-safe and participant reports never render either.
  const props = {
    report,
    details,
    appendixMode: (appendixMode === 'off' ? 'titles' : appendixMode) as SceneAppendixMode,
    mapEnabled: true,
    audience: report.data.audience,
    forPrint: true,
    onaudience: () => {},
  };
  const view = mount(RunReport as unknown as Component<typeof props>, { target, props });
  try {
    flushSync();
    const root = target.querySelector<HTMLElement>('[data-run-report]')!;
    const staticRoot = root.cloneNode(true) as HTMLElement;
    for (const el of staticRoot.querySelectorAll(
      '.segmented, [hidden], form, .caret, [aria-hidden="true"]:not(.static-report-visual *, [data-run-narrative-map] *)'
    ))
      el.remove();
    for (const prefix of staticRoot.querySelectorAll('.step-toggle .sr-only')) prefix.append(' ');
    for (const time of staticRoot.querySelectorAll('.report-slide figcaption span'))
      time.prepend(', ');
    for (const button of staticRoot.querySelectorAll('button,a'))
      button.replaceWith(document.createTextNode(button.textContent?.trim() ?? ''));
    const readable: HTMLElement[] = [];
    let mapAvailable = false;
    let unvisitedAvailable = false;
    for (const section of Array.from(staticRoot.children) as HTMLElement[]) {
      if (section.matches('[data-run-narrative-map]')) {
        section.dataset.pdfExtra = 'map';
        mapAvailable = true;
      } else if (section.matches('[data-run-unpresented]')) {
        section.dataset.pdfExtra = 'appendix';
        unvisitedAvailable = true;
      }
      const steps = section.querySelectorAll<HTMLElement>('[data-run-step]');
      if (!steps.length) {
        readable.push(section);
        continue;
      }
      for (const step of steps) {
        // A list item outside its list would print a stray bullet; keep its content and data.
        const sectionCopy = document.createElement('section');
        const stepCopy = document.createElement('div');
        stepCopy.className = step.className;
        for (const { name, value } of Array.from(step.attributes))
          if (name.startsWith('data-')) stepCopy.setAttribute(name, value);
        stepCopy.append(...Array.from(step.cloneNode(true).childNodes));
        sectionCopy.append(stepCopy);
        readable.push(sectionCopy);
      }
    }
    const data = report.data;
    const scope =
      data.audience === 'full-facilitator'
        ? 'Full facilitator, private'
        : data.audience === 'participant'
          ? 'Participant record'
          : 'Observer-safe';
    const title = data.scenario.title ?? 'Run report';
    const when = data.run.startedAt ? runDateText(data.run.startedAt) : null;
    return openPdfPreview({
      title,
      subtitle: when
        ? `${title}, ${data.run.kind === 'presented' ? 'presented' : 'played'} ${when}`
        : title,
      scope,
      fileStem: runExportBasename(data),
      run: {
        model: slideAuditModel(
          report,
          viewerSlideColors(data.scenario.id, { kind: data.run.kind, logCreated })
        ),
        footLeft: `Run ${data.run.id.replace(/[^0-9a-f]/gi, '').slice(-6)}, exported ${shortDateText(data.exportedAt)}`,
        mapAvailable,
        unvisitedAvailable,
        mapInitially: mapEnabled,
        unvisitedTitlesOnly: appendixMode !== 'content',
      },
      readable,
      returnFocus: () =>
        Array.from(
          document.querySelectorAll<HTMLElement>('[data-run-preview], [data-recovery-preview]')
        ).find((el) => el.getClientRects().length > 0),
      isCurrent,
      onEnd,
    });
  } finally {
    void unmount(view);
  }
}
