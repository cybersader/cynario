/**
 * Render Pipeline registry — Slice B of the mode/render-pipeline modularization
 * (dd-2026-07-06-mode-render-pipeline-modularization).
 *
 * A RENDER PIPELINE is how the shared node substrate becomes a rendered view +
 * its runtime affordances. It is keyed INDEPENDENTLY of the authoring Mode:
 * many Modes → one pipeline (Decision / Quiz / Custom → `default`, Slides →
 * `slides`). A `ModeEntry` REFERENCES a pipeline via its `pipeline` id; it owns
 * a bespoke one only when it genuinely diverges (owner decision 2026-07-06:
 * "Mode ⊥ Pipeline").
 *
 * Shape mirrors the markup-engine registry (`src/lib/markup/parser.ts`): a
 * closed id union, an entry interface, a `Record<id, entry>` table, and a
 * `getX(id)` resolver with a fail-safe fallback. This registry is DATA-ONLY
 * (framework-light — no Svelte imports): it says WHICH body renderer + WHICH
 * affordance surface a pipeline uses; the host component maps those to the
 * actual components (`<Markdown html>` vs `<SlidesView>`), exactly as `parser.ts`
 * returns a string the host mounts. That keeps the fork in ONE registered place
 * without the registry reaching into rendering internals.
 *
 * Constructs (styled-content, [[project_styled_content_construct_registry]]) will
 * plug in at the `markup` body renderer — co-located here so "add a Mode / add a
 * pipeline / add a construct" are one neighborhood.
 */

import type { ScenarioNode } from '@/types/scenario';
import { getMode, type RenderPipelineId } from './modes';
import { inferMode, isSlidesScene } from '../shared';

// Re-export the id type so pipeline consumers have a single import site.
export type { RenderPipelineId } from './modes';

/** How a pipeline renders the node body. */
export type BodyRenderer =
  | 'markup' // the markup seam → sanitized HTML → <Markdown html>
  | 'slides' // reveal.js deck → <SlidesView>
  | 'video' // interactive video stage → <VideoScene> (trusted DOM, no iframe)
  | 'image'; // passive still-image stage → <ImageScene>

/**
 * Which affordance surface a pipeline uses (Slice C wires this — the host mounts
 * `<StandardAffordances>` iff a node's pipeline is `'standard'`).
 *
 * NOTE both shipped pipelines are `'standard'` today, INCLUDING slides: a slides
 * scene renders the deck AND the standard chain (its "Continue →" is the only way
 * to advance — `SlidesView` is a message-less `allow-scripts` sandbox with no
 * postMessage nav bridge, so the deck can't route onward itself). `'none'` is
 * RESERVED for a future self-navigating pipeline; flip slides to it only once the
 * deck grows its own forward-nav. So `affordances` has one value across pipelines
 * for now — it exists as the divergence hook (a future Quiz/self-nav pipeline can
 * name a different surface without touching the player), not a live difference.
 */
export type AffordanceSurface =
  | 'standard' // the choice / input / continue / outcome chain (StandardAffordances)
  | 'none'; // RESERVED — a self-navigating pipeline (none exists yet)

export interface RenderPipeline {
  id: RenderPipelineId;
  body: BodyRenderer;
  affordances: AffordanceSurface;
}

const RENDER_PIPELINES: Record<RenderPipelineId, RenderPipeline> = {
  default: { id: 'default', body: 'markup', affordances: 'standard' },
  slides: { id: 'slides', body: 'slides', affordances: 'standard' },
  // Video: hotspots render ON the stage (trusted parent DOM — the sandbox can't
  // postMessage, see dd-2026-07-07-video-mode-grounding); outputs WITHOUT a valid
  // region still render through the standard affordance strip (fail-safe).
  video: { id: 'video', body: 'video', affordances: 'standard' },
  // Image mirrors the same fail-safe split: only successfully projected regions
  // suppress their ordinary controls; unresolved/invalid ones remain standard.
  image: { id: 'image', body: 'image', affordances: 'standard' },
};

/** Resolve a pipeline by id, falling back to `default` (fail-safe). */
export function getRenderPipeline(id: RenderPipelineId): RenderPipeline {
  return RENDER_PIPELINES[id] ?? RENDER_PIPELINES.default;
}

/**
 * The ONE render selector: a node → its render pipeline. Derives from the node's
 * Mode (`rendersAsSlides`, which reads `getMode(...).pipeline`), so player and
 * preview consult the same registry entry — no more divergent `contentType` vs
 * `rendersAsSlides` predicates.
 */
export function pipelineForNode(node: ScenarioNode | null | undefined): RenderPipeline {
  if (!node) return RENDER_PIPELINES.default;
  // Registry-true: the persisted Mode names its pipeline (Slice B intent, now
  // that pipelines outnumber the old slides/not-slides boolean). Legacy nodes
  // without a persisted Mode keep the structural slides fallback.
  if (node.data.sceneMode) return getRenderPipeline(getMode(node.data.sceneMode).pipeline);
  const inferred = inferMode(node);
  if (inferred === 'video') return RENDER_PIPELINES.video;
  if (inferred === 'image') return RENDER_PIPELINES.image;
  return getRenderPipeline(isSlidesScene(node) ? 'slides' : 'default');
}
