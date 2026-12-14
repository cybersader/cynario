<script lang="ts">
  import { parseDeck } from '@/lib/slides/parseDeck';
  import SlidesView from './SlidesView.svelte';

  // A deck in the slides-ng / Slides-Extended convention — the same format
  // the real IR tabletop decks use. This is the spike's proof: drop deck
  // markdown in, get a reveal.js presentation rendered in an iframe.
  const DECK = `---
theme: black
transition: slide
---

# Cynario Slides Spike

Rich-media nodes, powered by the slides-ng pipeline

<!-- notes: This deck is rendered from markdown into a self-contained reveal.js doc, inlined into an iframe srcdoc. No server, no CDN. -->

---

## Why this matters

- A node's content can be a **deck**, not just a paragraph
- Bundled reveal.js: works fully offline
- Same format as the IR tabletop slides

--

### Vertical sub-slides work too

Press the **down arrow** to step through a stack.

---

## Video comes for free

reveal.js supports \`<video>\` and HTML animation natively:
so video-in-content is the next step, not a rewrite.

---

## Choices come after the deck

In the player, the node's buttons render once you reach the
last slide. Decision-after-presentation.
`;
  const deck = parseDeck(DECK);
</script>

<div class="mx-auto max-w-4xl p-6">
  <h1 class="mb-2 text-2xl font-bold text-gray-900 dark:text-white">Slides Engine Spike</h1>
  <p class="mb-6 text-gray-600 dark:text-gray-400">
    Deck markdown → bundled reveal.js → <code>iframe srcdoc</code>. Arrow keys / on-screen controls
    navigate. Fully offline, no server, no CDN.
  </p>
  <SlidesView {deck} />
</div>
