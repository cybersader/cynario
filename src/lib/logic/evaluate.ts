/**
 * Pure interpreter for the logic AST (see ./types). No `eval`/`Function`/`with`.
 * Always terminates (no iteration ops, depth-capped recursion). Safe to run on
 * untrusted ASTs received over P2P, provided `validateAst` gated them on import.
 */
import {
  type Json,
  type LogicNode,
  type EvalContext,
  type Action,
  LogicError,
  MAX_DEPTH,
  MAX_NODES,
  ALLOWED_OPS,
  ALLOWED_FNS,
  FORBIDDEN_KEYS,
  RESERVED_PREFIX,
} from './types';
import { captureValueFor } from './formCapture';

function isOpNode(n: unknown): n is Record<string, Json> {
  return typeof n === 'object' && n !== null && !Array.isArray(n) && Object.keys(n).length === 1;
}

/** truthy rule (documented + fixed): false for false/null/undefined/0/''/[]; else true. */
export function truthy(v: unknown): boolean {
  if (v === null || v === undefined || v === false) return false;
  if (v === 0 || v === '') return false;
  if (Array.isArray(v) && v.length === 0) return false;
  return true;
}

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0; // no NaN/Infinity leaks
}

/**
 * Safe string coercion for the string functions. Never returns the leaky
 * `[object Object]` and never throws: primitives stringify directly, non-finite
 * numbers collapse to '0' (mirrors `num`), and arrays/objects JSON-encode (with
 * a fallback to '' if that ever fails). No JS built-in is reached via the value.
 */
function str(v: unknown): string {
  if (typeof v === 'string') return v;
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '0';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  try {
    return JSON.stringify(v) ?? '';
  } catch {
    return '';
  }
}

/**
 * Explicit allow-list of PURE function implementations dispatched by the
 * `{ fn, args }` node. Keyed by the exact name string in a `Map` — NO dynamic
 * property access that could reach a prototype / JS built-in. Every numeric path
 * reuses `num` (NaN/Infinity-safe); string paths reuse `str` (safe coercion);
 * type-confused inputs (`length(42)`, `join("x")`) fail closed to a documented
 * value rather than throwing. Args are already evaluated + AST-bounded, so no
 * implementation can iterate unbounded.
 *
 * Exported as THE one audited function core: the templating filter allow-list
 * (src/lib/templating/render.ts FILTERS) dispatches into these same
 * implementations — transform semantics (clamping, coercion) are never
 * reimplemented at the edges.
 */
export const ALLOWED_FN_IMPLS = new Map<string, (args: unknown[]) => unknown>([
  [
    'round',
    (a) => {
      const x = num(a[0]);
      const places = a.length > 1 ? Math.floor(num(a[1])) : 0;
      if (places <= 0) return Math.round(x);
      const f = Math.pow(10, Math.min(places, 100)); // cap → never Infinity
      return Math.round(x * f) / f;
    },
  ],
  ['floor', (a) => Math.floor(num(a[0]))],
  ['ceil', (a) => Math.ceil(num(a[0]))],
  ['abs', (a) => Math.abs(num(a[0]))],
  ['min', (a) => (a.length ? Math.min(...a.map(num)) : 0)],
  ['max', (a) => (a.length ? Math.max(...a.map(num)) : 0)],
  [
    'length',
    (a) => {
      const v = a[0];
      return Array.isArray(v) || typeof v === 'string' ? v.length : 0; // wrong type → 0
    },
  ],
  ['upper', (a) => str(a[0]).toUpperCase()],
  ['lower', (a) => str(a[0]).toLowerCase()],
  ['trim', (a) => str(a[0]).trim()],
  [
    'join',
    (a) => {
      const v = a[0];
      if (!Array.isArray(v)) return ''; // wrong type → '' (fail closed)
      const sep = a.length > 1 ? str(a[1]) : ',';
      return v.map(str).join(sep);
    },
  ],
  ['toNumber', (a) => num(a[0])], // "abc" → 0 (NaN-safe)
  ['toString', (a) => str(a[0])],
]);

/**
 * Sentinel for "this path names no binding". Distinct from `undefined`, which a
 * present binding could legitimately hold — see `isResolvableVar`.
 */
const UNRESOLVED = Symbol('unresolved');

/** Walk a dot-path, own-keys only, proto-safe. Misses return UNRESOLVED. */
function lookupVar(path: string, ctx: EvalContext): unknown {
  if (path === '' || path === '.') return ctx.vars;
  let cur: unknown = ctx.vars;
  for (const seg of path.split('.')) {
    if (FORBIDDEN_KEYS.has(seg)) return UNRESOLVED;
    if (cur === null || typeof cur !== 'object') return UNRESOLVED;
    if (!Object.prototype.hasOwnProperty.call(cur, seg)) return UNRESOLVED;
    cur = (cur as Record<string, unknown>)[seg];
  }
  return cur;
}

/** Resolve a dot-path against the context, own-keys only, proto-safe. */
function resolveVar(path: string, ctx: EvalContext): unknown {
  const found = lookupVar(path, ctx);
  return found === UNRESOLVED ? undefined : found;
}

/**
 * UNRESOLVABLE is not the same as FALSY — the narrow signal that keeps them
 * apart.
 *
 * For a VALUE the collapse is right: a missing binding reads as `undefined`,
 * which is falsy, so a plain `{% if typo %}` hides its body (fail closed). For a
 * NEGATING conditional the same collapse INVERTS into a leak: `{% unless typo %}`
 * negates "missing ⇒ falsy" into "show the gated body". Callers that negate ask
 * this first and fail closed when it is false.
 *
 * Reports only whether the path NAMES a real own binding; it says nothing about
 * the value, so `false`/`0`/`''` are all resolvable (and `{% unless flag %}` with
 * `flag === false` keeps showing, which is `unless` working correctly). Two
 * shapes are deliberately treated as unresolvable, both fail-closed:
 *   - the empty / self path (`''`, `'.'`), which names no binding even though
 *     `lookupVar` hands back the whole namespace;
 *   - a binding present but holding `undefined` — indistinguishable from an
 *     absent one for gating, and unreachable from JSON scenario data anyway.
 */
export function isResolvableVar(path: string, ctx: EvalContext): boolean {
  if (path === '' || path === '.') return false;
  const found = lookupVar(path, ctx);
  return found !== UNRESOLVED && found !== undefined;
}

/**
 * Does EVERY `{var}` reference inside `node` name a real binding? The AST-level
 * form of `isResolvableVar`, for callers holding a condition rather than a bare
 * path (markdoc builds one from its parse tree). Pure, terminating, depth-capped;
 * anything malformed or over-deep answers `false` (fail closed), never throws.
 *
 * `{var:[path, default]}` counts as resolvable even on a miss: the author supplied
 * the fallback, so the reference is intentionally defined.
 */
export function allVarsResolve(node: LogicNode, ctx: EvalContext, depth = 0): boolean {
  if (depth > MAX_DEPTH) return false;
  if (node === null || typeof node !== 'object') return true; // a literal is bound
  if (Array.isArray(node)) return node.every((n) => allVarsResolve(n, ctx, depth + 1));
  const rec = node as Record<string, Json>;
  if (Object.prototype.hasOwnProperty.call(rec, 'fn')) {
    const rawArgs = rec.args;
    const list: Json[] = Array.isArray(rawArgs) ? rawArgs : rawArgs === undefined ? [] : [rawArgs];
    return list.every((a) => allVarsResolve(a, ctx, depth + 1));
  }
  if (!isOpNode(rec)) return false;
  const op = Object.keys(rec)[0];
  const rawArg = rec[op];
  if (op === 'var') {
    if (Array.isArray(rawArg) && rawArg.length > 1) return true; // explicit default
    const path = Array.isArray(rawArg) ? String(rawArg[0] ?? '') : String(rawArg ?? '');
    return isResolvableVar(path, ctx);
  }
  return (Array.isArray(rawArg) ? rawArg : [rawArg]).every((a) =>
    allVarsResolve(a, ctx, depth + 1)
  );
}

/** Evaluate an AST node to a value. Throws LogicError on bad ops / depth. */
export function evaluate(node: LogicNode, ctx: EvalContext, depth = 0): unknown {
  if (depth > MAX_DEPTH) throw new LogicError('max depth exceeded');

  // primitives
  if (node === null || typeof node !== 'object') return node;
  // bare arrays evaluate element-wise
  if (Array.isArray(node)) return node.map((n) => evaluate(n, ctx, depth + 1));

  // function-dispatch node: { fn:"round", args:[...] }. Detected before the
  // single-key op check (it carries two keys). Name is matched against the
  // explicit allow-list Map — an unknown / non-string / proto-named `fn`
  // (`__proto__`, `constructor`, `toString`, …) returns undefined from the Map
  // and FAILS CLOSED via LogicError; it can never reach a JS built-in.
  if (Object.prototype.hasOwnProperty.call(node, 'fn')) {
    const rec = node as Record<string, Json>;
    const name = rec.fn;
    if (typeof name !== 'string') throw new LogicError('fn name must be a string');
    if (FORBIDDEN_KEYS.has(name)) throw new LogicError(`function not allowed: ${name}`);
    const impl = ALLOWED_FN_IMPLS.get(name);
    if (!impl) throw new LogicError(`function not allowed: ${name}`);
    const rawArgs = rec.args;
    const argList: Json[] = Array.isArray(rawArgs)
      ? rawArgs
      : rawArgs === undefined
        ? []
        : [rawArgs];
    const argv = argList.map((a) => evaluate(a, ctx, depth + 1));
    return impl(argv);
  }

  if (!isOpNode(node)) throw new LogicError('node must be a single-key operation');
  const op = Object.keys(node)[0];
  if (!ALLOWED_OPS.has(op)) throw new LogicError(`operator not allowed: ${op}`);

  const rawArg = (node as Record<string, Json>)[op];
  const args: Json[] = Array.isArray(rawArg) ? rawArg : [rawArg];
  const ev = (i: number) => evaluate(args[i], ctx, depth + 1);
  const evAll = () => args.map((a) => evaluate(a, ctx, depth + 1));

  switch (op) {
    case 'var': {
      // {var:"x"} or {var:["x", default]}
      const path = Array.isArray(rawArg) ? String(rawArg[0] ?? '') : String(rawArg ?? '');
      const found = resolveVar(path, ctx);
      if (found !== undefined) return found;
      return Array.isArray(rawArg) && rawArg.length > 1
        ? evaluate(rawArg[1], ctx, depth + 1)
        : undefined;
    }
    case '==':
      return ev(0) === ev(1); // values are declared-typed primitives
    case '!=':
      return ev(0) !== ev(1);
    case '>':
      return num(ev(0)) > num(ev(1));
    case '>=':
      return num(ev(0)) >= num(ev(1));
    case '<':
      return num(ev(0)) < num(ev(1));
    case '<=':
      return num(ev(0)) <= num(ev(1));
    case 'and':
      return evAll().every(truthy);
    case 'or':
      return evAll().some(truthy);
    case 'not':
    case '!':
      return !truthy(ev(0));
    case 'between': {
      const x = num(ev(0));
      return x >= num(ev(1)) && x <= num(ev(2));
    }
    case 'in': {
      const needle = ev(0);
      const hay = ev(1);
      if (Array.isArray(hay)) return hay.includes(needle as Json);
      if (typeof hay === 'string') return hay.includes(String(needle));
      return false;
    }
    case 'contains': {
      const hay = ev(0);
      const needle = ev(1);
      if (Array.isArray(hay)) return hay.includes(needle as Json);
      if (typeof hay === 'string') return hay.includes(String(needle));
      return false;
    }
    case 'isEmpty': {
      const v = ev(0);
      return v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);
    }
    case 'count':
    case 'length': {
      // cardinality of a list or string; anything else (incl. missing) → 0.
      // Bounded, terminating, O(1) read — closes multi-select "pick 2–4" / "N of M".
      const v = ev(0);
      if (Array.isArray(v) || typeof v === 'string') return v.length;
      return 0;
    }
    case 'if': {
      // [cond, then, cond2, then2, ..., else?]
      let i = 0;
      for (; i + 1 < args.length; i += 2) {
        if (truthy(evaluate(args[i], ctx, depth + 1))) return evaluate(args[i + 1], ctx, depth + 1);
      }
      return i < args.length ? evaluate(args[i], ctx, depth + 1) : null;
    }
    case '+':
      return evAll().reduce<number>((a, b) => a + num(b), 0);
    case '*':
      return evAll().reduce<number>((a, b) => a * num(b), 1);
    case '-': {
      const xs = evAll();
      if (xs.length === 1) return -num(xs[0]);
      return num(xs[0]) - xs.slice(1).reduce<number>((a, b) => a + num(b), 0);
    }
    case '/': {
      const a = num(ev(0));
      const b = num(ev(1));
      return b === 0 ? 0 : a / b; // div-by-zero → 0, never Infinity/NaN
    }
    case '%': {
      const b = num(ev(1));
      return b === 0 ? 0 : num(ev(0)) % b;
    }
    case 'min':
      return Math.min(...evAll().map(num));
    case 'max':
      return Math.max(...evAll().map(num));
    default:
      throw new LogicError(`unhandled operator: ${op}`);
  }
}

/** Evaluate to a boolean condition; never throws (bad AST → false). */
export function evaluateCondition(node: LogicNode, ctx: EvalContext): boolean {
  try {
    return truthy(evaluate(node, ctx));
  } catch {
    return false;
  }
}

/** Evaluate to a value; never throws (bad AST → fallback). */
export type EvaluationDiagnostic = 'evaluated' | 'evaluation-failed';

export function safeEvaluate(
  node: LogicNode,
  ctx: EvalContext,
  fallback: unknown = null,
  diagnostic?: (status: EvaluationDiagnostic) => void
): unknown {
  let value: unknown;
  let status: EvaluationDiagnostic;
  try {
    value = evaluate(node, ctx);
    status = 'evaluated';
  } catch {
    value = fallback;
    status = 'evaluation-failed';
  }
  // Diagnostics cannot change normal evaluation or expose exception contents.
  try {
    diagnostic?.(status);
  } catch {
    /* Observers never affect runtime results. */
  }
  return value;
}

/** Apply a list of actions to the variable map, returning a NEW map (pure). */
export function applyActions(actions: Action[], ctx: EvalContext): Record<string, unknown> {
  const next: Record<string, unknown> = { ...ctx.vars };
  // Threads the recorded eventValue so a `capture` action can read it; value
  // sides of other actions evaluate against the running store as before. The
  // rng / recorded / onRecord trio carries the record-once machinery for
  // `roll` (and `capture`): on live play `rng` draws + `onRecord` stamps; on
  // replay `recorded` is present and re-read, with no rng in reach.
  const localCtx: EvalContext = {
    vars: next,
    eventValue: ctx.eventValue,
    rng: ctx.rng,
    recorded: ctx.recorded,
    onRecord: ctx.onRecord,
  };
  for (const a of actions) {
    // Belt-and-suspenders (P4): the import gate (validateScenario.checkActions)
    // rejects a non-string / empty `var`, but applyActions also runs on
    // resume/replay of a persisted log whose scenario could have drifted, so we
    // never index the store with a non-string key — skip the whole action
    // rather than let `a.var.startsWith` throw a TypeError that would escape
    // through startSession/rebuildStateFromLog and white-screen the player. An
    // unrecognized `type` matches no case below and is a silent no-op already.
    if (typeof a?.var !== 'string' || a.var.length === 0) continue;
    // proto-pollution guard + reserved read-only keys (`_visits`/`_path`/…):
    // an action may never write implicit/derived state, only declared vars.
    if (FORBIDDEN_KEYS.has(a.var) || a.var.startsWith(RESERVED_PREFIX)) continue;
    switch (a.type) {
      case 'set':
        next[a.var] = safeEvaluate(a.value, localCtx);
        break;
      case 'inc':
        next[a.var] =
          num(next[a.var]) + (a.value === undefined ? 1 : num(safeEvaluate(a.value, localCtx)));
        break;
      case 'dec':
        next[a.var] =
          num(next[a.var]) - (a.value === undefined ? 1 : num(safeEvaluate(a.value, localCtx)));
        break;
      case 'toggle':
        next[a.var] = !truthy(next[a.var]);
        break;
      case 'setFlag':
        next[a.var] = true;
        break;
      case 'clearFlag':
        next[a.var] = false;
        break;
      case 'add': {
        // Type-aware + fail-closed: append to an existing list; seed a new list
        // when the var is missing (the common first-add case). A target that is
        // a NON-list (number/string/bool) is left UNTOUCHED — no overwrite, no
        // type corruption, no throw. UI type-guards land in a later slice.
        const cur = next[a.var];
        if (Array.isArray(cur)) {
          next[a.var] = [...cur, safeEvaluate(a.value, localCtx) as Json];
        } else if (cur === undefined || cur === null) {
          next[a.var] = [safeEvaluate(a.value, localCtx) as Json];
        } // else: non-list target → no-op (fail closed)
        break;
      }
      case 'remove': {
        // Type-aware + fail-closed: filter only when the target is a list; a
        // non-list target is left UNTOUCHED rather than clobbered to [].
        const cur = next[a.var];
        if (Array.isArray(cur)) {
          const item = safeEvaluate(a.value, localCtx);
          next[a.var] = cur.filter((x) => x !== item);
        } // else: non-list target → no-op (fail closed)
        break;
      }
      case 'clamp': {
        // Type-aware + fail-closed: clamp only an actual finite number; any
        // other target (string/list/bool/missing) is left UNTOUCHED rather than
        // coerced to 0 and corrupted into a number.
        const cur = next[a.var];
        if (typeof cur === 'number' && Number.isFinite(cur)) {
          const lo = num(safeEvaluate(a.min, localCtx));
          const hi = num(safeEvaluate(a.max, localCtx));
          next[a.var] = Math.min(hi, Math.max(lo, cur));
        } // else: non-number target → no-op (fail closed)
        break;
      }
      case 'capture': {
        // The one write sourced from OUTSIDE the namespace: the recorded
        // event payload (player input/RNG/time). Already validated/coerced at
        // the input sink before it was recorded; here we only assign it.
        // On REPLAY the value is re-read from `recorded` (keyed by the target
        // var); on LIVE play it comes from `eventValue` and is stamped once via
        // `onRecord`. A missing value leaves the var untouched (fail closed).
        // A batched form submit records `{kind:'form', values}`; the capture
        // then takes only its own var's field (see ./formCapture).
        const key = a.var;
        const replayed =
          localCtx.recorded && Object.prototype.hasOwnProperty.call(localCtx.recorded, key);
        const v = replayed ? localCtx.recorded![key] : captureValueFor(localCtx.eventValue, key);
        if (v !== undefined) {
          next[a.var] = v;
          if (!replayed) localCtx.onRecord?.(key, v, 'capture');
        }
        break;
      }
      case 'roll': {
        // record-once RNG. On replay the recorded value is re-read (never
        // re-drawn); on live play a seeded `rng` draws an inclusive integer in
        // [min,max] (default 1..6) and stamps it once via `onRecord`. With no
        // recorded value AND no rng it is a no-op — the replay path holds no
        // rng, so it can never reach an uncontrolled source.
        const key = a.id ?? a.var;
        const replayed =
          localCtx.recorded && Object.prototype.hasOwnProperty.call(localCtx.recorded, key);
        if (replayed) {
          next[a.var] = num(localCtx.recorded![key]);
        } else if (localCtx.rng) {
          const lo = a.min === undefined ? 1 : Math.floor(num(safeEvaluate(a.min, localCtx)));
          const hi = Math.max(
            lo,
            a.max === undefined ? 6 : Math.floor(num(safeEvaluate(a.max, localCtx)))
          );
          const drawn = lo + Math.floor(localCtx.rng() * (hi - lo + 1));
          next[a.var] = drawn;
          localCtx.onRecord?.(key, drawn, 'roll');
        }
        break;
      }
    }
  }
  return next;
}

/** Validate an AST against the allow-list + depth/size caps (import gate). */
export function validateAst(node: LogicNode): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  let count = 0;
  const walk = (n: LogicNode, depth: number) => {
    if (++count > MAX_NODES) {
      errors.push(`AST too large (> ${MAX_NODES} nodes)`);
      return;
    }
    if (depth > MAX_DEPTH) {
      errors.push(`AST too deep (> ${MAX_DEPTH})`);
      return;
    }
    if (n === null || typeof n !== 'object') return;
    if (Array.isArray(n)) {
      n.forEach((c) => walk(c, depth + 1));
      return;
    }
    // function-dispatch node: validate the name against the allow-list, then
    // recurse into args (same caps). Unknown / non-string names fail the gate.
    if (Object.prototype.hasOwnProperty.call(n, 'fn')) {
      const rec = n as Record<string, Json>;
      const name = rec.fn;
      if (typeof name !== 'string' || !ALLOWED_FNS.has(name)) {
        errors.push(`function not allowed: ${typeof name === 'string' ? name : '<non-string>'}`);
      }
      const fnArgs = rec.args;
      (Array.isArray(fnArgs) ? fnArgs : fnArgs === undefined ? [] : [fnArgs]).forEach((c) =>
        walk(c, depth + 1)
      );
      return;
    }
    if (!isOpNode(n)) {
      errors.push('node must be a single-key operation');
      return;
    }
    const op = Object.keys(n)[0];
    if (!ALLOWED_OPS.has(op)) errors.push(`operator not allowed: ${op}`);
    const arg = (n as Record<string, Json>)[op];
    (Array.isArray(arg) ? arg : [arg]).forEach((c) => walk(c, depth + 1));
  };
  walk(node, 0);
  return { ok: errors.length === 0, errors };
}
