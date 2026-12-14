# The Engine Model

What Cynario actually is, conceptually: a **declarative branching-scenario
engine**. This page is the taxonomy — what is _always true_ (invariants),
what is _sometimes true_ (optional features), and where the system is
_designed to grow_ (extension axes). New ideas should be tested against this
page: if an idea breaks an invariant, it's a different product; if it fits an
extension axis, it's roadmap.

## The Three Parts

```
┌────────────┐     edits      ┌──────────────┐    interprets   ┌────────────┐
│  Builder    │ ─────────────▶ │  Scenario     │ ◀────────────── │  Player     │
│  (editor)   │                │  (JSON data)  │                 │  (runtime)  │
└────────────┘                └──────────────┘                 └────────────┘
```

- **Scenario** — a serializable JSON document. The single source of truth.
- **Builder** — an editor _of that document_ (the graph canvas is just a view).
- **Player** — an interpreter _of that document_ (a runtime that walks the graph).

Anything either app does must round-trip through the document. There is no
hidden state on either side.

## Invariants (always true)

1. **A scenario is a directed graph** of nodes and edges in one JSON document.
2. **Exactly one entry point**, defined by data (`startNodeId`), not by node type.
3. **Nodes carry content + outputs.** An output is a player-facing affordance
   (button today; area/inline/custom by design).
4. **Edges bind an output to a target node** (`sourceHandle` → output id).
   Outputs are _what the player sees_; edges are _where they go_.
5. **Behavior derives from structure, not type.** Terminal = no outputs and
   no outgoing edges. Decision = multiple outputs. Passthrough = one.
   (ADR-009; implemented in Phases 1–3, 2026-06-12.)
6. **The document is fully serializable and self-contained** — exportable,
   importable, diffable. (Rich media evolves this to "document + manifest
   of content-addressed assets," not to opaque blobs.)
7. **Client-side only.** No server ever interprets a scenario.
8. **Sharing is zero-knowledge.** AES-256-GCM, key in the URL fragment;
   transports (P2P, links) carry ciphertext only.

## Conditionals (sometimes true)

- A node _may_ have **outcome data** (success/failure/neutral, score) — any
  node, not just terminals.
- A node _may_ override its **visual preset** (cosmetic only).
- A scenario _may_ have settings (progress display, replay, terminology mode).
- Content _may_ be markdown (today) or MDX/HTML (`contentType`, reserved).
- Legacy node types (`start`/`decision`/`outcome`/`info`) _may_ appear in old
  documents — rendered via the same structure inference, never required.

## Extension Axes (designed to grow)

| Axis                 | Today                           | Designed headroom                                                                       |
| -------------------- | ------------------------------- | --------------------------------------------------------------------------------------- |
| **Content richness** | Markdown                        | MDX, HTML, slides-style sequences, video (`contentType`)                                |
| **Interactivity**    | Button outputs                  | `area` (image/video hotspots), `inline` links, custom handlers (`Output.type`)          |
| **State**            | Stateless walk                  | Variables, conditions, visited-tracking (would need a new invariant — design carefully) |
| **Packaging**        | Single JSON in localStorage     | Bundles: JSON + asset manifest (zip/OPFS)                                               |
| **Layout**           | Manual + one-shot dagre         | ELK, incremental placement (positions are just data)                                    |
| **Transport**        | Trystero rooms, encrypted links | Chunked binary bundles over the same P2P layer                                          |

## Why this page matters

Scope control. The rich-media vision (video nodes, clickable frames),
slide-style content, and big-bundle sharing all _fit the axes_ — they extend
rendering and packaging without touching the graph invariants. The day an
idea needs to break invariant 5 (behavior from structure) or 6
(self-contained document), that's a flag to stop and write an ADR first.

Related: [Data Model](./data-model.md), [Architecture](./architecture.md),
[Decisions](./decisions.md).
