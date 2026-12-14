---
title: 'Example: Data Extortion at Acme Credit Union'
description: A fully-fictional worked IR scenario — executive angle, data-extortion incident — and its Cynario graph shape.
created: 2026-06-12
---

# Example: Data Extortion at Acme Credit Union

A complete, fictional worked example showing how the patterns in this folder
combine into one scenario. **Acme Credit Union and all people named here are
invented.** This is the design doc; the playable version lives in
`scenarios/library/` (or is built from this in the Cynario builder).

- **Angle:** Executive (with technical hand-off moments)
- **Format:** 60-minute discussion-based tabletop
- **Incident:** Data extortion by an aggressive, financially motivated actor
- **DR in scope:** Light — backup-restore decision appears in Phase 2

## Omniscient timeline (the truth — answer key)

1. **Initial access:** Vishing. The actor spoofs an internal caller, convinces
   a Retail Lending analyst (Jordan Banks) to approve an MFA push and run a
   "verification" file → beacon, persistent workstation access.
2. **Pivot:** Credential harvesting → lateral movement toward a file share with
   member PII.
3. **Exfil:** Slow, low-and-slow over HTTPS to a CDN edge to evade egress
   alarms.
4. **Extortion:** Actor reveals themselves with a ransom demand + sample of
   exfiltrated member data, threatening a public leak.

## Participant view (what the team sees)

- **03:07** — EDR behavioral alert: signed binary spawning encoded PowerShell,
  outbound to an unfamiliar CDN. Identity logs show an MFA push approved from a
  foreign ASN the day prior. The team must infer a compromise from partial,
  low-confidence signals.

## The graph (phases → nodes)

```
[Start: 03:07 alert]
      │
   P1 Discovery ── "Escalate to IRT/3rd-party now?"
      ├─ Escalate fast ─────────► faster expertise, BUT may tip the actor
      │                            (lose persistence artifacts)
      └─ Watch internally ──────► stealthier, BUT risk spread if they pivot
                                   │
   P2 Scope & Containment ── "Contain how?"
      ├─ Isolate workstation, preserve memory ──► good: evidence kept
      ├─ Mass password reset immediately ───────► tips the actor, loses artifacts
      └─ (DR branch) "Restore from backup now or after eradication?"
           ├─ Restore now ──► may reinfect from un-eradicated persistence
           └─ Wait + verify backups isolated ──► slower, safer
                                   │
   P3 Extortion & Comms ── ransom note + data sample arrives
      ├─ PAY ───────► actor may still leak; sets precedent; legal/insurer/board
      ├─ REFUSE ────► actor dumps a sample; pressure escalates; comms tested
      └─ NEGOTIATE ─► buys time for forensics; price may drop; clock still runs
                                   │
   P4 Hot-Wash [outcome nodes scoring the path's defensibility]
```

## Decision design notes

- The **PAY / REFUSE / NEGOTIATE** node is the heart of the executive
  exercise. None is a clean "win" — each outcome node explains the trade-off
  and scores _defensibility given what was known_, not a single right answer.
- The **fast-escalate vs watch** Phase 1 split teaches the artifact-loss
  trade-off — a technical truth executives must understand to support their
  team.
- The **DR sub-branch** shows DR running in tandem: a recovery decision inside
  an active IR incident.

## Injects to sprinkle

- Press inquiry: a reporter has the rumor, runs the story tonight either way.
- Operational cost: containment halts Lending — loans miss closing deadlines.
- On-the-spot: "Counsel — are we obligated to notify the regulator _now_?"

## Cross-references

Patterns used: [tabletop-structure](../design-patterns/tabletop-structure.md) ·
[roles-and-perspectives](../design-patterns/roles-and-perspectives.md) ·
[facilitation](../design-patterns/facilitation.md) ·
[exercise-types](../concepts/exercise-types.md).
