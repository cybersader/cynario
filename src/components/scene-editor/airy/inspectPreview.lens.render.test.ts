/**
 * R4 Lens render tests — the state-aware preview + "why you see this" trace,
 * opt-in behind `settings.lensPreview` (default OFF). Pins the invariants that
 * matter: flag OFF = the preview is byte-identical (no strip, no why); flag ON
 * = the edit-time state strip renders, and the hybrid rung-0 sentence (status
 * word + plain remediation) surfaces WITHOUT the raw mono trace, which stays
 * one click away at rung 1 (the R4 hybrid — dd-2026-07-03).
 */
import { describe, it, expect, afterEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import { get } from 'svelte/store';
import { currentScenario } from '@/stores/scenarioStore';
import { settings } from '@/stores/settingsStore';
import { revealStateRequest, openComputedRequest } from '@/stores/lensNavStore';
import type { Scenario, ScenarioNode, ScenarioEdge } from '@/types/scenario';
import InspectPreview from './InspectPreview.svelte';

function node(id: string, over: Partial<ScenarioNode['data']> = {}): ScenarioNode {
  return { id, type: 'node', position: { x: 0, y: 0 }, data: { title: id, content: '', ...over } };
}

/** score=7 (<10) → dangerHigh false → the "Act now" choice is hidden. */
function dangerScenario(): Scenario {
  const n1 = node('n1', { outputs: [{ id: 'c1', type: 'button', label: 'Act now' }] });
  const e1: ScenarioEdge = {
    id: 'e1',
    source: 'n1',
    sourceHandle: 'c1',
    target: 'n2',
    data: { logic: { visibility: { condition: { var: 'dangerHigh' }, gate: 'show' } } },
  };
  return {
    id: 'scn',
    version: '2',
    meta: { title: 'Test', created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z' },
    nodes: [n1, node('n2')],
    edges: [e1],
    variables: [
      { id: 'score', label: 'Score', type: 'number', initial: 7 },
      { id: 'passed', label: 'Passed', type: 'boolean', initial: true },
    ],
    computed: [
      {
        id: 'dangerHigh',
        label: 'Danger high',
        type: 'boolean',
        expr: { and: [{ '>': [{ var: 'score' }, 10] }, { var: 'passed' }] },
      },
    ],
  };
}

/** N choices, all hidden by the same false boolean — for the why-list density guard. */
function manyHiddenScenario(n: number): Scenario {
  const outputs = Array.from({ length: n }, (_, i) => ({
    id: `c${i}`,
    type: 'button' as const,
    label: `Choice ${i}`,
  }));
  const n1 = node('n1', { outputs });
  const edges: ScenarioEdge[] = outputs.map((o, i) => ({
    id: `e${i}`,
    source: 'n1',
    sourceHandle: o.id,
    target: 'n2',
    data: { logic: { visibility: { condition: { var: 'flag' }, gate: 'show' } } },
  }));
  return {
    id: 'scn-many',
    version: '2',
    meta: { title: 'Many', created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z' },
    nodes: [n1, node('n2')],
    edges,
    variables: [{ id: 'flag', label: 'Flag', type: 'boolean', initial: false }],
  };
}

/** N declared variables — for the "At start" strip's 6-cell cap + overflow. */
function manyStateScenario(n: number): Scenario {
  const n1 = node('n1');
  return {
    id: 'scn-state',
    version: '2',
    meta: { title: 'ManyState', created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z' },
    nodes: [n1],
    edges: [],
    variables: Array.from({ length: n }, (_, i) => ({
      id: `v${i}`,
      label: `Var ${i}`,
      type: 'number' as const,
      initial: i,
    })),
  };
}

type Mounted = { target: HTMLElement; cleanup: () => void };
let mounted: Mounted | null = null;

function mountPreview(mode: 'decision' | 'video' = 'decision'): Mounted {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const n1 = get(currentScenario)!.nodes[0];
  const comp = mount(InspectPreview as never, { target, props: { node: n1, mode } });
  mounted = {
    target,
    cleanup: () => {
      unmount(comp);
      target.remove();
    },
  };
  flushSync();
  return mounted;
}

afterEach(() => {
  mounted?.cleanup();
  mounted = null;
  currentScenario.set(null);
  settings.update((s) => ({ ...s, lensPreview: false }));
});

describe('R4 Lens — flag OFF (default)', () => {
  it('allocates independent work and preview tracks so lens content cannot resize Preview', () => {
    currentScenario.set(dangerScenario());
    const { target } = mountPreview();
    const shell = target.querySelector<HTMLElement>('[data-inspect-preview-shell]')!;
    const work = shell.querySelector<HTMLElement>('[data-region="work"]')!;
    const preview = shell.querySelector<HTMLElement>('[data-region="preview"]')!;
    expect(work.classList.contains('overflow-hidden')).toBe(true);
    expect(work.classList.contains('flex-1')).toBe(true);
    expect(preview.classList.contains('lg:h-[40%]')).toBe(true);
    expect(preview.classList.contains('lg:flex-none')).toBe(true);
  });

  it('allocates a larger stable Preview track for spatial authoring modes', () => {
    currentScenario.set(dangerScenario());
    const { target } = mountPreview('video');
    const preview = target.querySelector<HTMLElement>('[data-region="preview"]')!;
    expect(preview.classList.contains('lg:h-[65%]')).toBe(true);
    expect(preview.classList.contains('lg:h-[40%]')).toBe(false);
  });

  it('renders no state strip and no why-trace', () => {
    settings.update((s) => ({ ...s, lensPreview: false }));
    currentScenario.set(dangerScenario());
    const { target } = mountPreview();
    expect(target.textContent).not.toContain('At start');
    expect(target.textContent).not.toContain('Why you see this');
  });
});

describe('R4 Lens — flag ON', () => {
  it('surfaces the edit-time state strip with initial values', () => {
    settings.update((s) => ({ ...s, lensPreview: true }));
    currentScenario.set(dangerScenario());
    const { target } = mountPreview();
    const text = target.textContent ?? '';
    expect(text).toContain('At start');
    // variable + computed initials, resolved at start
    expect(text).toContain('Score');
    expect(text).toContain('7');
    expect(text).toContain('Danger high');
  });

  it('rung 0: shows the status word + plain remediation, not the raw mono trace', () => {
    settings.update((s) => ({ ...s, lensPreview: true }));
    currentScenario.set(dangerScenario());
    const { target } = mountPreview();
    const text = target.textContent ?? '';
    expect(text).toContain('Why you see this');
    expect(text).toContain('Hidden');
    expect(text).toContain('Act now');
    expect(text).toContain('Set score above 10 to reveal it.');
    // the raw computed-AND trace is rung 1 — not visible at rest
    expect(text).not.toContain('dangerHigh = score > 10 AND passed → false → hidden');
  });

  it('rung 1: clicking the why-row expands the mono trace (one-hop computed AND)', () => {
    settings.update((s) => ({ ...s, lensPreview: true }));
    currentScenario.set(dangerScenario());
    const { target } = mountPreview();
    const row = target.querySelector(
      'button[aria-expanded]:not([data-preview-view-trigger])'
    ) as HTMLButtonElement;
    expect(row).toBeTruthy();
    expect(row.getAttribute('aria-expanded')).toBe('false');
    row.click();
    flushSync();
    expect(row.getAttribute('aria-expanded')).toBe('true');
    const text = target.textContent ?? '';
    expect(text).toContain('dangerHigh = score > 10 AND passed → false → hidden');
  });

  it('rung 1: the deciding (falsy) operand carries text-failure; a passing one does not', () => {
    settings.update((s) => ({ ...s, lensPreview: true }));
    currentScenario.set(dangerScenario());
    const { target } = mountPreview();
    const row = target.querySelector(
      'button[aria-expanded]:not([data-preview-view-trigger])'
    ) as HTMLButtonElement;
    row.click();
    flushSync();
    const failing = Array.from(target.querySelectorAll('.text-failure')).find(
      (el) => el.textContent === 'false'
    );
    expect(failing).toBeTruthy();
    const passing = Array.from(target.querySelectorAll('.text-fg-muted')).find(
      (el) => el.textContent === 'true'
    );
    expect(passing).toBeTruthy();
    expect(passing?.className).not.toContain('text-failure');
  });

  it('reactively drops the strip/why when the flag is turned back off', () => {
    settings.update((s) => ({ ...s, lensPreview: true }));
    currentScenario.set(dangerScenario());
    const { target } = mountPreview();
    expect(target.textContent).toContain('At start');
    settings.update((s) => ({ ...s, lensPreview: false }));
    flushSync();
    expect(target.textContent).not.toContain('At start');
    expect(target.textContent).not.toContain('Why you see this');
  });
});

describe('R4 Lens — condition result presentation', () => {
  it('pairs a false result label with failure tokens and keeps remediation visible at rest', () => {
    settings.update((s) => ({ ...s, lensPreview: true }));
    currentScenario.set(dangerScenario());
    const { target } = mountPreview();
    const pill = target.querySelector('[data-lens-result="c1"]')!;
    expect(pill.textContent).toBe('false');
    expect(pill.classList.contains('text-failure')).toBe(true);
    expect(pill.classList.contains('bg-failure/10')).toBe(true);
    expect(target.textContent).toContain('Set score above 10 to reveal it.');
  });

  it('includes passing conditions with a true label and success tokens', () => {
    const scenario = dangerScenario();
    scenario.variables![0].initial = 12;
    settings.update((s) => ({ ...s, lensPreview: true }));
    currentScenario.set(scenario);
    const { target } = mountPreview();
    const pill = target.querySelector('[data-lens-result="c1"]')!;
    expect(pill.textContent).toBe('true');
    expect(pill.classList.contains('text-success')).toBe(true);
    expect(pill.classList.contains('bg-success/10')).toBe(true);
    expect(target.textContent).toContain('Shown');
    expect(target.textContent).not.toContain('to reveal it');
    (pill.closest('button') as HTMLButtonElement).click();
    flushSync();
    expect(target.querySelector('[data-lens-read="score"]')?.textContent?.trim()).toBe(
      'score = 12'
    );
  });

  it('shows a false condition as Disabled rather than Hidden for a disable gate', () => {
    const scenario = dangerScenario();
    scenario.edges[0].data!.logic!.visibility!.gate = 'disable';
    settings.update((s) => ({ ...s, lensPreview: true }));
    currentScenario.set(scenario);
    const { target } = mountPreview();
    const pill = target.querySelector('[data-lens-result="c1"]')!;
    expect(pill.textContent).toBe('false');
    expect(pill.classList.contains('text-failure')).toBe(true);
    expect(pill.closest('button')?.textContent).toContain('Disabled');
    expect(pill.closest('button')?.textContent).toContain('Set score above 10 to enable it.');
  });

  it('renders the computed operand result and the values each operand read on disclosure', () => {
    settings.update((s) => ({ ...s, lensPreview: true }));
    currentScenario.set(dangerScenario());
    const { target } = mountPreview();
    (
      target.querySelector(
        'button[aria-expanded]:not([data-preview-view-trigger])'
      ) as HTMLButtonElement
    ).click();
    flushSync();
    expect(target.querySelector('[data-lens-read="score"]')?.textContent?.trim()).toBe('score = 7');
    expect(target.querySelector('[data-lens-read="passed"]')?.textContent?.trim()).toBe(
      'passed = true'
    );
    expect(target.textContent).toContain('score > 10');
    expect(target.textContent).toContain('Set score above 10 to reveal it.');
  });

  it('labels passing and failing branch guards with their truth and routing outcome', () => {
    const scenario = dangerScenario();
    scenario.edges = [
      { id: 'pass', source: 'n1', target: 'n2', data: { logic: { guard: { var: 'passed' } } } },
      {
        id: 'fail',
        source: 'n1',
        target: 'n2',
        data: { logic: { guard: { '>': [{ var: 'score' }, 10] } } },
      },
    ];
    settings.update((s) => ({ ...s, lensPreview: true }));
    currentScenario.set(scenario);
    const { target } = mountPreview();
    const passing = target.querySelector('[data-lens-result="pass"]')!;
    const failing = target.querySelector('[data-lens-result="fail"]')!;
    expect(passing.textContent).toBe('true');
    expect(passing.classList.contains('text-success')).toBe(true);
    expect(passing.closest('button')?.textContent).toContain('Taken');
    expect(failing.textContent).toBe('false');
    expect(failing.classList.contains('text-failure')).toBe(true);
    expect(failing.closest('button')?.textContent).toContain('Not taken');
    expect(failing.closest('button')?.textContent).toContain(
      'Set score above 10 to take this branch.'
    );
  });

  it('omits ungated outputs rather than inventing a condition result', () => {
    const scenario = dangerScenario();
    scenario.nodes[0].data.outputs!.push({ id: 'plain', type: 'button', label: 'Continue' });
    settings.update((s) => ({ ...s, lensPreview: true }));
    currentScenario.set(scenario);
    const { target } = mountPreview();
    expect(target.querySelectorAll('[data-lens-result]').length).toBe(1);
    expect(target.querySelector('[data-lens-result="plain"]')).toBeNull();
  });
});

describe('R4 Lens — hybrid deep-links (Slice 3)', () => {
  it('rung 0: the remediation sentence stays plain prose, no inline buttons', () => {
    settings.update((s) => ({ ...s, lensPreview: true }));
    currentScenario.set(dangerScenario());
    const { target } = mountPreview();
    const row = target.querySelector(
      'button[aria-expanded]:not([data-preview-view-trigger])'
    ) as HTMLButtonElement;
    // the rung-0 row itself (status word + label + remediation) is ONE plain
    // button (the disclosure toggle) — no nested name-link buttons before expansion.
    expect(row.querySelectorAll('button').length).toBe(0);
    expect(row.textContent).toContain('Set score above 10 to reveal it.');
  });

  it('rung 1: clicking a plain var-name button fires revealStateEntry (id + a bumped nonce)', () => {
    settings.update((s) => ({ ...s, lensPreview: true }));
    currentScenario.set(dangerScenario());
    const { target } = mountPreview();
    const before = get(revealStateRequest)?.nonce ?? -1;
    const row = target.querySelector(
      'button[aria-expanded]:not([data-preview-view-trigger])'
    ) as HTMLButtonElement;
    row.click();
    flushSync();
    const nameBtn = Array.from(target.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'score'
    ) as HTMLButtonElement;
    expect(nameBtn).toBeTruthy();
    expect(nameBtn.title).toContain('Change score in the Explorer');
    nameBtn.click();
    flushSync();
    const after = get(revealStateRequest);
    expect(after?.id).toBe('score');
    expect(after?.nonce).toBeGreaterThan(before);
  });

  it('rung 1: a second click on the same var-name re-fires (nonce still bumps)', () => {
    settings.update((s) => ({ ...s, lensPreview: true }));
    currentScenario.set(dangerScenario());
    const { target } = mountPreview();
    const row = target.querySelector(
      'button[aria-expanded]:not([data-preview-view-trigger])'
    ) as HTMLButtonElement;
    row.click();
    flushSync();
    const nameBtn = Array.from(target.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'score'
    ) as HTMLButtonElement;
    nameBtn.click();
    flushSync();
    const first = get(revealStateRequest)!.nonce;
    nameBtn.click();
    flushSync();
    const second = get(revealStateRequest)!.nonce;
    expect(second).toBeGreaterThan(first);
  });

  it('the "At start" strip renders a ∑ computed cell as a button wired to openComputedDefinition', () => {
    settings.update((s) => ({ ...s, lensPreview: true }));
    currentScenario.set(dangerScenario());
    const { target } = mountPreview();
    const before = get(openComputedRequest)?.nonce ?? -1;
    const sumBtn = Array.from(target.querySelectorAll('button')).find((b) =>
      b.title?.includes("Edit Danger high's definition")
    ) as HTMLButtonElement;
    expect(sumBtn).toBeTruthy();
    expect(sumBtn.textContent).toContain('Danger high');
    sumBtn.click();
    flushSync();
    const after = get(openComputedRequest);
    expect(after?.id).toBe('dangerHigh');
    expect(after?.nonce).toBeGreaterThan(before);
  });

  it('a plain (non-computed) strip cell stays inert (no button)', () => {
    settings.update((s) => ({ ...s, lensPreview: true }));
    currentScenario.set(dangerScenario());
    const { target } = mountPreview();
    const scoreBtn = Array.from(target.querySelectorAll('button')).find(
      (b) => b.textContent?.includes('Score') && b.textContent?.includes('7')
    );
    expect(scoreBtn).toBeUndefined();
    expect(target.textContent).toContain('Score');
  });
});

describe('R4 Lens — "At start" provenance (owner: "where do those come from?")', () => {
  /** The strip container — an aria-labelled group whose visible label is "At start". */
  function strip(target: HTMLElement): HTMLElement {
    const el = Array.from(target.querySelectorAll('[role="group"]')).find((d) =>
      d.textContent?.startsWith('At start')
    );
    expect(el).toBeTruthy();
    return el as HTMLElement;
  }

  it("the strip names its source on hover: the Scenario's own variables + ∑ computed, not mid-play", () => {
    settings.update((s) => ({ ...s, lensPreview: true }));
    currentScenario.set(dangerScenario());
    const { target } = mountPreview();
    const title = strip(target).getAttribute('title') ?? '';
    expect(title).toContain("This Scenario's own variables at their initial values");
    expect(title).toContain('∑ computed value');
    expect(title).toContain('not just this Scene');
    expect(title).toContain("can't account for mid-play state");
  });

  it('the strip carries a SHORT accessible name that leads with the visible label', () => {
    settings.update((s) => ({ ...s, lensPreview: true }));
    currentScenario.set(dangerScenario());
    const { target } = mountPreview();
    const el = strip(target);
    const name = el.getAttribute('aria-label') ?? '';
    expect(name).toMatch(/^At start: /);
    // A screen reader announces the NAME on entering the group, so the whole
    // teaching sentence must not live here — it stays in the hover title.
    expect(name.length).toBeLessThan(80);
    expect((el.getAttribute('title') ?? '').length).toBeGreaterThan(name.length);
    // ∑ is aria-hidden everywhere it is visible; it must not sneak into the name.
    expect(name).not.toContain('∑');
  });

  it('a plain variable cell explains on hover that it is a Scenario variable initial', () => {
    settings.update((s) => ({ ...s, lensPreview: true }));
    currentScenario.set(dangerScenario());
    const { target } = mountPreview();
    const cell = Array.from(strip(target).querySelectorAll('span[title]')).find((s) =>
      s.textContent?.includes('Score')
    );
    expect(cell).toBeTruthy();
    expect(cell?.getAttribute('title')).toBe(
      'Score: a Scenario variable at its initial value. Change it in the Explorer.'
    );
  });

  it('a ∑ computed cell keeps its edit verb AND gains the resolved-at-start provenance', () => {
    settings.update((s) => ({ ...s, lensPreview: true }));
    currentScenario.set(dangerScenario());
    const { target } = mountPreview();
    const sumBtn = Array.from(target.querySelectorAll('button')).find((b) =>
      b.title?.includes("Edit Danger high's definition")
    ) as HTMLButtonElement;
    expect(sumBtn).toBeTruthy();
    expect(sumBtn.title).toBe(
      "Edit Danger high's definition: a ∑ computed value, resolved from the variables at start."
    );
  });

  it('the "+N" overflow chip says what it reveals on hover', () => {
    settings.update((s) => ({ ...s, lensPreview: true }));
    currentScenario.set(manyStateScenario(9));
    const { target } = mountPreview();
    const chip = Array.from(target.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '+3'
    ) as HTMLButtonElement;
    expect(chip.title).toBe('3 more values at start: show every variable and ∑ computed value');
  });

  it('the overflow popover repeats the per-cell provenance', () => {
    settings.update((s) => ({ ...s, lensPreview: true }));
    currentScenario.set(manyStateScenario(9));
    const { target } = mountPreview();
    const chip = Array.from(target.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '+3'
    ) as HTMLButtonElement;
    chip.click();
    flushSync();
    const row = Array.from(document.body.querySelectorAll('div[title]')).find((d) =>
      d.textContent?.includes('Var 8')
    );
    expect(row?.getAttribute('title')).toBe(
      'Var 8: a Scenario variable at its initial value. Change it in the Explorer.'
    );
  });

  it('the provenance is honest: cells are the scenario initials, not per-Scene or mid-play', () => {
    settings.update((s) => ({ ...s, lensPreview: true }));
    const scn = dangerScenario();
    currentScenario.set(scn);
    const { target } = mountPreview();
    const text = (strip(target).textContent ?? '').replace(/\s+/g, ' ').trim();
    // every declared variable then every computed value, in DECLARATION order,
    // each at its scenario initial — nothing Scene-scoped, nothing mid-play
    expect(text).toMatch(/^At start\s*Score\s*7\s*Passed\s*true\s*∑\s*Danger high\s*false$/);
    expect(scn.variables?.map((v) => v.id)).toEqual(['score', 'passed']);
  });
});

describe('R4 Lens — density guards', () => {
  it('why-list: caps at 3 rows + a quiet "N more results…" reveal', () => {
    settings.update((s) => ({ ...s, lensPreview: true }));
    currentScenario.set(manyHiddenScenario(5));
    const { target } = mountPreview();
    expect(
      target.querySelectorAll('button[aria-expanded]:not([data-preview-view-trigger])').length
    ).toBe(3);
    expect(target.textContent).toContain('2 more results…');
    const more = Array.from(target.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('more results')
    ) as HTMLButtonElement;
    expect(more).toBeTruthy();
    more.click();
    flushSync();
    expect(
      target.querySelectorAll('button[aria-expanded]:not([data-preview-view-trigger])').length
    ).toBe(5);
    expect(target.textContent).not.toContain('more results');
  });

  it('why-list: 3 or fewer verdicts render with no "more" control', () => {
    settings.update((s) => ({ ...s, lensPreview: true }));
    currentScenario.set(manyHiddenScenario(3));
    const { target } = mountPreview();
    expect(
      target.querySelectorAll('button[aria-expanded]:not([data-preview-view-trigger])').length
    ).toBe(3);
    expect(target.textContent).not.toContain('more results');
  });

  it('state strip: caps at 6 cells + a "+N" chip that opens the full list', () => {
    settings.update((s) => ({ ...s, lensPreview: true }));
    currentScenario.set(manyStateScenario(9));
    const { target } = mountPreview();
    const chip = Array.from(target.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '+3'
    ) as HTMLButtonElement;
    expect(chip).toBeTruthy();
    expect(target.textContent).not.toContain('Var 8');
    expect(document.body.textContent).not.toContain('Var 8');
    chip.click();
    flushSync();
    // the popover is body-portaled (fixed positioning), so its content lives
    // outside `target` — assert against the document, not the mounted node.
    expect(document.body.textContent).toContain('Var 8');
  });
});
