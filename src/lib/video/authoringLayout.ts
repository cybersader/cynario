/**
 * Video Mode authoring-stage sizing.
 *
 * The math is NOT video-specific and no longer lives here: it moved to the
 * mode-neutral `src/lib/authoringStage.ts` so the Slides preview fits with the
 * SAME mechanism instead of a second, divergent one. This module stays as the
 * Video-flavoured facade — every existing Video call site and test keeps its
 * original import path and names.
 */

export {
  DEFAULT_STAGE_ASPECT_RATIO as DEFAULT_VIDEO_ASPECT_RATIO,
  AUTHORING_FIT_MAX_WIDTH as VIDEO_AUTHORING_FIT_MAX_WIDTH,
  computeAuthoringStageSize as computeVideoAuthoringStageSize,
} from '../authoringStage';

export type {
  AuthoringStageMode as VideoAuthoringStageMode,
  AuthoringStageLayoutInput as VideoAuthoringLayoutInput,
  AuthoringStageSize as VideoAuthoringStageSize,
} from '../authoringStage';
