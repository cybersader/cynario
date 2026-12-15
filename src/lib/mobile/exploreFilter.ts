/**
 * Pure search + filter-chip logic shared by the three mobile Explore
 * variants (Library / Grouped / Timeline — dd-2026-07-12 mobile WRITE +
 * EXPLORE direction). One filter function over the SAME `SceneRow` shape
 * `sceneRows.ts` already produces, so the three variants only ever differ in
 * LAYOUT — search text + chip selection behave identically everywhere.
 */
import type { SceneRow } from './sceneRows';

export type ExploreChipCategory = 'mode' | 'status';

export interface ExploreChip {
  id: string;
  label: string;
  category: ExploreChipCategory;
}

const STATUS_CHIPS: ExploreChip[] = [
  { id: 'status:terminal', label: 'Terminal', category: 'status' },
  { id: 'status:unlinked', label: 'Unlinked', category: 'status' },
];

/**
 * Build the chip set for a row list — mode chips are DERIVED from the modes
 * actually present (never an invented/aspirational list), sorted for a
 * stable render order; the two status chips are fixed vocabulary drawn
 * straight from `SceneRow.terminal` / `SceneRow.depth`.
 */
export function buildExploreChips(rows: SceneRow[]): ExploreChip[] {
  const modes = Array.from(new Set(rows.map((r) => r.mode))).sort((a, b) => a.localeCompare(b));
  const modeChips: ExploreChip[] = modes.map((m) => ({
    id: `mode:${m}`,
    label: m,
    category: 'mode',
  }));
  return [...modeChips, ...STATUS_CHIPS];
}

function rowMatchesChip(row: SceneRow, chip: ExploreChip): boolean {
  if (chip.category === 'mode') return chip.id === `mode:${row.mode}`;
  if (chip.id === 'status:terminal') return row.terminal;
  if (chip.id === 'status:unlinked') return row.depth === -1;
  return true;
}

/**
 * Filter rows by free-text query (title + preview, case-insensitive) AND the
 * selected chips. Chips OR within a category (picking two modes shows either),
 * AND across categories (a mode chip + the Terminal chip narrows to both) —
 * the standard filter-chip composition. A category with nothing selected
 * doesn't constrain the results at all.
 */
export function filterExploreRows(
  rows: SceneRow[],
  query: string,
  selected: ReadonlySet<string>,
  chips: ExploreChip[]
): SceneRow[] {
  const q = query.trim().toLowerCase();
  const byCategory: Record<ExploreChipCategory, ExploreChip[]> = { mode: [], status: [] };
  for (const chip of chips) {
    if (selected.has(chip.id)) byCategory[chip.category].push(chip);
  }

  return rows.filter((row) => {
    if (q) {
      const haystack = `${row.title} ${row.preview}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    for (const category of Object.keys(byCategory) as ExploreChipCategory[]) {
      const active = byCategory[category];
      if (active.length === 0) continue;
      if (!active.some((chip) => rowMatchesChip(row, chip))) return false;
    }
    return true;
  });
}
