# The Replay-Log Contract

> **Status: NORMATIVE v1 (2026-07-03).** Drafted, then adversarially reviewed from three
> consumer seats — a grader/analytics tool ingesting strangers' logs, a cross-version
> maintainer two years out, and a P2P recipient handed a hostile log — with every blocking
> finding folded in. This is the contract for the persisted playthrough log — the append-only
> artifact that IS the source of truth for player state. Everything that consumes a
> playthrough (resume, Test Mode, undo, and result/after-action surfaces) inherits it
> permanently. The portable result projection is normative separately in §6.
>
> Implementation: `src/lib/runtime/playLog.ts` (+ `playerRuntime.ts`) and
> `src/lib/resultEvidence.ts`. Conformance tests: `src/lib/runtime/playLog.contract.test.ts`
> plus the result tests listed in §7. Schema context: [data-model](./data-model.md).
>
> Participant-surface exposure uses a different append-only artifact. See
> [Presentation Event Log contract](./presentation-event-log.md). It does not participate in replay or
> change the normative PlayLog shape below.

## 1. The model (what is being promised — and what is not)

Runtime state is **never persisted separately** — it is **reconstructed** by replaying the ordered
current PlayLog route through the runtime. The route is append-driven during forward play, but linear
Back deliberately truncates it. That behavior is why participant exposure is not recorded here. All non-determinism is **record-once**: an RNG roll, a
captured input, a (future) timer read is computed once during live play, written into the
step's payload, and **re-read — never recomputed — on replay**. The session `seed` exists for
live play only; **replay never reads it**.

**Determinism guarantee.** Given the same `PlayLog` and a scenario whose content is unchanged
since the log's `scenarioModified` stamp, `rebuildStateFromLog` is **bit-for-bit
deterministic**: identical state, identical position, on every device.¹

**What determinism does NOT deliver.** Determinism is _reproducibility_ (same log → same
state), **not integrity** (proof that a log truthfully records a real run of a specific
scenario). The sandbox bounds the _scenario's_ logic; it does not authenticate the _log's_
data channel — a forged log replays just as deterministically as an honest one. The shipped
portable result in §6 signs a privacy-minimized projection so later byte changes are
detectable, but the participant controls that device key. It does not prove a real-world
identity, honest play, trusted time, or anti-cheat compliance.

¹ Bit-for-bit identity across engines additionally rests on the evaluator's ops being
exactly-rounded IEEE-754; `round`'s `Math.pow(10, places)` scaling is the one
implementation-approximated spot. If cross-device grading is ever the sale, pin a
cross-engine-sensitive fixture in the conformance suite first.

## 2. The artifact (normative shape, v1)

| Field                  | Type                 | Contract                                                                                                                                                                                               |
| ---------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `v`                    | `number`             | **Compatibility major — the ONLY field compatibility keys off.** Readers MUST refuse a well-formed `v` they do not know (fail closed) and MUST surface the refusal (§5).                               |
| `scenarioId`           | `string`             | The scenario this log replays against.                                                                                                                                                                 |
| `undoModel`            | `'linear' \| 'tree'` | `linear` = undo drops the tail. A reader MUST treat an `undoModel` it does not implement as a version refusal (§5). Only `linear` semantics are contractual today (§3 has the `tree` activation rung). |
| `seed`                 | `number`             | Live-play RNG seed. Replay MUST NOT read it (record-once).                                                                                                                                             |
| `startNodeId`          | `string`             | Where replay begins.                                                                                                                                                                                   |
| `steps`                | `LoggedStep[]`       | Append-only, ordered. See the step rules below.                                                                                                                                                        |
| `created` / `modified` | ISO 8601 strings     | Bookkeeping; not replay inputs.                                                                                                                                                                        |
| `scenarioModified`     | `string?`            | The scenario's `meta.modified` when recorded or last re-stamped. Absent ⇒ stale (§4). Forgeable in transit — see §4's scope note.                                                                      |

`LoggedStep` = `{ nodeId, choice?, payload?, at? }`. The optional step-level `at` is the ISO 8601
UTC time the step was entered. It is additive (no `v` bump): only solo Player runs write it, a log
stamps every step or none (later steps follow the first), replay never reads it, and a reader drops
a malformed value rather than refusing the log. Presented, package and test logs never carry it.
`StepPayload` = `{ v, records, input? }` — `records` is a map **keyed by effect/capture id**
of `RecordedValue { kind, value, at }` (`at`: recorded on `'enter'` vs `'exit'`).

**Step rules.**

- **Open final step is a WRITER obligation:** a conforming writer leaves the final step open
  (no `choice`) as the player's current position. A **closed final step is nonetheless a
  legal artifact** (e.g. a choice that routed nowhere): readers MUST NOT crash on it and MUST
  read it as "the run ended at that node's exit" (position = its `nodeId`, no further steps).
- **`choice` names the output taken leaving the node — OR the reserved synthetic id
  `'continue'`** (a passthrough exit that resolves to no declared Output; replay resolves it
  via bare fabrication as the NORMAL path, not a drift degradation). The id `continue` is
  reserved: authors and validators must not declare an Output with it.
- **`StepPayload.v` is a diagnostic write-stamp.** Readers MUST NOT branch on it. A migration
  rung that rewrites payloads MUST re-stamp them.
- **Record keys are unique within a step (WRITER MUST).** `records` is ONE map per step,
  shared across the node's `onEnter` (enter phase) and its `onExit` plus the taken edge's
  `onChoice` (exit phase). Two record-once effects (`roll`/`capture`) MUST NOT resolve to the
  same key (`id ?? var`): a collision overwrites the earlier record AND desyncs the seeded RNG
  stream position — live play draws twice, one `roll` record survives, and `countRolls`
  (which positions the stream by surviving `roll` records) then under-counts, shifting every
  later transition. Conforming writers mint a unique `id` for each new roll/capture effect;
  legacy id-less effects keep keying by `var`, so this is **additive — readers already read by
  key, no `v` bump**. The import gate refuses a scenario whose in-step effects collide.

**Public read-side projection.** What a consumer (grader, viewer, tool) may rely on:

- The artifact fields above, and
- `rebuildStateFromLog`'s projection: **`vars`** (a record keyed by scenario-declared
  variable ids, plus action-introduced keys) and **`path`** (ordered `{nodeId, choice?}`).
- **Completion** = the final node is play-terminal in the scenario (no outputs, no outgoing
  edges). **The outcome shown** = the first matching `outcomeRule` evaluated against the
  final context (`resolveOutcome` semantics) — deterministic while the stamp matches.

Everything else — the localStorage key layout, `PlayLogSession`, the rest of `RuntimeState`,
the PRNG algorithm — is INTERNAL and may change without a version bump.

## 3. Versioning ladder

- **Additive changes do NOT bump `v`.** Unknown top-level, **step-level**, and payload fields
  and unknown `RecordedValue.kind`s MUST be tolerated: replay reads records by KEY, never by
  kind, so a log from a newer additive writer **replays without error** on an older reader.
  (Without-error, not state-parity: parity additionally requires the older runtime to
  understand the scenario feature that produced the record.)
- **Preservation is guaranteed across serialize→deserialize round-trips only.** Log-mutating
  operations (undo's exit-record drop + empty-payload cleanup) MAY strip unknown _payload_
  fields — therefore **additive per-step data MUST live inside `records`**, which every
  mutation path preserves. Unknown top-level and step-level fields survive mutations.
- **`v` bumps only when an existing field changes meaning or shape.** A bump MUST ship with a
  migration rung (mirroring the scenario `MIGRATIONS` ladder) OR an explicit, surfaced
  refusal — silent data loss of a playthrough is a contract violation.
- **New record-kind admission rule:** a new `RecordKind` is additive. It MUST (a) be
  record-once, (b) document its `at` phase, (c) **declare whether it consumes the seeded RNG
  stream** (live-play roll positioning counts `kind === 'roll'` draws only — an undeclared
  rng-consuming kind silently shifts the stream), and (d) ship with a conformance test
  proving an older reader replays a log containing it without error. Changing an existing
  kind's semantics is a breaking change (bump `v`).
- **`tree` activation rung:** enabling tree undo MUST either keep `steps` = the linear active
  path (branch history in new additive fields) or bump `v`. A v1 reader linearly replays ALL
  steps — encoding branches into `steps` without a bump would silently corrupt every fielded
  reader.

## 4. Scenario edits (staleness + best-effort replay)

Replay assumes scenario immutability; authors edit scenarios. The contract:

- **Staleness detection is deliberately coarse:** `log.scenarioModified !==
scenario.meta.modified` (exact string). Any re-save trips it. Missing stamp = stale.
  **Scope: this is a good-faith drift detector for OWN-DEVICE logs.** The stamp is
  author-controlled data — a traveled log can trivially forge it, so it provides ZERO
  anti-desync protection across sources; that job belongs to the §6 integrity layer.
- **The player MUST offer restart-or-continue** on a stale log. _Continue_ re-stamps ONCE
  (`restampLog`). A log whose recorded **current position no longer exists** in the scenario
  is stale by definition and MUST route into the same prompt — never a silent fresh start.
  _(Known gap: today this path silent-fresh-starts and overwrites; tracked, lands with the
  staleness-flow follow-up.)_
- **Continue = best-effort SEMANTIC replay:** routing follows the **log**, never
  recomputation; a deleted node's visit is recorded, its logic skipped; a deleted output is
  fabricated bare (no logic side-effects); replay MUST NOT crash on graph drift and MUST NOT
  invent state. Disclosed consequence: a continued stale log can produce a state
  **unreachable in the current graph** — the accepted cost of _continue_.
- Bit-for-bit determinism (§1) applies only while the stamp matches; after a re-stamp the
  guarantee is semantic-replay-of-the-recorded-steps.

## 5. Refusal must be visible — and structural invalidity must refuse

- A reader distinguishes four read results: `ok`, `refused-version` (well-formed numeric `v`
  this reader doesn't know), `corrupt` (unparseable OR structurally invalid), `none`
  (nothing saved). Implemented as `readLogEntry`.
- **Structural fail-closed:** a versioned log with malformed steps (non-string `nodeId`,
  non-string `choice`, a payload without a well-formed `records` object, non-object record
  values) MUST classify as `corrupt` at read time — never crash later inside replay.
- **The player MUST surface** a refused or corrupt log (quiet notice — "a saved playthrough
  couldn't be resumed") before starting fresh, and MUST NOT overwrite the refused log until
  the player acts on the notice.

## 6. Portable result projection (normative v1)

Raw `PlayLog` artifacts remain LOCAL (localStorage; never baked into `.cynario` and not
exported as completion evidence). A completed real run may instead produce one strict
`cynario-result/1` file through `src/lib/resultEvidence.ts`.

The portable result is a purpose-built public projection, not a replayable or redacted
`PlayLog`:

- It carries a deterministic result ID; claimed Scenario title/version; a SHA-256 Scenario
  content fingerprint; ordered `{ nodeId, choice? }` route; client-clock start/completion
  stamps; terminal node; completion; matched outcome-rule projection; terminal outcome; final
  score; optional `{ label, basis: 'self-asserted' }`; and an Ed25519 public device key/signature.
- It MUST exclude the raw log, `payload.input`, record-once capture/roll/timer records, final
  runtime variables, Scenario JSON/prose/media, protected-source location/provenance,
  passwords, private signing keys, and unrelated local data.
- The Scenario fingerprint omits only import-local root identity/bookkeeping (`id`,
  `meta.created`, `meta.modified`). It supports exact matching after ordinary safe-import
  rewrites. It is content identity, not author or publisher provenance.
- A matching local Scenario lets a reader validate that the route starts at the entry Scene,
  every declared Scene/output/transition exists, and the final Scene is play-terminal. Without
  a local match, a structurally and cryptographically valid row remains **Scenario unavailable
  — summary only**. Result files intentionally contain no Scenario body to import silently.
- Route validation is structural, not full replay verification. Captured inputs are excluded,
  so input-dependent outcome/score values remain signed recorded claims rather than
  independently reconstructed facts. The participant controls the signing key and can create
  another signed artifact or fabricate and sign a structurally valid route.
- The exact-field parser MUST bound bytes and route steps, refuse unknown versions/fields and
  malformed values, recompute the deterministic ID and body hash, and verify the domain-separated
  Ed25519 signature before accepting a row.
- A valid signature means the accepted bytes are unchanged since the included browser key
  signed them. It does **not** verify a person, trusted clock, honest play, Scenario authorship,
  publisher approval, facilitator review, or anti-cheat compliance.
- Facilitator review state is local UI state outside participant-signed bytes. `/results`
  imports multiple files independently, skips deterministic duplicates, optionally checks a
  matching local Scenario, and exports formula-safe CSV. Imported rows and review marks are
  memory-only and clear on reload.

Any future raw-log travel, authenticated identity binding, centralized ingestion, or LMS
reporting is a separate additive contract and must continue treating every traveled value as
hostile at its sink.

## 7. Conformance (tests pin the contract)

`playLog.contract.test.ts` asserts: unknown record kind replays without error, unknown
top-level/step-level/payload fields survive a serialize→deserialize round trip,
`readLogEntry` distinguishes ok / refused-version / corrupt / none, a refused log is
preserved, never overwritten by the read, structurally malformed steps classify as corrupt
(never crash replay), a `__proto__` record key cannot pollute prototypes. Bit-for-bit
determinism and stale restart/continue/restamp-once are pinned in `playLog.test.ts`
(referenced, not duplicated).

Portable result conformance is pinned by:

- `src/lib/resultEvidence.test.ts` — deterministic generation, privacy exclusion, strict
  inspection, fingerprint/matching, route refusal, tamper detection, and formula-safe CSV.
- `src/components/results/ResultExportPanel.render.test.ts` — completion disclosure and
  explicit on-demand identity creation/download.
- `src/components/results/ResultsWorkspace.render.test.ts` — multi-file import, refusal,
  duplicates, matching, route mismatch, review marks, and CSV.
- `scripts/result-evidence-e2e.ts` — real captured-input play → deterministic signed download →
  valid/duplicate/tampered facilitator import → review/CSV/reload at desktop and 375px, with no
  result data added to network requests, URLs, browser storage, IndexedDB, or OPFS.

**Queued addition** (with the staleness follow-up): the current-position-deleted path routes
into the stale prompt.
