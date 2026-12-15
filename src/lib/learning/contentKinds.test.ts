import { describe, expect, it } from 'vitest';
import { resolveLearningContentHandler, type LearningContentHandler } from './contentKinds';

const scenarioHandler: LearningContentHandler = {
  kind: 'scenario',
  async load(content) {
    return content.id;
  },
};

describe('learning content dispatch', () => {
  it('dispatches through the content kind seam', () => {
    expect(resolveLearningContentHandler({ kind: 'scenario' }, [scenarioHandler])).toBe(
      scenarioHandler
    );
  });

  it('fails visibly for an unsupported future content kind', () => {
    expect(() =>
      resolveLearningContentHandler({ kind: 'knowledge-app' }, [scenarioHandler])
    ).toThrow('Unsupported learning content kind: knowledge-app');
  });
});
