---
title: Roles & Perspectives
description: The multi-perspective view of an incident — each role sees a different slice — and how that becomes branching, replayable scenarios.
created: 2026-06-12
---

# Roles & Perspectives

The most powerful idea from real IR exercises: one incident looks completely
different depending on **whose seat you're in**. The same 03:00 alert is a
triage problem for the SOC, an authority question for the CISO, a liability
clock for legal, and a reputation risk for comms. Designing a scenario as a
set of perspectives makes it richer _and_ replayable — the same incident, run
from a different chair, is a different exercise.

## The roles (generic; adapt per org)

**Technical side**

- **SOC / Detection** — sees the first signals; decides escalate vs watch.
- **Incident Response Team (IRT) lead / Incident Manager** — triages,
  hypothesizes, owns the technical response and chain-of-custody.
- **Technical Lead** — isolation, imaging, log review, containment mechanics.
- **3rd-party responders** — advanced forensics, on standby until a severity
  threshold; advise on containment without eviction.
- **Network / Endpoint teams** — monitor egress, hunt for spread.

**Executive / coordination side**

- **Executive Management** — escalation approval, ransom authority, risk
  acceptance, regulator and board notification decisions.
- **Legal / General Counsel** — privilege, reporting obligations, law
  enforcement, breach thresholds.
- **Comms / PR** — internal holding messages, external statements, press,
  member/customer notification scripts.
- **War Room coordinator** — who's in the room, the bridge between technical
  and executive, out-of-band comms.
- **Log/Scribe keeper** — the contemporaneous timeline of decisions (often the
  most valuable post-incident artifact).

## Perspectives as scenario design

Three ways to use perspectives in Cynario:

1. **Omniscient vs participant view.** Author two layers: the _truth_ of what
   the adversary did (omniscient timeline) and what each role can _see_ at each
   moment. Players act on the participant view; the omniscient layer is the
   answer key the facilitator (or the scenario's reveal nodes) exposes.
2. **Per-role playthroughs.** The same incident graph, entered from different
   start nodes or with role-tagged choices, lets a SOC analyst and a CEO each
   run "their" version. High reuse from one authored incident.
3. **Hand-off nodes.** Model the moments where the incident crosses seats —
   SOC escalates to IRT, IRT briefs execs, execs authorize 3rd party. These
   hand-offs are natural decision nodes ("brief executives now, or gather more
   first?") and are exactly where real exercises find gaps.

## Why this matters for branching

Decision quality depends on _which role_ is deciding and _what they can see_.
A great IR scenario makes the information asymmetry explicit: the executive
who pays the ransom without the technical read, or the SOC analyst who evicts
before legal preserves evidence, each take a defensible-looking branch that
leads to a worse outcome. The branches teach the hand-offs, not just the
individual calls.
