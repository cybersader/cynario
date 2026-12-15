---
title: LLM-Assisted Scenario Authoring
description: A practical workflow for generating IR scenarios with an LLM — prompts, worldbuilding, and the omniscient/participant timeline split.
created: 2026-06-12
---

# LLM-Assisted Scenario Authoring

LLMs are good at the _volume_ work of scenario building — plausible technical
detail, role perspectives, inject variety — if you steer them. This is a
distilled workflow.

## 1. Frame the engagement first

Before generating content, fix the parameters:

- **Audience & angle:** executives? technical responders? both? (see
  [exercise-types](../concepts/exercise-types.md))
- **Duration & format:** 60 vs 90 min; discussion vs functional.
- **Incident type:** e.g. _data extortion by an aggressive, financially
  motivated threat actor_ — a strong default because it forces executive
  decisions (pay/refuse), legal/regulatory clocks, and technical containment
  all at once.
- **Goal:** test the plan, test whether people know their roles, find gaps —
  state it explicitly so the LLM optimizes for _realism and decision-forcing_,
  not drama.

## 2. Prompt for practicality, not theater

Effective prompt themes (paraphrased, generalize freely):

- "Make this _practical_. I want each role to understand what they'd actually
  be doing from step one — where they'd be, what to do, what _not_ to do."
- "Primarily use our actual IR plan; focus on questions applicable to this
  audience. If something isn't in the plan, that's a gap we want surfaced."
- "Give me questions to ask in each phase and a flexible facilitation guide.
  Include opportunities for education and keep it engaging."
- Specify **type**: "facilitated, discussion-based tabletop with timed
  multimedia injects and optional branching."

The recurring instruction that makes outputs usable: _help participants
imagine what would actually happen, to refine their perspective and the plan
to be pragmatically prepared for the real thing._

## 3. Worldbuild in two layers

Author the incident as two synchronized timelines:

- **Omniscient timeline** — the ground truth: what the adversary actually did,
  step by step (initial access → pivot → exfil → extortion). This is the
  answer key.
- **Participant timeline(s)** — what each role can _see_ at each moment
  (alerts, partial signals, the ransom note). Players act on this view.

The gap between the two layers _is_ the exercise. (See
[roles-and-perspectives](./roles-and-perspectives.md).) Tools like Markwhen
are handy for drafting these timelines before converting to a Cynario graph.

## 4. Keep technical detail plausible but generic

Let the LLM name realistic detection sources (EDR behavioral alerts, SIEM
correlation, identity-provider logs showing MFA-fatigue approval), attack
techniques (LOLBIN chaining, ETW/AMSI suppression, living-off-the-land), and
response actions (memory capture, VLAN quarantine, isolation vs. watch). Keep
it vendor-neutral in shared material — say "EDR" and "identity provider," not
specific product names tied to a real environment.

## 5. Convert to a Cynario graph

- Each **phase** → a scene node + decision node cluster.
- Each **decision question** → a decision node; its realistic answers → outputs.
- Each **inject** → a passthrough complication.
- The **omniscient timeline** → reveal nodes / the facilitator answer key.
- **Outcomes** → score the _defensibility_ of the path, with a hot-wash node.

## 6. Always scrub

LLMs happily echo back any org-specific detail you feed them. Anything shared
or published must be scrubbed to fictional entities — names, vendors, infra,
plan citations. Distill the _pattern_; discard the specifics.
