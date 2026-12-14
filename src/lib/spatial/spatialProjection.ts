/**
 * One pure predicate for stage projection. An ordinary control is suppressed only
 * when the matching pipeline is active, its stage resolved successfully, and the
 * Output carries a valid mode-specific presentation.
 */
export function projectsOnSpatialStage(
  activeMatchingPipeline: boolean,
  hasResolvedStage: boolean,
  hasValidPresentation: boolean
): boolean {
  return activeMatchingPipeline && hasResolvedStage && hasValidPresentation;
}
