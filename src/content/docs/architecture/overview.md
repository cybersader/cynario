---
title: Architecture
description: 'The technical architecture for Cynario: a static, local-first web app whose Builder and Player surfaces share one Scenario contract and an append-only PlayLog.'
group: Architecture
order: 1
navLabel: Architecture overview
---

Cynario's core is a static Astro application with Svelte islands. Authoring, play, validation,
encryption, persistence, import/export, and evidence generation run in the browser. The **Builder**
and **Player** are product surfaces over the same Scenario contract; they are not Modes. A **Mode** is
selected per Scene and chooses its authoring projection, while a separate render pipeline determines
how that Scene appears during play.

Optional infrastructure can distribute static ciphertext, relay encrypted collaboration, publish
federated catalogs, or add future account-backed services. Those systems surround the local-first
core; ordinary creation and play do not require a central plaintext Scenario service.

## High-level architecture

<figure class="system-constellation" data-diagram="cynario-system-constellation" aria-labelledby="cynario-system-constellation-title" aria-describedby="cynario-system-constellation-summary cynario-system-constellation-caption">
  <header class="system-constellation__header">
    <p class="system-constellation__eyebrow">System constellation</p>
    <h3 id="cynario-system-constellation-title">A static browser core, with infrastructure at the edge</h3>
    <p id="cynario-system-constellation-summary">Builder and Player share the Scenario source. Each Scene selects a Mode, the Player renders through a registered pipeline, and the append-only PlayLog is the source of truth for runtime state. Local persistence and portable files keep the core independent of optional network services.</p>
  </header>
  <div class="system-constellation__field">
    <section class="system-constellation__core" aria-labelledby="cynario-static-core-title">
      <div class="system-constellation__core-heading">
        <span class="system-constellation__core-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="14" rx="2"></rect><path d="M8 21h8M12 18v3"></path></svg>
        </span>
        <div>
          <p class="system-constellation__kicker">Client-side / static</p>
          <h4 id="cynario-static-core-title">Cynario browser core</h4>
        </div>
      </div>
      <div class="system-constellation__surfaces" aria-label="Product surfaces">
        <article class="system-constellation__card system-constellation__card--builder">
          <span class="system-constellation__card-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"></rect><rect x="14" y="3" width="7" height="7" rx="1.5"></rect><rect x="8.5" y="14" width="7" height="7" rx="1.5"></rect><path d="M6.5 10v2h5.5v2M17.5 10v2H12"></path></svg>
          </span>
          <div>
            <p class="system-constellation__label">Surface</p>
            <h5>Builder</h5>
            <p>Graph canvas and Scene editor author one shared source.</p>
          </div>
        </article>
        <article class="system-constellation__card system-constellation__card--player">
          <span class="system-constellation__card-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"></circle><path d="m10 8 6 4-6 4z"></path></svg>
          </span>
          <div>
            <p class="system-constellation__label">Surface</p>
            <h5>Player</h5>
            <p>Registered render pipelines present and advance the run.</p>
          </div>
        </article>
      </div>
      <div class="system-constellation__contract">
        <span class="system-constellation__contract-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><path d="M14 2v6h6M8 13h8M8 17h6"></path></svg>
        </span>
        <div>
          <p class="system-constellation__label">Shared contract</p>
          <h5>Scenario source</h5>
          <p>Scenes, Paths, variables, logic, settings, content-addressed asset references</p>
        </div>
        <div class="system-constellation__scene-rule">
          <span>Per Scene</span>
          <strong>Mode → authoring projection</strong>
          <strong>Pipeline → runtime rendering</strong>
        </div>
      </div>
      <div class="system-constellation__truth">
        <span class="system-constellation__truth-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"></path><path d="M3 3v5h5M12 7v5l3 2"></path></svg>
        </span>
        <div>
          <p class="system-constellation__label">Runtime truth</p>
          <h5>Append-only PlayLog</h5>
          <p>Player state is reconstructed by replay; record-once values are captured, not recomputed.</p>
        </div>
      </div>
      <section class="system-constellation__storage" aria-labelledby="cynario-storage-title">
        <div class="system-constellation__storage-heading">
          <span aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5" rx="8" ry="3"></ellipse><path d="M4 5v6c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 11v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"></path></svg>
          </span>
          <div>
            <p class="system-constellation__label">Local persistence</p>
            <h5 id="cynario-storage-title">Right-sized by data and durability</h5>
          </div>
        </div>
        <ul>
          <li><strong>localStorage</strong><span>Scenarios, settings, small records</span></li>
          <li><strong>IndexedDB</strong><span>Metadata, Blob fallback, wrapped capability</span></li>
          <li><strong>OPFS</strong><span>Large content-addressed media bytes</span></li>
          <li><strong>Files</strong><span>.cynario packages, context packs, results</span></li>
        </ul>
      </section>
    </section>
    <aside class="system-constellation__edge" aria-labelledby="cynario-optional-edge-title">
      <div class="system-constellation__edge-heading">
        <span aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"></circle><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18"></path></svg>
        </span>
        <div>
          <p class="system-constellation__kicker">Optional infrastructure</p>
          <h4 id="cynario-optional-edge-title">Add only the network capability you need</h4>
        </div>
      </div>
      <ul>
        <li><span aria-hidden="true">◇</span><strong>Static distribution</strong><small>Hosting and federated catalogs</small></li>
        <li><span aria-hidden="true">↔</span><strong>Encrypted collaboration</strong><small>Signaling, TURN, or relay</small></li>
        <li><span aria-hidden="true">⌾</span><strong>Protected sources</strong><small>Static ciphertext and media</small></li>
        <li><span aria-hidden="true">◎</span><strong>Future LMS services</strong><small>Identity, assignments, reporting</small></li>
      </ul>
      <p class="system-constellation__boundary"><strong>Trust boundary:</strong> edge systems may see request and connection metadata, but the static core remains usable without accounts or a backend.</p>
    </aside>
  </div>
  <figcaption id="cynario-system-constellation-caption"><strong>Read from the center out:</strong> two surfaces share one Scenario source; each Scene carries its own Mode, the Player uses a separate render pipeline, the PlayLog reconstructs runtime state, and optional services stay outside the static core.</figcaption>
</figure>

## Tech stack

| Layer             | Technology                                                                  | Purpose                                                      |
| ----------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------ |
| **Framework**     | Astro                                                                       | Static deployment and routed shells                          |
| **UI**            | Svelte 5                                                                    | Single interactive UI framework                              |
| **Graph UI**      | Svelte Flow + Narrative Map                                                 | Visual authoring and routed graph layout                     |
| **Language**      | TypeScript                                                                  | Shared schema and runtime types                              |
| **Styling**       | Tailwind CSS                                                                | App-owned tokens and components                              |
| **Markup**        | Markdoc by default, with Legacy and remark available through Settings → Lab | Constrained source, sanitized at the render sink             |
| **Logic**         | Allow-listed expression/runtime modules                                     | Bounded evaluation without `eval`                            |
| **Collaboration** | Trystero/WebRTC, optional Yjs and encrypted relay                           | Optional live desktop collaboration                          |
| **Cryptography**  | Web Crypto + Ed25519                                                        | Authenticated encryption, derivation, hashes, and signatures |
| **Persistence**   | localStorage + IndexedDB + OPFS + files                                     | Local storage selected by data size and durability need      |
| **Hosting**       | Static hosts or container                                                   | Cloudflare Pages or self-hosted nginx/container              |

## Data flow

The diagrams below are simplified interaction sketches. The runtime does not treat a mutable
"current player state" object as authority: each accepted step appends records to the **PlayLog**, and
replay reconstructs the derived state. Imported or restored data passes the same validation and
sink-level security rules regardless of transport.

### Player surface

```
┌──────────────┐     ┌───────────────┐     ┌─────────────────┐
│  Load JSON   │────▶│ Parse & Store │────▶│  Render Start   │
│  Scenario    │     │  in state     │     │     Node        │
└──────────────┘     └───────────────┘     └────────┬────────┘
                                                    │
                     ┌──────────────────────────────┘
                     ▼
              ┌─────────────┐
              │ User clicks │
              │   choice    │
              └──────┬──────┘
                     │
        ┌────────────▼────────────┐
        │  Append PlayLog step    │
        │  Capture record-once    │
        │  Replay derived state   │
        └────────────┬────────────┘
                     │
            ┌────────▼────────┐
            │  Is ending?     │
            └────────┬────────┘
                     │
         ┌───────────┴───────────┐
         ▼                       ▼
   ┌───────────┐          ┌───────────┐
   │  Render   │          │  Show     │
   │ next node │          │  ending   │
   └───────────┘          └───────────┘
```

### Builder surface

```
┌─────────────────────────────────────────────────────────────┐
│                       Graph Canvas                           │
│  ┌─────┐    ┌─────┐    ┌─────┐                             │
│  │ A   │───▶│ B   │───▶│ C   │                             │
│  └──┬──┘    └─────┘    └─────┘                             │
│     │                                                       │
│  On node click ─────────────────────────────────────────────┼───┐
└─────────────────────────────────────────────────────────────┘   │
                                                                   │
                                    ┌──────────────────────────────┘
                                    ▼
                           ┌───────────────────┐
                           │   Scene Editor    │
                           │   Sidebar         │
                           │                   │
                           │ - Source content  │
                           │ - Scene Mode      │
                           │ - Logic/effects   │
                           │ - Outputs         │
                           │                   │
                           │ [Save] [Delete]   │
                           └─────────┬─────────┘
                                     │
                                     ▼
                           ┌───────────────────┐
                           │  Scenario Store   │
                           │  (Scenes, Paths)  │
                           └─────────┬─────────┘
                                     │
                   ┌─────────────────┴─────────────────┐
                   ▼                                   ▼
          ┌───────────────┐                   ┌───────────────┐
          │ Re-render     │                   │ Persist by    │
          │ graph         │                   │ storage tier  │
          └───────────────┘                   └───────────────┘
```

## URL structure

```
/                    - Home
/scenarios           - My scenarios
/marketplace         - Browse examples and submit a Scenario for review
/builder             - Builder surface (visual graph editor)
/player              - Player surface (played experience)
```

## Security considerations

- **Untrusted inputs:** Imported, decrypted, fetched, generated, and peer-supplied content all pass
  the same bounded import gate.
- **Rendered markup:** Markup is sanitized at the render sink; logic uses the bounded interpreter
  without `eval`.
- **Local persistence:** Browser storage is not a secure enclave and remains inspectable or clearable
  by the local browser profile and device user.
- **Local-first core:** Builder and Player do not require a central application database. Static
  hosts, catalogs, signaling, relays, and containers remain ordinary network trust surfaces.
- **Encryption:** Authenticated ciphertext protects transport and storage boundaries; decrypted
  Scenario content is still untrusted.

See the full trust model on the [Security & trust](/security) page.

## Performance considerations

- **Large graphs:** Svelte Flow handles many nodes; virtualize where needed.
- **Markup rendering:** Memoize parsed and sanitized content where safe.
- **Media:** Keep large content-addressed bytes in OPFS with IndexedDB fallback rather than inflating
  Scenario JSON.
- **Bundle size:** Keep optional surfaces and pipelines split from the static shell.
- **Offline:** The local core and portable files remain the floor; network features degrade without
  becoming a prerequisite for authoring or play.

## Related

- [Data model](/docs/architecture/data-model): the Scenario JSON schema everything compiles to.
- [The Scene (the Scene source)](/docs/concepts/interactive-page): the author-facing model for what
  a node actually contains.
