---
title: IR Exercise Types
description: The grid of IR exercise types — discussion vs functional, executive vs technical — and which Cynario scenario shape fits each.
created: 2026-06-12
---

# IR Exercise Types

Two axes describe most IR exercises. Knowing where a scenario sits tells you
how to design its nodes.

## Axis 1 — Discussion vs Functional

- **Discussion-based (tabletop / TTX):** people talk through what they _would_
  do. No live systems. Driven by a facilitator, a scenario narrative, and
  questions. This is Cynario's sweet spot — a branching narrative _is_ a
  structured tabletop.
- **Functional / operational:** people actually _do_ it on real or simulated
  systems (run the playbook, restore the backup, execute the comms plan).
  Cynario can frame and brief these, but the doing happens outside the tool.

## Axis 2 — Executive vs Technical

- **Executive:** decision-makers. Branches are _judgment calls_ — escalate or
  wait, pay or refuse, disclose or hold, who has authority.
- **Technical:** responders. Branches are _investigative choices_ — which log
  to pull, whether to isolate now or watch, how to preserve evidence — and
  each choice reveals (or fails to reveal) part of the truth.

## The grid

|                | Executive                                                       | Technical                                                                         |
| -------------- | --------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| **Discussion** | Exec tabletop: crisis decisions, comms, legal, ransom authority | Technical tabletop: walk the investigation, name the tools, sequence the response |
| **Functional** | Crisis simulation with live injects and real comms              | Hands-on-keyboard drill: run the playbook on a range                              |

## Designing for each cell in Cynario

- **Exec / discussion** → decision nodes with 2-4 judgment options; outcomes
  score _defensibility_ of the call, not technical correctness. Injects add
  time pressure (press inquiry, regulator deadline).
- **Technical / discussion** → decision nodes are investigative steps;
  passthrough nodes reveal evidence; wrong sequencing (e.g. evicting before
  preserving artifacts) leads to failure branches that lose information.
- **Functional** cells → Cynario authors the _brief and debrief_; the live
  activity is referenced, not simulated in-graph.

## Scope declaration

Every IR scenario should state, in its meta/description: which angle
(executive / technical / both), discussion or functional, and whether **DR
recovery** is in scope (see [bc-vs-ir-vs-dr](./bc-vs-ir-vs-dr.md)).
