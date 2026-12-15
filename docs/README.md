# Cynario Product Documentation

> Stable product and engineering contracts for Cynario. For current delivery status, read
> [`current-status.md`](./current-status.md).

## Current product contract

Cynario is a local-first, graph-based scenario creator and player. A Scenario contains Scenes and
Paths; each Scene chooses one of six authoring **Modes**: **Decision, Slides, Quiz, Video, Image,
or Custom**. Modes select an authoring projection, while the runtime, logic, paths, and source model
remain shared.

The product currently spans:

- local authoring and deterministic play through the browser;
- a local **Scenario Home** for identity, current-run context, read-only topology, and actions;
- complete `.cynario` export/import as the permanent portability floor, with `.cynario.zip` as its
  asset-bearing transport bundle;
- encrypted snapshot links and encrypted desktop live collaboration;
- a federated Marketplace for signed static sources;
- password-capability protected catalog-v3 sources with scalable encrypted Scenario, cover, and media delivery;
- provider-neutral **Create with AI** with immediate Copy instructions, optional context selection,
  ordinary Import of one complete baseline, an app-assigned continuation target, and exact-target
  `.cynario-change` follow-ups through a separate local review/apply gate;
- local-only **Prepare AI edit kit** actions for existing owned Scenarios (contents and exclusions:
  [AI Context Pack and Scenario-change boundary](./architecture.md#ai-context-pack-and-scenario-change-boundary));
- a **Presenter** with a locked same-device participant window, a Slides adapter, read-only audience
  viewing, manual **Live AI facilitation** copy, and local audit bundles/reports;
- single-SCO **SCORM 1.2** export for delivery through an existing LMS;
- privacy-minimized `.cynario-result` return and local facilitator review.

Cynario is not an identity provider, DRM system, central content host, or LMS. Account-backed
identity, assignments, cohorts, centralized result ingestion, reporting, audit, and server-enforced
per-user/group authorization remain future optional-service boundaries.

## What's shipped

| Capability                                                                      | `main`  |
| ------------------------------------------------------------------------------- | ------- |
| Six Scene Modes, logic/runtime, file export/import                              | Shipped |
| Local Scenario Home with Edit/Play, AI edit-kit, and AI-change handoffs         | Shipped |
| Encrypted snapshot sharing and desktop live collaboration                       | Shipped |
| Federated Marketplace, signed static sources, and Scenario-owned public covers  | Shipped |
| Password-capability catalog-v3 Scenario/cover/media packages                    | Shipped |
| OPFS-backed protected import and durable provenance                             | Shipped |
| AI Context Pack, owned-Scenario edit kit, and four-operation change sets        | Shipped |
| Portable result evidence and `/results` review workspace                        | Shipped |
| Presenter, Slides adapter, audience viewing, AI facilitation copy, audit report | Shipped |
| Single-SCO SCORM 1.2 export                                                     | Shipped |

The roadmap Changelog records the commit for each shipped change.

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
