import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('UnifiedNode outcome presentation contract', () => {
  const source = readFileSync(resolve('src/components/nodes/UnifiedNode.svelte'), 'utf8');

  it('uses the shared icon-and-text indicator with play-terminal continuation semantics', () => {
    expect(source).toContain('isPlayTerminal($currentScenario, id)');
    expect(source).toContain('presentation={outcomeMeta}');
    expect(source).toContain('variant="inverse"'); // multi-line since overflowMode wiring
    expect(source).toContain('outcomePresentation()');
  });

  it('does not imply an unsupported /100 score range', () => {
    expect(source).not.toContain('/100');
  });
});
