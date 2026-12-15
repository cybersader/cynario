import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LENSES, getLens, resolveLenses } from './sceneLenses';

/**
 * Owner report (2026-08-05): "WHERE was 'successful outcome' assigned on the node
 * — how is that node green — can we assign custom leaf statuses? How do those
 * feed into the score? I don't see anything useful in the builder for all that."
 *
 * There was no authoring surface at all: `scenarioStore` had zero write paths for
 * `data.outcome`, so an ending's status could only arrive via imported/fixture
 * JSON. Owner decision (2026-08-05): a Scene with no outputs IS an ending, and
 * the lens is called "Ending".
 */
describe('Ending lens', () => {
  const lens = readFileSync(resolve('src/components/scene-editor/airy/EndingLens.svelte'), 'utf8');
  const panel = readFileSync(
    resolve('src/components/scene-editor/airy/PerspectivePanel.svelte'),
    'utf8'
  );

  it('is a universal base lens, after Facilitation in the base strip', () => {
    expect(LENSES.map((l) => l.id)).toEqual([
      'paths',
      'rules',
      'reads',
      'facilitation',
      'ending',
      'style',
    ]);
    expect(getLens('ending').label).toBe('Ending');
  });

  it('stays in the strip when a Mode contributes its own lens', () => {
    expect(resolveLenses(['regions']).map((l) => l.id)).toEqual([
      'paths',
      'rules',
      'reads',
      'facilitation',
      'ending',
      'style',
      'regions',
    ]);
  });

  it('is rendered by the panel', () => {
    expect(panel).toContain("bodyLens === 'ending'");
    expect(panel).toContain('<EndingLens nodeId={node.id} />');
  });

  it('writes through the existing undo-safe field-level helper, not a new store path', () => {
    expect(lens).toContain(
      "import { currentScenario, updateNodeData } from '@/stores/scenarioStore'"
    );
    expect(lens).toContain('updateNodeData(nodeId, { outcome');
  });

  it('treats "no outputs" as the definition of an ending', () => {
    expect(lens).toContain('const isEnding = $derived(outputs.length === 0)');
  });

  it('explains why a scene with paths is not an ending, instead of hiding', () => {
    expect(lens).toContain('data-ending-state="continues"');
    expect(lens).toContain('This scene continues.');
  });

  it('offers the three default statuses plus an unspecified option', () => {
    // The three defaults come from one list rendered through a dynamic attribute;
    // "unspecified" is a separate literal because it means "no outcome data".
    for (const status of ['success', 'failure', 'neutral']) {
      expect(lens).toContain(`value: '${status}'`);
    }
    expect(lens).toContain('data-ending-status={status.value}');
    expect(lens).toContain('data-ending-status="unspecified"');
    expect(lens).toContain('updateNodeData(nodeId, { outcome: undefined })');
  });

  it('offers custom scenario statuses beside the built-ins and manages definitions once', () => {
    expect(lens).toContain('data-ending-status={status.id}');
    expect(lens).toContain('Manage statuses');
    expect(lens).toContain('data-status-manager');
    expect(lens).toContain('ENDING_STATUS_PALETTE');
    expect(lens).toContain('Colours used in this scenario');
    expect(lens).toContain('Custom colour');
    expect(lens.indexOf('Curated colours')).toBeLessThan(lens.indexOf('Custom colour'));
    expect(lens).toContain('addEndingStatus');
    expect(lens).toContain('updateEndingStatus');
    expect(lens).toContain('removeEndingStatus');
  });

  // Authoring is now driven for real — status, score and closing feedback are
  // edited on a mounted lens and asserted against the store, with one undo
  // restoring the prior outcome. See `endingLens.authoring.test.ts`. The old
  // case asserted only that the source mentioned two data attributes.

  it('states how ranked scenario rules relate to this ending, where the score is set', () => {
    expect(lens).toContain('data-ending-ranked');
    expect(lens).toContain('outcomeRules');
    expect(lens).toMatch(/first rule whose condition matches wins/i);
  });

  it('reuses the shared presentation projection rather than restating labels', () => {
    expect(lens).toContain("import { outcomePresentation } from '@/lib/outcomePresentation'");
    expect(lens).toContain('presentation={preview}');
  });
});
