import type { Scenario } from '@/types/scenario';
import { get } from 'svelte/store';
import { settings } from '@/stores/settingsStore';
import { engineForScenario } from '@/lib/markup/parser';
import { authoredPagesWithEngine, type AuthoredPdfPage } from './authoredPages';

export {
  MAX_AUTHORED_PDF_SURFACES,
  AuthoredPdfTooLarge,
  type AuthoredPdfPage,
} from './authoredPages';

/** Authored fields only. No runtime resolution, storage lookup or asset loading. */
export function authoredPdfPages(scenario: Scenario): AuthoredPdfPage[] {
  return authoredPagesWithEngine(scenario, engineForScenario(scenario, get(settings).markupParser));
}
