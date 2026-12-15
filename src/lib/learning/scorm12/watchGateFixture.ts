import type { MediaPresentationHeight, Output, Scenario } from '@/types/scenario';

/**
 * A deliberately tiny packaged fixture whose ONLY subject is the whole-video
 * watch gate inside a real SCORM 1.2 runtime.
 *
 * It is separate from `conformanceFixture.ts` on purpose. That fixture's journey
 * and its score assertions are the package/lifecycle proof; adding a gate to its
 * video Scene would change what every one of those assertions is measuring. A
 * second, three-Scene package costs one more build and keeps both proofs honest.
 */

export const SCORM12_WATCH_GATE_SCENARIO_ID = 'b1d3f0c2-6a4e-4f1b-9a7d-2c5e8f0a1b34';
export const SCORM12_WATCH_GATE_MODIFIED = '2026-10-06T00:00:00.000Z';

export interface Scorm12WatchGateAssetRefs {
  video: `asset:sha256-${string}`;
  poster: `asset:sha256-${string}`;
}

/**
 * The authored media height the packaged geometry case measures, and the share it
 * means. Exported so the browser proof states the share it is asserting against
 * instead of re-deriving it from the product's own table.
 */
export const WATCH_GATE_MEDIA_HEIGHT: MediaPresentationHeight = 'fill';
export const WATCH_GATE_MEDIA_SHARE = 1;

export const WATCH_GATE_COPY = {
  introTitle: 'Before the clip',
  startLabel: 'Start the clip',
  clipTitle: 'Watch the whole clip',
  continueLabel: 'Continue after the clip',
  doneTitle: 'Clip complete',
} as const;

export function createScorm12WatchGateScenario(assets: Scorm12WatchGateAssetRefs): Scenario {
  const output = (id: string, label: string): Output => ({ id, type: 'button', label });
  return {
    id: SCORM12_WATCH_GATE_SCENARIO_ID,
    version: '2.1',
    startNodeId: 'intro',
    meta: {
      title: 'SCORM 1.2 Watch Gate',
      description: 'Deterministic local fixture for packaged whole-video gate proof.',
      created: '2026-10-06T00:00:00.000Z',
      modified: SCORM12_WATCH_GATE_MODIFIED,
    },
    settings: { allowReplay: true, allowBackNavigation: true, undoModel: 'linear' },
    nodes: [
      {
        id: 'intro',
        type: 'start',
        position: { x: 0, y: 0 },
        data: {
          title: WATCH_GATE_COPY.introTitle,
          content: 'The next Scene requires the whole clip to be played.',
          outputs: [output('to-clip', WATCH_GATE_COPY.startLabel)],
        },
      },
      {
        id: 'clip',
        type: 'info',
        position: { x: 320, y: 0 },
        data: {
          title: WATCH_GATE_COPY.clipTitle,
          content: '',
          sceneMode: 'video',
          outputs: [output('finish', WATCH_GATE_COPY.continueLabel)],
          // The authored media height is the SUBJECT of the packaged geometry case,
          // not decoration. Authored sizing is opt-in: on an unauthored Scene the
          // Player publishes no cap at all, so a "does it fit the frame" assertion
          // there is measuring the page's own CSS against a promise the product
          // never made. `fill` is chosen because it is the one share with no
          // headroom of its own — the whole of the available space — so it is the
          // value that fails if the available space is not genuinely net of the
          // track padding, the Scene title above the stage and the player's own
          // control bar below it. A smaller preset would fit by accident.
          presentation: { media: { v: 1, height: WATCH_GATE_MEDIA_HEIGHT } },
          video: { src: assets.video, poster: assets.poster, requireWatch: { v: 1 } },
        },
      },
      {
        id: 'done',
        type: 'outcome',
        position: { x: 640, y: 0 },
        data: {
          title: WATCH_GATE_COPY.doneTitle,
          content: 'The gate released only after the clip was genuinely played.',
          outputs: [],
          outcome: { type: 'success' },
        },
      },
    ],
    edges: [
      { id: 'intro-clip', source: 'intro', target: 'clip', sourceHandle: 'to-clip' },
      { id: 'clip-done', source: 'clip', target: 'done', sourceHandle: 'finish' },
    ],
  };
}
