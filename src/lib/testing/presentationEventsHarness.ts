import { mount, unmount } from 'svelte';
import ScenarioPlayer from '@/components/ScenarioPlayer.svelte';
import {
  createPresentationRun,
  openPresentationRecorder,
  presentationRunStorageKey,
  readPresentationRun,
} from '@/lib/presentation/presentationEventLog';
import { updateSetting } from '@/stores/settingsStore';
import type { Scenario } from '@/types/scenario';

let component: ReturnType<typeof mount> | null = null;
let target: HTMLElement | null = null;
let activeScenarioId: string | null = null;
let activeRunId: string | null = null;

export async function unmountPresentationEventsHarness(): Promise<void> {
  if (component) await unmount(component);
  component = null;
  target?.remove();
  target = null;
  activeScenarioId = null;
  activeRunId = null;
}

/** Browser-gate-only mount seam. It is imported through Vite and has no public route or activation flag. */
export async function mountPresentationEventsHarness(
  scenario: Scenario,
  runId: string
): Promise<{ status: 'mounted'; runId: string }> {
  await unmountPresentationEventsHarness();
  updateSetting('markupParser', 'markdoc');

  const created = await createPresentationRun(scenario, { runId });
  if (created.status !== 'created' && created.status !== 'already-exists') {
    throw new Error(`Could not prepare presentation run: ${created.status}`);
  }
  const opened = await openPresentationRecorder(scenario, runId);
  if (opened.status !== 'ok') throw new Error(`Could not open presentation run: ${opened.status}`);

  target = document.createElement('div');
  target.dataset.presentationEventsHarness = '';
  document.body.replaceChildren(target);
  component = mount(ScenarioPlayer as never, {
    target,
    props: {
      liveScenario: scenario,
      presentationRecorder: opened.recorder,
    },
  });
  activeScenarioId = scenario.id;
  activeRunId = runId;
  return { status: 'mounted', runId };
}

export function presentationEventsHarnessSnapshot(): {
  read: ReturnType<typeof readPresentationRun>;
  raw: string | null;
} {
  if (!activeScenarioId || !activeRunId) throw new Error('Presentation harness is not mounted.');
  return {
    read: readPresentationRun(activeScenarioId, activeRunId),
    raw: localStorage.getItem(presentationRunStorageKey(activeScenarioId, activeRunId)),
  };
}
