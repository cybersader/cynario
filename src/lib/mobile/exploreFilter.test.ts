import { describe, it, expect } from 'vitest';
import { buildExploreChips, filterExploreRows } from './exploreFilter';
import type { SceneRow } from './sceneRows';

function row(overrides: Partial<SceneRow> = {}): SceneRow {
  return {
    id: 'n1',
    title: 'Untitled scene',
    preview: '',
    pathCount: 0,
    terminal: false,
    isStart: false,
    mode: 'Decision',
    depth: 0,
    ...overrides,
  };
}

describe('buildExploreChips', () => {
  it('derives mode chips from the modes actually present, sorted', () => {
    const rows = [row({ mode: 'Quiz' }), row({ mode: 'Decision' }), row({ mode: 'Quiz' })];
    const chips = buildExploreChips(rows);
    const modeChips = chips.filter((c) => c.category === 'mode').map((c) => c.label);
    expect(modeChips).toEqual(['Decision', 'Quiz']);
  });

  it('always offers the fixed terminal/unlinked status chips', () => {
    const chips = buildExploreChips([row()]);
    const ids = chips.map((c) => c.id);
    expect(ids).toContain('status:terminal');
    expect(ids).toContain('status:unlinked');
  });
});

describe('filterExploreRows', () => {
  const rows: SceneRow[] = [
    row({ id: 'a', title: 'Investigate the alert', preview: 'logs and traffic', mode: 'Decision' }),
    row({
      id: 'b',
      title: 'Escalate',
      preview: 'page the on-call lead',
      mode: 'Quiz',
      terminal: false,
    }),
    row({ id: 'c', title: 'Debrief', preview: 'incident closed', mode: 'Custom', terminal: true }),
    row({ id: 'd', title: 'Orphan scene', preview: 'never reached', mode: 'Decision', depth: -1 }),
  ];
  const chips = buildExploreChips(rows);

  it('matches free text against title OR preview, case-insensitively', () => {
    expect(filterExploreRows(rows, 'ESCALATE', new Set(), chips).map((r) => r.id)).toEqual(['b']);
    expect(filterExploreRows(rows, 'traffic', new Set(), chips).map((r) => r.id)).toEqual(['a']);
  });

  it('returns everything when query and chips are empty', () => {
    expect(filterExploreRows(rows, '', new Set(), chips)).toHaveLength(4);
  });

  it('ORs multiple selections within the same category', () => {
    const selected = new Set(['mode:Decision', 'mode:Quiz']);
    const result = filterExploreRows(rows, '', selected, chips).map((r) => r.id);
    expect(result.sort()).toEqual(['a', 'b', 'd']);
  });

  it('ANDs across categories (a mode chip + a status chip)', () => {
    const selected = new Set(['mode:Decision', 'status:unlinked']);
    const result = filterExploreRows(rows, '', selected, chips).map((r) => r.id);
    expect(result).toEqual(['d']); // Decision AND unlinked — only the orphan
  });

  it('composes chips with a search query', () => {
    const selected = new Set(['status:terminal']);
    expect(filterExploreRows(rows, 'debrief', selected, chips).map((r) => r.id)).toEqual(['c']);
    expect(filterExploreRows(rows, 'escalate', selected, chips)).toHaveLength(0);
  });

  it('an empty selection in a category does not constrain results', () => {
    const selected = new Set(['status:terminal']);
    const result = filterExploreRows(rows, '', selected, chips);
    expect(result.map((r) => r.id)).toEqual(['c']);
  });
});
