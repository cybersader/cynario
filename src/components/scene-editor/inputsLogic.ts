/**
 * Pure authoring logic for the "+ Ask for input" gesture in SceneSource.svelte.
 * Extracted (like actionsLogic.ts / conditionLogic.ts) so the round-trip —
 * create an input-Output, switch its type, rebind its var, edit enum options —
 * is unit-testable without a component harness.
 *
 * MODEL (locked, dd-2026-06-28 §Q3 REVISED): player input is an `Output` whose
 * `type` is one of text/number/enum/boolean and whose field config lives on
 * `input: InputConfig`. The captured value lands in `input.var` via a `capture`
 * Action wired into the Scene's `onExit` — the SAME record-once log path the
 * runtime already replays. These helpers keep that capture Action in lockstep
 * with the Output's `input.var` so the value is captured exactly once (never
 * doubled, never orphaned).
 */
import { v4 as uuidv4 } from 'uuid';
import type { Output, OutputType, InputConfig } from '@/types/scenario';
import type { Action } from '@/lib/logic/types';

/** The player-input Output kinds this gesture authors. */
export const INPUT_TYPES = ['text', 'number', 'enum', 'multi', 'boolean'] as const;
export type InputType = (typeof INPUT_TYPES)[number];

export interface InputTypeDef {
  type: InputType;
  /** Friendly label shown in the type picker. */
  label: string;
}

/** Author-facing input kinds, in picker order. */
export const INPUT_TYPE_DEFS: InputTypeDef[] = [
  { type: 'text', label: 'Text' },
  { type: 'number', label: 'Number' },
  { type: 'enum', label: 'Choice' },
  { type: 'multi', label: 'Select many' },
  { type: 'boolean', label: 'Yes / No' },
];

export function isInputType(t: OutputType | string | undefined): t is InputType {
  return !!t && (INPUT_TYPES as readonly string[]).includes(t);
}

/** True when an Output is a player-input element (vs an activate-to-route one). */
export function isInputOutput(o: Output): boolean {
  return isInputType(o.type);
}

// ── capture-Action wiring (the value's path into the var) ────────────────────

function captureFor(varName: string): Action {
  return { type: 'capture', var: varName, from: 'eventValue' };
}
function isCaptureFor(a: Action, varName: string): boolean {
  return a.type === 'capture' && a.var === varName;
}
/** Append a capture for `varName` unless one already exists (no double-capture). */
function ensureCapture(onExit: Action[], varName: string): Action[] {
  if (!varName) return onExit;
  if (onExit.some((a) => isCaptureFor(a, varName))) return onExit;
  return [...onExit, captureFor(varName)];
}

/** Next free `inputN` var name not already bound by an input on this Scene. */
export function uniqueInputVar(outputs: Output[]): string {
  const used = new Set(outputs.map((o) => o.input?.var).filter((v): v is string => !!v));
  let i = 1;
  while (used.has(`input${i}`)) i++;
  return `input${i}`;
}

/**
 * A label for a NEW output that won't read as a duplicate of an existing one on
 * the Scene. If `base` (e.g. the default `'Your answer'`) is free, use it as-is;
 * otherwise suffix a counter (`'Your answer 2'`) — mirroring how `uniqueInputVar`
 * disambiguates vars. Creation-time only: never rewrites saved labels, and an
 * author is still free to type any label (including a dup) afterward.
 */
export function uniqueOutputLabel(outputs: Output[], base: string): string {
  const used = new Set(outputs.map((o) => o.label).filter((l): l is string => !!l));
  if (!used.has(base)) return base;
  let i = 2;
  while (used.has(`${base} ${i}`)) i++;
  return `${base} ${i}`;
}

/** Immutable reorder (drag + mobile up/down), mirrors actionsLogic.move. */
export function move<T>(items: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) {
    return items;
  }
  const next = [...items];
  const [m] = next.splice(from, 1);
  next.splice(to, 0, m);
  return next;
}

/**
 * One atomic edit result: the new outputs array AND the new Scene onExit. The
 * caller commits BOTH in a single store update so the Output and its capture
 * Action never desync.
 */
export interface InputEdit {
  outputs: Output[];
  onExit: Action[];
}

/**
 * Seed for a one-click capture block (BLOCKS-1). Lets a caller mint a NON-text
 * input in one gesture — e.g. the toolbar's "Multiple choice" block (an `enum`
 * with starter options). Omitted → the historical text default (unchanged).
 */
export interface InputSeed {
  /** Element type (default `text`). */
  type?: InputType;
  /** Field label (default `'Your answer'`). */
  label?: string;
  /** Starter options for `enum` / `multi` (default a single `'Option 1'`). */
  options?: string[];
}

/**
 * Create a fresh input-Output + its capture wiring. Defaults to a text field
 * (the historical behavior); an optional `seed` mints another kind in one step
 * (the "Multiple choice" one-click seeds an `enum` with starter options). The
 * var name still comes from `uniqueInputVar` — NO new naming scheme.
 */
export function addInput(outputs: Output[], onExit: Action[], seed?: InputSeed): InputEdit {
  const varName = uniqueInputVar(outputs);
  const type = seed?.type ?? 'text';
  const input: InputConfig = { var: varName };
  if (type === 'enum' || type === 'multi') {
    input.options = seed?.options?.length ? [...seed.options] : ['Option 1'];
  }
  const output: Output = {
    id: uuidv4(),
    type,
    // Disambiguate at creation so a fresh capture never mints a second bare
    // identical default (the "two 'Your answer' fields" the owner hit on B2).
    label: uniqueOutputLabel(outputs, seed?.label ?? 'Your answer'),
    order: outputs.length,
    input,
  };
  return { outputs: [...outputs, output], onExit: ensureCapture(onExit, varName) };
}

/**
 * Adopt a dangling `[label](input:id)` marker into a real input-Output + its
 * capture wiring (paste-adoption, dd-2026-07-09 §2). The id-accepting sibling of
 * `addInput`: it HONORS the marker's id (so the live resolver stops reporting the
 * marker dangling) instead of minting a fresh uuid, and takes the capture var the
 * caller minted (owner-resolved Q1: auto-mint a fresh var per adopted input).
 * Type defaults `text`; the author switches it post-adopt. Reuses `ensureCapture`
 * so the capture Action stays in lockstep with `input.var`, exactly like addInput.
 */
export function adoptInput(
  outputs: Output[],
  onExit: Action[],
  opts: { id: string; label?: string; var: string }
): InputEdit {
  const output: Output = {
    id: opts.id,
    type: 'text',
    label: opts.label || 'Your answer',
    order: outputs.length,
    input: { var: opts.var },
  };
  return { outputs: [...outputs, output], onExit: ensureCapture(onExit, opts.var) };
}

/** Remove an input-Output and the capture wiring it owned. */
export function removeInput(outputs: Output[], onExit: Action[], id: string): InputEdit {
  const target = outputs.find((o) => o.id === id);
  const v = target?.input?.var;
  return {
    outputs: outputs.filter((o) => o.id !== id),
    onExit: v ? onExit.filter((a) => !isCaptureFor(a, v)) : onExit,
  };
}

/** Re-point the bound var, keeping the capture in lockstep (rename, never dup). */
export function setInputVar(
  outputs: Output[],
  onExit: Action[],
  id: string,
  newVar: string
): InputEdit {
  const target = outputs.find((o) => o.id === id);
  const oldVar = target?.input?.var;
  const outs = outputs.map((o) =>
    o.id === id ? { ...o, input: { ...(o.input ?? { var: newVar }), var: newVar } } : o
  );
  // Rename the existing capture; if there was none (or no match), ensure one.
  let next =
    oldVar && oldVar !== newVar
      ? onExit.map((a) => (isCaptureFor(a, oldVar) ? { ...a, var: newVar } : a))
      : onExit;
  next = ensureCapture(next, newVar);
  return { outputs: outs, onExit: next };
}

/**
 * Switch the input's element type. Capture wiring is untouched (the var is the
 * same). Seeds type-specifics: enum gets a starter option so it is never empty.
 */
export function setInputType(outputs: Output[], id: string, type: InputType): Output[] {
  return outputs.map((o) => {
    if (o.id !== id) return o;
    const input: InputConfig = { ...(o.input ?? { var: '' }) };
    if ((type === 'enum' || type === 'multi') && (!input.options || input.options.length === 0)) {
      input.options = ['Option 1'];
    }
    return { ...o, type, input };
  });
}

/** Merge a patch into an input-Output's field config. */
export function patchInputConfig(
  outputs: Output[],
  id: string,
  patch: Partial<InputConfig>
): Output[] {
  return outputs.map((o) =>
    o.id === id ? { ...o, input: { ...(o.input ?? { var: '' }), ...patch } } : o
  );
}

function withOptions(outputs: Output[], id: string, fn: (_opts: string[]) => string[]): Output[] {
  return outputs.map((o) => {
    if (o.id !== id) return o;
    const options = fn([...(o.input?.options ?? [])]);
    return { ...o, input: { ...(o.input ?? { var: '' }), options } };
  });
}

export function addOption(outputs: Output[], id: string): Output[] {
  return withOptions(outputs, id, (opts) => [...opts, `Option ${opts.length + 1}`]);
}
export function renameOption(outputs: Output[], id: string, idx: number, value: string): Output[] {
  return withOptions(outputs, id, (opts) => opts.map((o, i) => (i === idx ? value : o)));
}
export function removeOption(outputs: Output[], id: string, idx: number): Output[] {
  return withOptions(outputs, id, (opts) => opts.filter((_, i) => i !== idx));
}
export function moveOption(outputs: Output[], id: string, from: number, to: number): Output[] {
  return withOptions(outputs, id, (opts) => move(opts, from, to));
}
