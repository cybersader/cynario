---
title: Tabletop Structure & Timing
description: The phase backbone of an IR tabletop and ready 60/90-minute timings, mapped to Cynario node structure.
created: 2026-06-12
---

# Tabletop Structure & Timing

A discussion-based IR tabletop has a reliable backbone. Each phase = a
scene-setter ("story") + facilitated discussion + optional injects. In
Cynario, a phase is a small cluster: an info/passthrough node (the scene) →
one or more decision nodes (the choices) → branches.

## The phase backbone

1. **Kick-off** — purpose, ground rules (psychological safety, Chatham House,
   time boxes), resources available. _(Cynario: the start node.)_
2. **Phase 1 — Discovery** — first signal of the incident. The team decides
   whether to act or gather more. Establishes the unknowns.
3. **Phase 2 — Scope & Containment** — how bad, how far, contain without
   tipping the adversary or destroying evidence.
4. **Phase 3 — Escalation / Extortion / Comms** — the pressure phase: the
   adversary's move (ransom, leak), regulator clocks, press, internal comms.
5. **Phase 4 — Hot-Wash** — immediate debrief while it's fresh: what worked,
   what was missing, top action items. _(Cynario: a terminal/outcome node, or
   a reflective passthrough before the ending.)_

## Ready timings

**60-minute executive format**

| Segment                       | Time                                |
| ----------------------------- | ----------------------------------- |
| Kick-off & resources          | 0–5 (5 min)                         |
| Phase 1 — Discovery           | 5–17 (12 min: 2 story + 10 discuss) |
| Phase 2 — Scope & Containment | 17–35 (18 min: 2 + 16)              |
| Phase 3 — Extortion & Comms   | 35–52 (17 min: 2 + 15)              |
| Phase 4 — Hot-Wash            | 52–60 (8 min)                       |

**90-minute format** — same backbone, expand discussion windows and add a
second inject per phase; build in flex points so the facilitator can shorten
or extend (target 65–85 min of content with slack).

## Mapping to Cynario

- **Scene-setter** → a passthrough node (content = the narrative beat, one
  "Continue").
- **Decision** → a decision node; 2–4 outputs are the realistic options.
- **Inject** → either a passthrough node inserted mid-phase, or extra content
  revealed on a branch (a complication that fires regardless of choice).
- **Phase boundary** → just an edge; the graph doesn't need explicit phase
  markers, but titling nodes `P2 · Containment` keeps big graphs readable.
- **Hot-wash** → terminal node(s) whose `outcome` summarizes the path taken.

## Linear vs branching

A real facilitated tabletop is often _mostly linear_ (everyone moves through
the same phases) with branches at the genuine decision points. Don't
over-branch: a scenario with 3–4 meaningful decision points, each with 2–3
options, already produces a rich exercise. Converging paths back to a common
phase node keep it authorable (see the unified node model — converging edges
are first-class).
