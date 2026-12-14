# Architecture Decision Records (ADRs)

> Tracking key technical and design decisions for Cynario.

## Active 2026 working decisions

- **Password-capability marketplaces**: static ciphertext, signature-before-KDF, and honest bearer-capability boundaries.
- **Scalable protected media**: opaque authenticated media chunks, streamed packaging/retrieval, and no universal product-size ceiling.

## Reading historical ADRs

The ADRs below preserve the rationale recorded in December 2025. Product implementation has moved
substantially since then, so dated **Implementation amendment** notes state current truth without
rewriting the original decision context. The dated amendments below name the current implementation truth explicitly; `main` now contains
the protected-media, AI Context Pack, and portable-result capabilities described by those amendments.

---

## ADR-001: Zero-Infrastructure Architecture

**Status:** ACCEPTED
**Date:** 2025-12-19

### Context

Cynario needs to work as a scenario builder and player with sharing capabilities, without ongoing infrastructure costs or complex backend.

### Decision

**Fully client-side with P2P sharing**

### Architecture

```
┌─────────────────────────────────────────────┐
│  Static Site (Cloudflare Pages) - FREE      │
│  ├── Astro + Svelte                         │
│  ├── All logic runs in browser              │
│  └── No server-side code                    │
├─────────────────────────────────────────────┤
│  Storage: Browser localStorage              │
│  Sharing: WebRTC P2P (Trystero)             │
│  Fallback: Export/Import .cynario files     │
│  Optional: Encrypted paste to free services │
└─────────────────────────────────────────────┘
```

### Rationale

- $0 infrastructure cost
- Maximum privacy (data never leaves browser unless shared)
- No servers to maintain, secure, or pay for
- P2P sharing via existing infrastructure (BitTorrent trackers, IPFS)
- Works offline after initial load

### Consequences

- Live sharing requires creator to have tab open
- No central scenario gallery (future consideration)
- Users responsible for their own backups (export files)

### Implementation amendment — 2026-07-24

The zero-mandatory-service principle remains, but “fully client-side” no longer means “no optional
infrastructure exists.” The core static app, file exchange, and self-contained snapshot links require
no Cynario service. Desktop live collaboration is now shipped and can use direct WebRTC or optional
self-hosted signaling/TURN/WebSocket relay containers. Those relays carry encrypted payloads and see
connection metadata. Marketplace distribution uses publisher-chosen static hosts; protected sources
place ciphertext on those hosts. A future authenticated LMS shell is a separate optional service
boundary rather than a dependency of the core.

Persistence is also no longer localStorage-only: small records remain there, while media uses
IndexedDB metadata/Blob fallback and OPFS bytes where supported. File portability remains the floor.

---

## ADR-002: Astro + Svelte (Single Framework)

**Status:** ACCEPTED
**Date:** 2025-12-19

### Context

Need a framework that supports static-first architecture with interactive islands.

### Options Considered

1. **React + Vite** - Full SPA
2. **Astro + React** - Islands with React
3. **Astro + Svelte** - Islands with Svelte
4. **SvelteKit** - Full Svelte framework

### Decision

**Astro + Svelte**

### Rationale

- Astro: Static by default, JS only where needed
- Svelte: Smaller bundle than React, simpler reactivity
- Single framework (no React + Svelte mixing)
- Svelte Flow available for graph editing
- Great performance, minimal JS shipped

### Consequences

- Svelte ecosystem smaller than React
- Team needs Svelte knowledge
- Svelte Flow less mature than React Flow (but sufficient)

---

## ADR-003: Svelte Flow for Graph Editor

**Status:** ACCEPTED
**Date:** 2025-12-19

### Context

Need a graph visualization/editing library compatible with Svelte.

### Options Considered

1. **React Flow** - Most popular, React-only
2. **Svelte Flow** - React Flow port for Svelte
3. **Cytoscape.js** - Framework-agnostic
4. **Custom solution** - Full control

### Decision

**Svelte Flow**

### Rationale

- Native Svelte integration
- Same API/features as React Flow
- Custom nodes/edges supported
- Minimap, controls, backgrounds built-in
- Active development

### Consequences

- Slightly less documentation than React Flow
- Fewer community examples
- May need to reference React Flow docs and adapt

---

## ADR-004: P2P Sharing via Trystero

**Status:** IMPLEMENTED — original 2025 decision amended 2026-07-24
**Date:** 2025-12-19

### Context

Need to enable scenario sharing without running servers.

### Options Considered

1. **Custom WebRTC + signaling server** - Full control, server cost
2. **PeerJS** - Simple, but uses their signaling server
3. **Trystero** - Uses decentralized infrastructure
4. **WebTorrent** - BitTorrent in browser

### Decision

**Trystero**

### Rationale

- No custom signaling server needed
- Uses existing infrastructure (BitTorrent trackers, IPFS DHT, Nostr)
- Simple API
- No mandatory Cynario-operated signaling service
- $0 infrastructure remains possible for the direct/default path

### Consequences

- Depends on third-party trackers/infrastructure
- Slightly less reliable than dedicated server
- May have connectivity issues behind strict firewalls

### Implementation amendment — 2026-07-24

P2P/live collaboration is implemented on `main`; the original “not yet implemented” status is
historical. Trystero/WebRTC is one transport, not the whole sharing strategy. Live links derive
independent high-entropy room routing and transport credentials from the bearer secret. Deployments
may configure self-hosted signaling/TURN, or an encrypted WebSocket room relay that replaces WebRTC
for the full session and works over ordinary `wss://`.

Signaling/relay operators cannot decrypt Scenario content, but they can observe metadata including
IPs, opaque room IDs, timing, sizes, and peer counts. Inbound snapshots/operations/presence are
bounded and validated; hostile peers inside a legitimate room remain a distinct threat. Mute/eject
is best-effort rather than revocation. Snapshot links and `.cynario` files remain the degradation
floor when live transport fails.

---

## ADR-005: Zero-Knowledge Encryption for Sharing

**Status:** IMPLEMENTED — original 2025 decision amended 2026-07-24
**Date:** 2025-12-19

### Context

Scenarios may contain sensitive information (IR procedures, training content). Sharing must be secure.

### Decision

**Client-side AES-256-GCM encryption with key in URL fragment**

### How It Works

```
1. Generate random AES-256 key
2. Encrypt scenario in browser
3. Share encrypted blob (P2P or paste service)
4. URL format: cynar.io/p/id#encryptionKey
5. #fragment never sent to any server
6. Only recipient's browser can decrypt
```

### Rationale

- Snapshot origins do not receive the URL fragment or decrypted Scenario plaintext
- Uses Web Crypto API (built into browsers)
- URL fragment is never transmitted in HTTP
- Can use ANY storage (it only sees gibberish)
- Industry-standard encryption

### Consequences

- URL with key = full access (protect the URL)
- No key recovery if URL lost
- Browser history contains URL (local device risk)

### Implementation amendment — 2026-07-24

AES-256-GCM snapshot links and encrypted live sessions are implemented on `main`; the original “not
yet implemented” status is historical. Current snapshot links are self-contained: ciphertext and key
both live in the fragment and nothing is uploaded. Receivers strip the fragment promptly and route
decrypted plaintext through the ordinary import gate.

The security claim is deliberately narrower than the original wording. A fragment is absent from
HTTP requests and origin server logs, but may be exposed by browser history/history sync, extensions,
clipboard tools, screenshots, and recipients. The link is a transferable bearer capability, not
identity or revocable authorization.

Protected Marketplace sources use a separate password-capability design: a signed static bootstrap,
Argon2id password work after signature verification, a wrapped random root key, and independently
derived object keys. Link, password, and publisher pin are handed off separately. A publisher
signature proves exact bytes relative to a public key; only an independent pin/policy connects that
key to an expected publisher, and neither a password nor a key proves a person by itself.

---

## ADR-006: JSON as Data Format

**Status:** ACCEPTED
**Date:** 2025-12-19

### Context

Need a format for storing and exchanging scenarios.

### Decision

**JSON with .cynario file extension**

### Rationale

- Human-readable
- Native to JavaScript
- Easy import/export
- Version controllable
- Can be encrypted for sharing

### Consequences

- Larger than binary formats
- Need schema validation

### Implementation amendment — 2026-07-24

`.cynario` remains readable Scenario JSON and the portability contract. Large image/video bytes are
not embedded as base64 JSON: they are content-addressed sidecars in local storage and, for protected
publication, opaque independently authenticated chunks in a static package.
OPFS stores large local bytes where supported; IndexedDB stores metadata and Blob fallback.

Other portable artifacts are intentionally separate formats: the AI Context Pack transports the
schema/instructions/brief for external creation, and `.cynario-result` carries a privacy-minimized
completion claim. Neither is Scenario source, and the raw play log never travels inside `.cynario`.

---

## ADR-007: Tailwind CSS for Styling

**Status:** ACCEPTED
**Date:** 2025-12-19

### Decision

**Tailwind CSS** (works great with Astro + Svelte)

### Rationale

- Utility-first, rapid development
- Works with any framework
- Good dark mode support
- Small production bundles (purged CSS)

---

## ADR-008: Cloudflare Pages for Hosting

**Status:** ACCEPTED
**Date:** 2025-12-19

### Decision

**Cloudflare Pages** (free tier)

### Rationale

- Free for static sites
- Global CDN
- Automatic HTTPS
- Easy GitHub integration
- Can add Workers later if needed

### Deployment amendment — 2026-09-28

The static build still targets Cloudflare Pages (`public/_headers` carries the production security
headers) and an equivalent nginx image for self-hosting. The public Pages deployment is currently
paused as of this amendment. The CI changes in PR #29 did not change the hosting decision.

---

## ADR-009: Flexible Node Model (v2)

**Status:** ACCEPTED
**Date:** 2025-12-20

### Context

Original node model was too prescriptive with 4 fixed types (start, decision, outcome, info). This limits flexibility for different use cases (presentations, games, training).

### Decision

**Hybrid model: flexible base + visual templates**

### Key Changes

```typescript
// Before (v1): Types were behavioral
type NodeType = 'start' | 'decision' | 'outcome' | 'info';

// After (v2): Types are templates (visual presets)
// - Behavior determined by: outputs array, startNodeId
// - "Terminal" = node with 0 outputs (not a type)
// - "Start" = scenario.startNodeId (not a type)
```

### New Model

- `outputs[]` replaces `choices[]` (unified output model)
- Outputs support types: `button`, `link`, `area`, `custom`
- Templates are visual hints, not behavioral constraints
- `startNodeId` on Scenario defines entry point
- `contentType` field for future Advanced mode (markdown, mdx, html)

### Rationale

- More flexible for different content types
- Presentations = nodes with single "Next" output
- Training = nodes with multiple choice outputs
- Games = nodes with any number of outputs
- Backward compatible (migration function converts v1)

### Consequences

- Slight complexity increase
- Migration needed for existing scenarios (automatic)
- UI needs to handle variable output counts

### Implementation amendment — 2026-07-24

The flexible model is shipped. The author-facing unit is **Scene** and the per-Scene Modes are
**Decision, Slides, Quiz, Video, and Custom**; legacy `basic` coerces to Decision on load. _(2026-09-28:
**Image** was added later, so there are now six Modes — see [Player Modes](./player-modes.md).)_ Mode is an
authoring projection and remains separate from the registered render pipeline. Logic, variables,
blocks, paths, and media are shared capabilities beneath every Mode. `type` remains a visual hint;
terminality comes from graph structure.

---

## ADR-010: Graph Library - Stay with Svelte Flow

**Status:** ACCEPTED
**Date:** 2025-12-20

### Context

Canvas UX has issues: nodes overlapping, canvas moving weirdly, lines through boxes. Evaluated alternatives.

### Libraries Evaluated

| Library            | Type              | Cost | Svelte Support | Verdict        |
| ------------------ | ----------------- | ---- | -------------- | -------------- |
| **@xyflow/svelte** | Node-based UI     | Free | Native         | **Keep**       |
| Svelvet            | Node-based UI     | Free | Native         | Alternative    |
| D3.js              | Data viz          | Free | Good           | Overkill       |
| sigma.js           | Graph viz (WebGL) | Free | Manual         | Read-only      |
| yFiles             | Enterprise graph  | $$$$ | Manual         | Too expensive  |
| Excalidraw/tldraw  | Whiteboard        | Free | React only     | Wrong paradigm |

### Decision

**Stay with Svelte Flow**

### Rationale

1. Purpose-built for node-based editors (exactly our use case)
2. Native Svelte 5 support
3. Custom nodes are just Svelte components
4. Built-in pan/zoom, minimap, controls
5. Issues are configuration, not library limitations

### Current Issues to Fix (configuration)

1. Nodes overlapping → Better auto-layout on add
2. Canvas moving weirdly → Check fitView and pan settings
3. Lines through boxes → Use smoothstep edges with proper routing

### Consequences

- Need to invest in configuration tuning
- May need custom edge routing component
- Community examples mostly React (adapt from React Flow)

---

## ADR-011: Multiple Connection Methods

**Status:** ACCEPTED
**Date:** 2025-12-20

### Context

Current handle (dots) UX is confusing. Can't tell which choice connects where.

### Decision

**Support three connection methods**

1. **Canvas Drag** - Drag from output pill to target node
2. **Editor Search** - Searchable dropdown in NodeEditor
3. **Plus Buttons** - Click to create/connect new node

### Implementation

- Outputs displayed as labeled pills (not dots)
- Each output shows connection state (connected/unconnected)
- Edge labels show choice text
- Many-to-one connections supported (converging paths)

### Consequences

- More complex UI implementation
- Better discoverability for users
- Supports multiple workflows

---

## Later shipped decisions (pointers)

These decisions shipped after the December 2025 ADR set. Each entry records the decision and points to
its current contract rather than restating it.

## ADR-012: Markdoc as the default markup engine

**Status:** SHIPPED (`bd92533a`, 2026-08-08)

New Scenarios default to Markdoc (`markupParser: 'markdoc'` in `src/stores/settingsStore.ts`); legacy
and remark remain selectable behind the same render seam. Since PR #30 (2026-09-28), a malformed
conditional-family Markdoc tag that would print literally withholds the whole body behind the
fail-closed notice. See [Architecture](./architecture.md) and
[Security Risks](./security-risks.md#21-xss--arbitrary-code-execution-from-an-imported-or-shared-file).

## ADR-013: Portable single-SCO SCORM 1.2 export

**Status:** SHIPPED (`617da083`, 2026-08-12)

The whole branching Scenario ships as one SCO carrying the existing Player runtime, rather than a
Scene-per-SCO or flattened export. This is a delivery capability, not an LMS. See
[Architecture: Portable SCORM 1.2 export](./architecture.md#portable-scorm-12-export).

## ADR-014: Presenter with a participant-owned runtime

**Status:** SHIPPED (`7344b5d0`, 2026-08-30; Slides adapter PR #17)

The Presenter sends intents to one same-origin participant window, which remains the sole gameplay,
Mode-state, and event authority. Presentation state lives in exact-run sidecars, never in the
Scenario. See [Presentation Event Log](./presentation-event-log.md) and
[Player Modes](./player-modes.md#presenter-reuse-and-mode-boundary).

## ADR-015: Read-only audience viewing over the collaboration transport

**Status:** SHIPPED as a trusted-group pilot (`e4d6a1ae`, PR #26, 2026-09-09)

Remote audience devices reuse the collaboration transport selection (Trystero or the relay) with a
fragment-carried invite, HKDF-derived AES-GCM keys, and host ECDSA P-256 signatures. Viewers receive
only the current view, never history or the Scenario. See
[Architecture: Audience viewing](./architecture.md#audience-viewing).

---

## Lock-In Risk Assessment

| Component                    | Lock-In Risk | Mitigation                                                                                             |
| ---------------------------- | ------------ | ------------------------------------------------------------------------------------------------------ |
| **Svelte Flow**              | Medium       | Scenario graph contract is separate from canvas rendering                                              |
| **Svelte**                   | Medium       | Core validation, crypto, logic, runtime, and formats live in TypeScript modules                        |
| **Astro**                    | Low          | Static output; portable routes/components                                                              |
| **Tailwind**                 | Low          | App-owned design tokens/components; no author CSS contract                                             |
| **Trystero/WebRTC**          | Medium       | Transport is behind collaboration modules; WebSocket relay and file/link fallbacks exist               |
| **Yjs**                      | Medium       | Optional prose-convergence path, not the Scenario data contract                                        |
| **Browser storage**          | Low–Medium   | localStorage/IndexedDB/OPFS are implementation stores; files are the portability/recovery escape hatch |
| **Data model**               | Low          | Versioned readable JSON with generated schema and migrations                                           |
| **Protected-package crypto** | Medium       | Versioned bootstrap/catalog contracts, standard primitives, static-host transport                      |

### Critical Lock-In Points

1. **Svelte Flow node/edge model** - We use their data structures extensively
   - Mitigation: ScenarioNode → Svelte Flow Node conversion layer exists
   - Can swap graph library without changing core data model

2. **Live transport** — direct WebRTC depends on signaling/NAT behavior
   - Mitigation: high-entropy derived rooms, bounded protocol modules, optional WebSocket relay,
     and snapshot/file degradation paths
   - A configured WebSocket relay replaces WebRTC for that session rather than pretending TURN is
     the only corporate-network answer

3. **Browser persistence** — OPFS/IndexedDB capabilities and quotas vary
   - Mitigation: IndexedDB Blob fallback, quota-aware errors, content hashes, and portable files

4. **Web Crypto / Ed25519 primitives** — used for encryption, derivation, hashing, and signatures
   - Risk: Low at the primitive level; protocol/version/key-custody decisions remain product risks

---

## Current contract amendment — 2026-07-24

The stack summary and refactor checklist below are retained as a December 2025 snapshot. Current
product truth is broader: five Scene Modes (six since Image was added), deterministic replay, encrypted snapshot links, desktop
live collaboration, Marketplace federation, protected media with OPFS/IndexedDB storage, AI Context
Pack, and portable results are on `main`. Marketplace distributes content; it does not provide learner identity or assignments. The
future lightweight-LMS boundary remains an optional authenticated service for those concerns.

## Current stack

The maintained per-layer stack table, with the contract each layer carries, is
[Architecture: Technology stack](./architecture.md#technology-stack). The snapshot below is historical.

## Summary: The Stack (December 2025 snapshot)

```
┌─────────────────────────────────────────────┐
│  CYNARIO TECH STACK (v2)                    │
├─────────────────────────────────────────────┤
│  Framework:    Astro                        │
│  UI:           Svelte 5 (runes)             │
│  Graph:        Svelte Flow                  │
│  Styling:      Tailwind CSS                 │
│  P2P:          Trystero (WebRTC)            │
│  Encryption:   Web Crypto API               │
│  Storage:      localStorage + export/import │
│  Hosting:      Cloudflare Pages             │
├─────────────────────────────────────────────┤
│  Schema:       v2.0 (flexible node model)   │
│  Total Cost:   $0                           │
└─────────────────────────────────────────────┘
```

## Architecture Refactor Status (Dec 2025)

### Completed

- [x] Flexible node data model (v2)
- [x] Migration from choices → outputs
- [x] Storage/store updates for new model
- [x] Auto-layout with Narrative Map policy (ELK placement/routing; Dagre fallback; supersedes the original Dagre-only implementation)

### In Progress

- [ ] Custom node visualization (output pills)
- [ ] Node search component
- [ ] NodeEditor connection UI
- [ ] Edge label rendering

### Pending

- [ ] Plus-button node creation
- [ ] Advanced mode foundation (contentType)
