<script lang="ts">
  /**
   * ThemeScope — applies a scenario's theme as scoped CSS custom properties.
   *
   * Wraps rendered scenario content (player card, editor preview) and sets the
   * validated token overrides on a single trusted element, so the scenario
   * re-skins its OWN subtree without touching app chrome. The vars are produced
   * by `scenarioThemeStyle` (fail-closed — hostile values are already dropped),
   * and this is trusted app markup, NOT sanitized content, so the inline
   * `style` is legitimate (sanitize.ts still forbids `style` on content).
   *
   * Reactive to the resolved light/dark mode so per-mode palettes track the app
   * theme toggle. An empty theme emits no style (content inherits app tokens).
   */
  import type { Snippet } from 'svelte';
  import { appColorMode } from '@/stores/themeStore';
  import { scenarioThemeStyle, type ScenarioTheme } from '@/lib/theme/scenarioTheme';

  let {
    theme,
    class: klass = '',
    pad = false,
    children,
  }: { theme?: ScenarioTheme; class?: string; pad?: boolean; children: Snippet } = $props();

  // `pad` opts this scope into density-driven padding: the content region uses
  // the theme's `--pad-scenario` (compact/cozy/comfortable), falling back to the
  // prior 1.25rem when a scenario sets no density. The var is declared in the
  // same inline style, so referencing it here on the same element is valid.
  const themeStyle = $derived(scenarioThemeStyle(theme, $appColorMode));
  const style = $derived(
    pad ? `${themeStyle}${themeStyle ? '; ' : ''}padding: var(--pad-scenario, 1.25rem)` : themeStyle
  );
</script>

<div class={`cyn-theme-scope ${klass}`} {style}>
  {@render children()}
</div>
