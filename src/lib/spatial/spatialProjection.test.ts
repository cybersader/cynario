import { describe, expect, it } from 'vitest';
import { projectsOnSpatialStage } from './spatialProjection';

describe('projectsOnSpatialStage', () => {
  it('projects only when pipeline, resolved stage, and valid presentation all match', () => {
    for (const pipeline of [false, true]) {
      for (const stage of [false, true]) {
        for (const presentation of [false, true]) {
          expect(projectsOnSpatialStage(pipeline, stage, presentation)).toBe(
            pipeline && stage && presentation
          );
        }
      }
    }
  });
});
