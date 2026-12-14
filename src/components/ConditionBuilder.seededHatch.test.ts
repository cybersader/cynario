/**
 * The seeded entry point must not hand back the raw hatch on the first click.
 *
 * Owner report 2026-08-16: clicking `+ condition` made an unexplained
 * "Edit as JSON" appear next to a friendly control. The fix withheld the hatch
 * "until the condition actually has a clause", on the reasoning that an empty
 * condition has no AST worth hand-editing.
 *
 * A later owner-approved pass then made `+ Condition` SEED its first clause, so
 * one click adds one condition. The two changes cancel: the seeded clause makes
 * `hasCondition` true immediately, so the hatch is back on exactly the click the
 * owner complained about.
 *
 * The existing tests missed it because they test the two halves separately —
 * empty builder shows no hatch, seeded builder gains a clause — and never the
 * combined seeded entry point. Found by an audit agent, 2026-08-18.
 */
import { describe, it, expect, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import ConditionBuilder from './ConditionBuilder.svelte';
import type { ScenarioVariable } from '@/types/scenario';

const VARIABLES: ScenarioVariable[] = [{ id: 'score', label: 'Score', type: 'number', initial: 0 }];

function mountBuilder(props: Record<string, unknown>) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const c = mount(ConditionBuilder as never, {
    target,
    props: { variables: VARIABLES, onchange: () => {}, ...props },
  });
  flushSync();
  return {
    target,
    destroy: () => {
      unmount(c);
      target.remove();
    },
  };
}

const rawHatch = (t: HTMLElement) =>
  [...t.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Edit as JSON') ?? null;

const clauseCount = (t: HTMLElement) => t.querySelectorAll('[data-clause]').length;

describe('the seeded entry point', () => {
  it('seeds a clause without revealing the raw hatch', () => {
    const onchange = vi.fn();
    const { target, destroy } = mountBuilder({ value: undefined, seedWhenEmpty: true, onchange });

    // The seeding half still works: one click gave one real condition.
    expect(onchange).toHaveBeenCalled();
    // ...and the hatch the owner objected to is not sitting next to it.
    expect(rawHatch(target)).toBeNull();
    destroy();
  });

  it('offers the hatch once the author has actually shaped the condition', () => {
    // A condition that arrived with real content — not one seeded for you — has
    // an AST worth hand-editing, which is what the hatch is for.
    const { target, destroy } = mountBuilder({
      value: { '>': [{ var: 'score' }, 10] },
      seedWhenEmpty: true,
    });
    expect(rawHatch(target)).not.toBeNull();
    destroy();
  });

  it('still shows nothing to edit for a genuinely empty builder', () => {
    const { target, destroy } = mountBuilder({ value: undefined, seedWhenEmpty: false });
    expect(rawHatch(target)).toBeNull();
    expect(clauseCount(target)).toBe(0);
    destroy();
  });
});
