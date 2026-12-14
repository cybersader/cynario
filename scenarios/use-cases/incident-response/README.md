# Incident Response — Scenario Building Knowledge

Domain context for authoring IR training scenarios in Cynario: executive and
technical tabletops, functional drills, and branching exercises.

This is the **knowledge layer** — frameworks, formats, roles, and design
patterns for building _good_ IR scenarios. It is authored clean and generic;
it contains no organization-specific or personal content. Real exercise
material stays out — one distilled, fully-fictional example lives in
`examples/` and `scenarios/library/`.

## The taxonomy this is organized around

```
                 ┌─────────────── Incident Response (IR) ───────────────┐
                 │                                                       │
            Executive side                                       Technical side
        (decisions, comms, legal,                          (detection, containment,
         regulatory, reputation)                            forensics, eradication)
                 │                                                       │
                 └──────────────── often run together ──────────────────┘

   Disaster Recovery (DR) ── recovery of systems & data; frequently runs *in tandem*
                             with IR (the recovery half of the same incident)

   Business Continuity (BC) ── separate discipline: keeping the business running
                               through any disruption. Out of scope for the IR
                               use case, noted here only to draw the boundary.
```

- **IR** is the core. Two angles, often exercised separately or in one event:
  - **Executive** — decision rights, escalation, legal/regulatory/insurance,
    crisis comms, reputation, ransom-payment authority.
  - **Technical** — detection, triage, containment, forensics, eradication,
    recovery actions, evidence handling.
- **DR** can run **in tandem with IR** — it's the systems/data recovery thread
  of the same incident. Worth modeling as its own branch set.
- **BC** is a **different thing** — broader business-disruption resilience.
  Out of scope here; see `concepts/bc-vs-ir-vs-dr.md` for the boundary.

## What's here

```
incident-response/
├── concepts/          # frameworks & vocabulary
│   ├── bc-vs-ir-vs-dr.md          exercise families & the BC boundary
│   ├── exercise-types.md          executive/technical × discussion/functional
│   └── backdoors-and-breaches.md  turning a tabletop discussion into a branching exercise
├── design-patterns/   # how to build good IR scenarios
│   ├── tabletop-structure.md      phases, timing, 60/90-min formats
│   ├── roles-and-perspectives.md  multi-perspective design → branches
│   ├── facilitation.md            injects, discussion questions, hot-wash, AAR
│   └── llm-assisted-authoring.md  generating scenarios with an LLM
├── templates/         # ready starting points
│   └── executive-tabletop.md      fill-in executive exercise skeleton
└── examples/          # one clean, fully-fictional worked scenario
    └── data-extortion.md          maps to scenarios/library/
```

## How to use as agent context

When authoring an IR scenario (human or AI), load this folder. The
`concepts/` give vocabulary and scope, `design-patterns/` give structure,
`templates/` give a starting skeleton, and `examples/` show a finished shape.
A generated scenario should declare which angle (executive / technical / both)
and whether DR recovery is in scope.

## Data-handling rule (non-negotiable)

Nothing organization-specific, personal, or opinionated enters this tree.
All examples use fictional entities (e.g., "Acme Credit Union", invented
characters). When importing from real exercise material, distill the
_pattern_ and discard the specifics.
