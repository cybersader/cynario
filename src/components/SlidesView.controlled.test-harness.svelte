<script lang="ts">
  import { untrack } from 'svelte';
  import type { Deck } from '@/lib/slides/parseDeck';
  import type { SlidesPosition } from '@/lib/slides/presenterAdapter';
  import SlidesView from './SlidesView.svelte';

  interface Settlement {
    position: SlidesPosition;
    generation: number;
  }

  interface Props {
    deck: Deck;
    position: unknown;
    generation: unknown;
    interactionLocked?: boolean;
    runtimeViewport?: boolean;
    onSettled?: (settlement: Settlement) => void;
  }

  let {
    deck: initialDeck,
    position: initialPosition,
    generation: initialGeneration,
    interactionLocked = false,
    runtimeViewport = false,
    onSettled,
  }: Props = $props();

  let deck = $state(untrack(() => initialDeck));
  let position = $state(untrack(() => initialPosition));
  let generation = $state(untrack(() => initialGeneration));

  export function request(next: { deck?: Deck; position: unknown; generation: unknown }): void {
    if (next.deck !== undefined) deck = next.deck;
    position = next.position;
    generation = next.generation;
  }
</script>

<SlidesView
  {deck}
  requestedPosition={position as SlidesPosition}
  renderGeneration={generation as number}
  {interactionLocked}
  {runtimeViewport}
  {onSettled}
/>
