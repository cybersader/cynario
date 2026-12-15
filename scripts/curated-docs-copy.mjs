// Exact editorial changes to public projections of these notes. Source notes
// stay intact. Unlisted or newly introduced punctuation is not normalized;
// the published-output check still inspects everything that gets rendered.
const publicEdits = {
  'decisions/fundamental-vocabulary.md': [
    ['layered on top — never hard-coded into', 'layered on top, never hard-coded into'],
    ["fundamental layer — they're domain framing.", "fundamental layer. They're domain framing."],
    ['W3C SCXML one — `onentry` / `onexit` — which', 'W3C SCXML one (`onentry` / `onexit`), which'],
    ['**fundamental and reusable** — the same engine', '**fundamental and reusable**: the same engine'],
    ['loops making tree-words wrong — see', 'loops making tree-words wrong; see'],
  ],
  'learnings/templating-and-logic-landscape.md': [
    [
      "Cross-domain survey — general templating, no-code/form logic, safe expression engines, visual block logic — and the decisions it settles for Cynario's logic + content-templating.",
      "A cross-domain survey of general templating, no-code/form logic, safe expression engines, and visual block logic, plus the decisions it settles for Cynario's logic and content templating.",
    ],
    ['text-based gaming — look at', 'text-based gaming; look at'],
    ['`{{ token | filter: arg }}` — pipe filters are', '`{{ token | filter: arg }}`: pipe filters are'],
    ['**curated namespace ("Drops")** — exposed scenario', '**curated namespace ("Drops")** containing exposed scenario'],
    ['**interpret it** — no `eval`/`new Function`.', '**interpret it** without `eval` or `new Function`.'],
    ["engine — own the subset.", 'engine. Own the subset.'],
    ["reason string — _Cynario's\n  differentiator_,", "reason string, _Cynario's\n  differentiator_,"],
    ['~2–5 KB', 'about 2 to 5 KB'],
    ['| —                                                |', '| N/A                                              |'],
    ["**build it to CEL's bar** —", "**build it to CEL's bar**:"],
    ["**Imitate `react-querybuilder`'s tree shape in Svelte\n— don't adopt it**", "**Imitate `react-querybuilder`'s tree shape in Svelte instead of adopting it**"],
  ],
  'learnings/variables-in-a-graph.md': [
    [
      "Cynario's variable model is the well-known imperative one — a single global mutable state store, set to an initial default once, then mutated as execution flows through the (possibly cyclic) graph.",
      "Cynario's variable model is imperative. It uses a single global mutable state store, set to an initial default once, then mutated as execution flows through the (possibly cyclic) graph.",
    ],
  ],
};

export function editCuratedCopy(target, text) {
  for (const [before, after] of publicEdits[target] ?? []) {
    text = text.replace(before, after);
  }
  return text;
}
