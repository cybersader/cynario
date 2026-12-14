<script lang="ts">
  // Airy Scene editor — Mode bar (Slice 2). Sits ABOVE the Scene; governs the
  // whole Scene. Calm plain-text pills (active tinted with the one accent, the
  // rest quiet), registry-driven (room for future library Modes — NOT a dumb
  // dropdown, no Eject, no </> toggle). Modes that no longer FIT the Scene are
  // disabled WITH AN HONEST REASON in a hover tooltip — EXCEPT the persisted
  // (active) Mode, which stays the SELECTED pill even once its Scene stops
  // fitting (`sceneMode` still says so), surfacing the reason as a quiet tooltip.
  // Exactly one pill is always aria-selected — a tablist must never render zero
  // selected tabs. Picking Custom asks an
  // "are you sure?" via the shared confirm store (ConfirmDialog already mounts
  // at the builder root). Style: design-catalog/2-style-calm-airy.html `.modes`.
  // Plan: knowledge-base/01-working/2026-06-26-airy-editor-build-plan.md (Slice 2)
  import type { Scenario, ScenarioNode } from '@/types/scenario';
  import { confirmAction } from '@/stores/confirmStore';
  import { updateNodeData } from '@/stores/scenarioStore';
  import { portal } from '@/lib/ui/popoverPortal';
  import { MODE_REGISTRY, type SceneModeId, type ModeEntry } from './modes';
  import { transitionFor, type ModeTransition } from '../modeTransitions';

  let {
    node,
    scenario,
    mode,
    onModeChange,
  }: {
    /** The Scene being authored — drives each Mode's fit-check + inference. */
    node: ScenarioNode;
    /** The owning scenario — fit needs edges (per-path guards / on-choice). */
    scenario: Scenario;
    /** The active Mode. */
    mode: SceneModeId;
    /** Called with the chosen Mode once it is allowed (and confirmed for Custom). */
    onModeChange: (mode: SceneModeId) => void;
  } = $props();

  // Re-fit every registry Mode against the live Scene (the fit ORACLE), and ask
  // the conversion engine what a switch FROM the active Mode would do. A Mode
  // that doesn't fit as-is may still be reachable via a data-preserving
  // 'convert' (e.g. Video→Decision: regions degrade to buttons, nothing lost);
  // 'blocked' stays disabled. transition is null for the active Mode itself.
  let fits = $derived(
    MODE_REGISTRY.map((m) => ({
      entry: m,
      fit: m.fitCheck(node, scenario),
      transition: m.id === mode ? null : transitionFor(mode, m.id, node, scenario),
    }))
  );

  // Fit-gated reason tooltip — PORTALED to document.body: the host mode row
  // scrolls horizontally (overflow-x-auto computes overflow-y to auto), which
  // would guillotine a tooltip hanging below the row. Fixed under the pill,
  // centered, clamped to the viewport; any outer scroll / resize hides it.
  const TIP_W = 208; // w-52
  let tipFor = $state<SceneModeId | null>(null);
  let tipStyle = $state('');

  function showTip(id: SceneModeId, e: PointerEvent): void {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const half = TIP_W / 2;
    const cx = Math.min(Math.max(r.left + r.width / 2, 8 + half), window.innerWidth - 8 - half);
    tipStyle = `left: ${cx}px; top: ${r.bottom + 9}px;`;
    tipFor = id;
  }

  $effect(() => {
    if (!tipFor) return;
    const hide = () => (tipFor = null);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  });

  async function pick(entry: ModeEntry, transition: ModeTransition | null): Promise<void> {
    if (entry.id === mode || !transition || transition.kind === 'blocked') return;

    // A 'convert' switch: confirm with the engine's honest, plain-language
    // describe(), then apply the conversion patch AND the new Mode in ONE write
    // so the Scene never lands half-converted. Both shipped conversions patch
    // `{}` (a pure mode switch riding existing degradation), but the merge keeps
    // the seam honest for a future non-empty conversion.
    if (transition.kind === 'convert') {
      const confirmed = await confirmAction({
        title: `Switch to ${entry.label}?`,
        diff: transition.diff(node, scenario),
        confirmLabel: `Switch to ${entry.label}`,
        cancelLabel: 'Stay',
      });
      if (!confirmed) return;
      const patch = transition.convert?.(node, scenario) ?? {};
      updateNodeData(node.id, { ...patch, sceneMode: entry.id });
      return;
    }

    // Lossless: a plain mode switch. Custom keeps its existing "are you sure?".
    if (entry.id === 'custom') {
      const confirmed = await confirmAction({
        title: 'Switch this Scene to Custom?',
        message:
          'Custom opens the full Scene source: markup, bindings, and logic, nothing hidden. You can return to a Mode while the Scene still fits its shape.',
        confirmLabel: 'Switch to Custom',
        cancelLabel: 'Stay',
      });
      if (!confirmed) return;
    }
    onModeChange(entry.id);
  }
</script>

<!-- The mode-pill cluster only — the host owns the surrounding row chrome. -->
<!-- The cluster wraps too. The host row wrapping is not enough on its own: an
     `inline-flex` cluster is one unbreakable unit, so below ~850px the pills
     still ran past the edge and `Custom` stayed unreachable (measured).

     Custom used to be set apart by a free-floating `|` before it. That reads
     fine on one line and badly on two: once the row wraps, the divider can land
     at the START of a line, delineating nothing (owner, 2026-08-17). Custom now
     carries a quiet outline of its own, which says "different kind of thing"
     from any position, including alone on a line. -->
<div class="flex flex-wrap items-center gap-1" role="tablist" aria-label="Authoring mode">
  {#each fits as { entry, fit, transition } (entry.id)}
    {@const isActive = entry.id === mode}
    {@const staleActive = isActive && !fit.ok}
    {@const isConvert = transition?.kind === 'convert'}

    {#if fit.ok || isActive || isConvert}
      <!-- Selectable, OR the PERSISTED Mode — the active pill stays selected even
           once its Scene stops fitting (`sceneMode` is still this Mode). Exactly
           one pill is always aria-selected; the no-longer-fits reason rides as a
           quiet tooltip so the tablist never renders zero selected tabs. -->
      <span
        class="inline-flex"
        onpointerenter={(e) => staleActive && showTip(entry.id, e)}
        onpointerleave={() => (tipFor = null)}
      >
        <button
          type="button"
          role="tab"
          aria-selected={isActive}
          aria-describedby={staleActive ? `mode-tip-${entry.id}` : undefined}
          title={fit.ok
            ? entry.doing
            : isConvert
              ? `Convert this Scene to ${entry.label}`
              : undefined}
          class="rounded-full px-3 py-1.5 text-[12.5px] font-semibold transition-colors {isActive
            ? 'bg-accent text-accent-fg shadow-sm'
            : entry.id === 'custom'
              ? 'text-fg-muted ring-1 ring-border hover:bg-surface-2 hover:text-fg'
              : 'text-fg-faint hover:bg-surface-2 hover:text-fg'} {staleActive
            ? 'cursor-help'
            : ''}"
          onclick={() => pick(entry, transition)}
        >
          {entry.label}{#if isConvert}<span class="ml-1 opacity-70" aria-hidden="true">⇄</span>{/if}
        </button>
        {#if staleActive && tipFor === entry.id}
          <span
            id="mode-tip-{entry.id}"
            role="tooltip"
            use:portal
            style={tipStyle}
            class="pointer-events-none fixed z-[100] w-52 -translate-x-1/2 rounded-xl border border-border bg-inset px-3 py-2.5 text-[11.5px] leading-snug text-fg-muted shadow-lg"
          >
            {fit.reason}
          </span>
        {/if}
      </span>
    {:else}
      <!-- Fit-gated: disabled, honest reason on hover (airy card, not a dead grey control). -->
      <span
        class="inline-flex"
        onpointerenter={(e) => showTip(entry.id, e)}
        onpointerleave={() => (tipFor = null)}
      >
        <button
          type="button"
          role="tab"
          aria-selected="false"
          aria-disabled="true"
          disabled
          class="cursor-not-allowed rounded-full px-3 py-1.5 text-[12.5px] font-semibold text-fg-faint/50"
        >
          {entry.label}
        </button>
        {#if tipFor === entry.id}
          <span
            role="tooltip"
            use:portal
            style={tipStyle}
            class="pointer-events-none fixed z-[100] w-52 -translate-x-1/2 rounded-xl border border-border bg-inset px-3 py-2.5 text-[11.5px] leading-snug text-fg-muted shadow-lg"
          >
            {fit.reason}
          </span>
        {/if}
      </span>
    {/if}
  {/each}
</div>
