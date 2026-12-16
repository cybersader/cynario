# Cynario Product Documentation

> Start with the [live guides](https://cynar.io/docs/) to use Cynario. For the public beta, see
> [current status](./current-status.md) for shipped behavior and validation limits, the
> [public roadmap](https://cynar.io/roadmap/) for priorities and
> [What's new](https://cynar.io/whats-new/) for recent changes.

## Current product contract

Cynario is a local-first, graph-based scenario creator and player. A Scenario contains Scenes and
Paths; each Scene chooses one of six authoring **Modes**: **Decision, Slides, Quiz, Video, Image,
or Custom**. Modes select an authoring projection, while the runtime, logic, paths, and source model
remain shared.

The product currently spans:

- local authoring and deterministic play through the browser;
- a local **Scenario Home** with a Narrative Map, run history and actions to play, present and edit;
- complete `.cynario` export/import as the permanent portability floor, with `.cynario.zip` as its
  asset-bearing transport bundle;
- encrypted snapshot links, QR handoff and encrypted live co-editing with presence;
- a Marketplace with built-in examples, configurable static sources, optional signature checks,
  saved copies, forks and [fictional Scenario submissions for review](../CONTRIBUTING.md#marketplace-scenarios);
- password-capability protected catalog-v3 sources with scalable encrypted Scenario, cover, and media delivery;
- provider-neutral **Create with AI** with immediate Copy instructions, optional context selection,
  ordinary Import of one complete baseline, an app-assigned continuation target, and exact-target
  `.cynario-change` follow-ups through a separate local review/apply gate;
- local-only **Prepare AI edit kit** actions for existing owned Scenarios (contents and exclusions:
  [AI Context Pack and Scenario-change boundary](./architecture.md#ai-context-pack-and-scenario-change-boundary));
- a **Presenter** with a locked participant window, private notes, host-controlled slide builds,
  final-slide choices and manual **Live AI facilitation** copy. The read-only audience pilot supports
  Slides and Decision views and does not backfill earlier views for late joiners;
- local solo and presented run history, printable reports, JSON and CSV. Check the audience before
  sharing: exports can include typed answers. Full presentation evidence bundles require separate
  confirmation. Markdown reports are available under **Recover / audit**;
- signed `.cynario-result` files without typed answers and local group review in `/results`;
- authored PDFs including **Play on paper**, separate from saved-run reports;
- single-SCO **SCORM 1.2** export for eligible Scenarios. External dependencies and missing or
  oversized assets can prevent packaging. Validate the package in the intended LMS.

The full Builder is desktop-first and phone authoring remains experimental. Local creation and play
require no account. Account-backed assignments, centralized reporting and server-enforced per-user
access would require separate services. Public source checks and maintainer release checks cover
[different work](./testing.md#browser-and-packaging-gates).

## Stable product contracts

| Document                                              | Contract                                                                       |
| ----------------------------------------------------- | ------------------------------------------------------------------------------ |
| [Overview](./overview.md)                             | Product purpose, capabilities, and explicit boundaries                         |
| [Terminology](./terminology.md)                       | Canonical product vocabulary                                                   |
| [Engine Model](./engine-model.md)                     | Invariants and extension axes                                                  |
| [Data Model](./data-model.md)                         | Complete Scenario and intent-only change-set contracts                         |
| [Architecture](./architecture.md)                     | Client architecture, storage, trust boundaries, and future services            |
| [Player Modes](./player-modes.md)                     | Per-Scene authoring and rendering model                                        |
| [Replay-Log Contract](./replay-log-contract.md)       | Deterministic local play log and portable-result projection                    |
| [Presentation Event Log](./presentation-event-log.md) | Facilitated-run history, explicit egress paths, and audit bundle/report        |
| [Run data export](./run-export.md)                    | `cynario-run-export/1` run data, spreadsheet columns and missing-value reasons |
| [Concepts](./concepts/README.md)                      | Shared mental model and glossary                                               |
| [Decisions](./decisions.md)                           | Historical ADRs plus dated implementation amendments                           |

## Sharing, distribution, and security

| Document                                              | Contract                                                                   |
| ----------------------------------------------------- | -------------------------------------------------------------------------- |
| [Sharing Strategy](./sharing-strategy.md)             | Current sharing ladder and degradation rules                               |
| [Security Analysis](./security-analysis.md)           | Product-wide confidentiality, integrity, identity, and metadata boundaries |
| [Zero-Knowledge Sharing](./zero-knowledge-sharing.md) | Encryption and transport guarantees, with honest limits                    |
| [P2P Threat Model](./p2p-threat-model.md)             | Live-collaboration transport and hostile-peer security contract            |
| [Security Risks](./security-risks.md)                 | Untrusted-content risk-to-mitigation map                                   |

## Working and development documents

| Document                              | Purpose                                                  |
| ------------------------------------- | -------------------------------------------------------- |
| [Current Status](./current-status.md) | Current delivery status and handoff                      |
| [Testing](./testing.md)               | Manual testing workflow, browser gates, and bug template |

## Canonical vocabulary at a glance

- **Scenario** — the complete portable learning experience.
- **Scene** — one node in the Scenario graph.
- **Path** — a connection from one Scene to another; stored as an output plus edge.
- **Mode** — Decision, Slides, Quiz, Video, Image, or Custom, selected per Scene.
- **AI edit kit** — provider-neutral local context packaging for one owned Scenario. Its copy payload
  and ZIP include the complete canonical plaintext Scenario, target, entity index, schemas,
  instructions, and example; the ZIP is not an import artifact or `.cynario-changes.zip` batch.
- **Scenario change set** — intent-only `cynario-scenario-change/1` JSON targeting an already-saved
  Scenario by exact ID, schema version, and content fingerprint; it is not another Scenario format.
  See the [authoritative schema](../schemas/cynario-scenario-change-v1.schema.json) and
  [design contract](./data-model.md#scenario-change-sets-separate-intent-contract).
- **Marketplace source** — a static catalog location; federation/discovery, not an app-owned cloud.
- **Protected source** — a password-capability encrypted static source. A password grants decryption,
  not identity or authorization.
- **Publisher key** — an Ed25519 verification key for exact signed bytes. A valid signature binds
  bytes to that key, not to a legal person or organization unless trust is established separately.
- **Portable result** — a privacy-minimized signed completion claim, not a raw play log or verified
  learner identity.

## Development reference

```bash
bun run dev
bun run build
bun run test
bun run lint
bunx prettier --check docs/README.md docs/overview.md docs/terminology.md docs/architecture.md \
  docs/sharing-strategy.md docs/decisions.md docs/security-analysis.md \
  docs/zero-knowledge-sharing.md docs/p2p-threat-model.md
```
