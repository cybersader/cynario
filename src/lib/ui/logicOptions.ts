/**
 * Option shapes + builders for LogicPicker — the designed listbox that replaces
 * bare <select>s across the logic-authoring surfaces (R1.5).
 *
 * A PickerOption is presentation-ready: primary label (optionally mono), a
 * type BADGE (number / on-off / text / choice / list), a muted detail (e.g. the
 * variable's initial value), an optional group header, and the `∑` computed
 * marker. `variablePickerOptions` projects the scenario's declared variables +
 * computed values into that shape so every var picker shows the same badges.
 */
import type { ScenarioVariable, ComputedValue, VarType } from '@/types/scenario';
import { safeEmitFormula } from '@/lib/logic/formula';

/** Token-tone for a badge chip (maps to tokens.css roles, never hex). */
export type PickerTone = 'info' | 'success' | 'warning' | 'accent' | 'neutral';

export interface PickerOption {
  value: string;
  /** Primary label. */
  label: string;
  /** Render the label in mono (variable ids read as code). */
  mono?: boolean;
  /** Small type badge on the right (e.g. "number", "on/off"). */
  badge?: string;
  /** Badge tint. */
  tone?: PickerTone;
  /** Muted secondary line/inline detail (e.g. "= 0" initial value). */
  detail?: string;
  /** Plain-language hover-tip on the row (native title) — explains the option. */
  title?: string;
  /** Group header this option sits under (rendered once per run). */
  group?: string;
  /** Computed value — marked with the `∑` chip. */
  computed?: boolean;
  /**
   * ACTION row — not a pickable value. Choosing it fires the picker's
   * `onaction` (with this option's `value` as the action key) instead of
   * `onchange`, and it renders as a designed "+" row. Hosts opt in by
   * appending an action option (e.g. `newComputedOption()`).
   */
  action?: boolean;
}

/** Plain-language type badges — one vocabulary for every variable picker. */
export const TYPE_BADGE: Record<VarType, { label: string; tone: PickerTone }> = {
  number: { label: 'number', tone: 'info' },
  boolean: { label: 'on/off', tone: 'success' },
  string: { label: 'text', tone: 'neutral' },
  enum: { label: 'choice', tone: 'warning' },
  list: { label: 'list', tone: 'accent' },
};

/** "= 3", "= on" … the variable's initial value as a muted detail (or ''). */
function initialDetail(v: ScenarioVariable): string {
  if (v.initial === undefined) return '';
  if (typeof v.initial === 'boolean') return v.initial ? '= on' : '= off';
  const emitted = safeEmitFormula(v.initial);
  return emitted ? `= ${emitted}` : '';
}

/** One declared variable → a badged, detailed picker option. */
export function variableOption(v: ScenarioVariable, group?: string): PickerOption {
  const badge = TYPE_BADGE[v.type] ?? TYPE_BADGE.string;
  return {
    value: v.id,
    label: v.id,
    mono: true,
    badge: badge.label,
    tone: badge.tone,
    detail: initialDetail(v),
    group,
  };
}

/** One computed value → a `∑`-marked picker option. */
export function computedOption(c: ComputedValue, group?: string): PickerOption {
  const badge = TYPE_BADGE[c.type] ?? TYPE_BADGE.boolean;
  return {
    value: c.id,
    label: c.id,
    mono: true,
    badge: badge.label,
    tone: badge.tone,
    computed: true,
    group,
  };
}

/** Variables + computed values, grouped, for the shared variable pickers. */
export function variablePickerOptions(
  variables: ScenarioVariable[],
  computed: ComputedValue[] = []
): PickerOption[] {
  const groups = computed.length > 0;
  return [
    ...variables.map((v) => variableOption(v, groups ? 'Variables' : undefined)),
    ...computed.map((c) => computedOption(c, groups ? 'Computed' : undefined)),
  ];
}

/** Action key emitted when the "+ New computed variable" row is chosen. */
export const NEW_COMPUTED_ACTION = '__new-computed__';

/**
 * The opt-in create row for variable pickers: "New computed variable…" at the
 * bottom of the Computed group. Hosts that can open the computed definition
 * editor append this and handle the picker's `onaction`.
 */
export function newComputedOption(hasComputedGroup: boolean): PickerOption {
  return {
    value: NEW_COMPUTED_ACTION,
    label: 'New computed variable…',
    action: true,
    group: hasComputedGroup ? 'Computed' : undefined,
  };
}
