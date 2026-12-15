import { flushSync, mount, unmount, type Component } from 'svelte';
import type { Scenario } from '@/types/scenario';
import { applyProtectedTransferPolicy } from '@/lib/protectedTransferPolicy';
import { parseDeck } from '@/lib/slides/parseDeck';
import { openPdfPreview } from '@/lib/runExport/pdfPreview';
import { exportSlug } from '@/lib/runExport/exportName';
import { printWithTitle, type PrintJob } from '@/lib/runExport/printWithTitle';
import {
  authoredPdfPages,
  AuthoredPdfTooLarge,
  MAX_AUTHORED_PDF_SURFACES,
} from '@/lib/scenarioHome/authoredPdf';
import AuthoredPdfPages from './AuthoredPdfPages.svelte';
import { paperPlayScenes } from '@/lib/scenarioHome/paperPlay';

/** Only call after the fresh source transfer decision. Nothing is mounted while consent is pending. */
export function printAuthoredScenario(
  scenario: Scenario,
  onEnd?: () => void,
  previewCurrent?: () => boolean
): { job: PrintJob } | { message: string } {
  let pages;
  try {
    pages = authoredPdfPages(scenario);
  } catch (error) {
    if (error instanceof AuthoredPdfTooLarge) {
      return {
        message: `This PDF supports up to ${MAX_AUTHORED_PDF_SURFACES} Scene or slide pages. Nothing was printed.`,
      };
    }
    throw error;
  }
  const title = scenario.meta.title || 'Untitled Scenario';
  const root = document.createElement('div');
  root.className = 'authored-pdf-job';
  const props = { title, version: scenario.meta.contentVersion, pages };
  // Astro's generated .svelte import type includes client directives; this is a client-only mount.
  const view = mount(AuthoredPdfPages as unknown as Component<typeof props>, {
    target: root,
    props,
  });
  // Remove the root synchronously, even on a second beforeprint with no intervening tick.
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    root.remove();
    if (!document.body.querySelector(':scope > .authored-pdf-job')) {
      document.body.classList.remove('printing-authored-pdf');
    }
    void unmount(view);
    onEnd?.();
  };
  try {
    flushSync();
    if (previewCurrent) {
      const sections = Array.from(root.querySelectorAll('article'));
      return {
        job: openPdfPreview({
          title,
          scope: 'Authored scenario',
          fileStem: `${exportSlug(title, 80) || 'scenario'}-authored-scenario`,
          presentation: sections,
          paperScenes: paperPlayScenes(scenario, pages),
          readable: sections,
          requestHandoutNotes: async () => {
            if (!previewCurrent()) return null;
            const permission = await applyProtectedTransferPolicy({
              scenarioId: scenario.id,
              purpose: 'authored-private-handout',
              requireProtectedDisclosure: true,
              confirm: (d) => window.confirm(`${d.title}\n\n${d.message}`),
            });
            if (!permission.ok || !previewCurrent()) return null;
            return scenario.nodes.flatMap(({ data }) => {
              const notes =
                data.sceneMode === 'slides'
                  ? parseDeck(data.content).slides.flatMap((s) => s.stack.map((sub) => sub.note))
                  : [];
              return (notes.length ? notes : [null]).map((note) =>
                [note, data.presenterNotes].filter(Boolean).join('\n\n')
              );
            });
          },
          isCurrent: previewCurrent,
          onEnd: cleanup,
        }),
      };
    }
    document.body.append(root);
    document.body.classList.add('printing-authored-pdf');
    return {
      job: printWithTitle(
        `${exportSlug(title, 80) || 'scenario'}-authored-scenario`,
        undefined,
        cleanup
      ),
    };
  } catch (error) {
    cleanup();
    throw error;
  }
}
