---
title: BC vs IR vs DR — and the Executive/Technical Split
description: The exercise families, what distinguishes them, how DR runs in tandem with IR, and why BC sits outside the IR use case.
created: 2026-06-12
---

# BC vs IR vs DR — and the Executive/Technical Split

The defining factors between the three families are their **objectives** and
the **entities/roles** involved. When scoping a scenario, pick the family (or
the deliberate combination) first.

|                   | Incident Response (IR)                                                  | Disaster Recovery (DR)                   | Business Continuity (BC)                     |
| ----------------- | ----------------------------------------------------------------------- | ---------------------------------------- | -------------------------------------------- |
| **Objective**     | Respond to and contain a security incident                              | Recover IT systems and data              | Keep the business running through disruption |
| **Problem type**  | A _data / adversary_ problem                                            | A _systems_ problem                      | A _physical / operational_ problem           |
| **Scope**         | Cyberattacks, breaches, intrusions                                      | Restoring systems after major loss       | Outages, disasters, supply chain, pandemics  |
| **Timeframe**     | Immediate, short-term                                                   | Recovery phase                           | Extended                                     |
| **Primary roles** | Security + IT + leadership (+ legal/comms)                              | Mostly IT                                | Department/process owners                    |
| **Tests**         | Identify → contain → eradicate → recover → investigate → notify → learn | Restore paths, RTO/RPO, backup integrity | Resilience of people/processes/tech          |

## DR runs _in tandem_ with IR

DR is not a separate event from a cyber incident — it's the **recovery thread
of the same incident**. While the IR side is still eradicating the adversary,
the DR side is validating backups, rebuilding systems, and measuring against
RTO/RPO. In a scenario, model DR as its own branch set that activates once
containment is underway: "backups are isolated from the breached credentials —
do we restore now or wait for eradication confirmation?"

## BC is a different thing

Business Continuity is broader than any one incident — it's about sustaining
core business functions through _any_ disruption (a cyberattack is just one).
It involves different people (process owners, not responders) and a longer
horizon. **It sits outside the IR use case.** We note the boundary so scenario
authors don't accidentally drift: if your decision nodes start being about
_sustaining operations_ rather than _responding to the adversary_, you've
wandered into BC — either re-scope or design the crossover on purpose and say
so in the scenario meta.

## The executive / technical split (within IR)

IR exercises run along two angles. Most scenarios pick one as primary:

- **Executive** — decision rights, escalation triggers, legal/regulatory
  obligations, insurance and ransom-payment authority, crisis comms,
  reputation. The questions are "who decides, when, with what information."
- **Technical** — detection sources, triage, containment without tipping the
  adversary, forensics and evidence handling, eradication, recovery actions.
  The questions are "what do we look at, in what order, and what does it tell
  us."

They can be combined in one event (executives briefed at decision points while
the technical team works the incident), but the _design_ differs: executive
scenarios branch on judgment calls; technical scenarios branch on
investigative choices and what each reveals.
