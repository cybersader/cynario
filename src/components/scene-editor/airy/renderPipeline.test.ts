import { describe, it, expect } from 'vitest';
import type { ScenarioNode } from '@/types/scenario';
import { getRenderPipeline, pipelineForNode, type RenderPipelineId } from './renderPipeline';

function node(data: Partial<ScenarioNode['data']> = {}): ScenarioNode {
  return {
    id: 'n',
    type: 'decision',
    position: { x: 0, y: 0 },
    data: { title: '', content: '', ...data },
  } as ScenarioNode;
}

describe('getRenderPipeline', () => {
  it('resolves the default pipeline (markup body, standard affordances)', () => {
    expect(getRenderPipeline('default')).toEqual({
      id: 'default',
      body: 'markup',
      affordances: 'standard',
    });
  });

  it('resolves the slides pipeline (slides body; standard affordances until it self-navigates)', () => {
    // Slides currently use the standard surface too — the "Continue" affordance is
    // the only way to advance a deck (SlidesView is a message-less sandbox).
    expect(getRenderPipeline('slides')).toEqual({
      id: 'slides',
      body: 'slides',
      affordances: 'standard',
    });
  });

  it('falls back to default for an unknown id (fail-safe)', () => {
    expect(getRenderPipeline('nope' as RenderPipelineId).id).toBe('default');
  });
});

describe('pipelineForNode — the ONE render selector', () => {
  it('null/undefined node → default', () => {
    expect(pipelineForNode(null).id).toBe('default');
    expect(pipelineForNode(undefined).id).toBe('default');
  });

  it('Slides Mode → slides pipeline', () => {
    expect(pipelineForNode(node({ sceneMode: 'slides' })).body).toBe('slides');
  });

  it('Image Mode → image pipeline', () => {
    expect(pipelineForNode(node({ sceneMode: 'image' })).body).toBe('image');
  });

  it('Decision / Quiz / Custom Modes → the SAME default pipeline (Mode ⊥ Pipeline)', () => {
    expect(pipelineForNode(node({ sceneMode: 'decision' })).id).toBe('default');
    expect(pipelineForNode(node({ sceneMode: 'quiz' })).id).toBe('default');
    expect(pipelineForNode(node({ sceneMode: 'custom' })).id).toBe('default');
  });

  it('legacy node (no sceneMode) uses Video/Image config before Slides inference', () => {
    expect(
      pipelineForNode(
        node({
          image: {
            v: 1,
            src: `asset:sha256-${'a'.repeat(64)}`,
            accessibility: { kind: 'decorative' },
          },
        })
      ).body
    ).toBe('image');
    expect(pipelineForNode(node({ contentType: 'slides' })).body).toBe('slides');
    expect(pipelineForNode(node({ contentType: 'markdown' })).body).toBe('markup');
  });
});
