# Security Risks & How We've Accounted for Them

> A reader-facing map of the security risks in Cynario's tooling and
> architecture, and the layered mitigations for each.

This document answers a plain question: **"If someone sends me a scenario,
can it hurt my machine, and is my own content safe when I share it?"**

It complements [Security Analysis](./security-analysis.md) (which threat-models
the _sharing channel_) by focusing on the **content** — the untrusted scenario
file itself — and on the layers that make opening one safe. For the encryption
model see [Zero-Knowledge Sharing](./zero-knowledge-sharing.md); for the
decisions behind it see [Decisions](./decisions.md) (ADR-004, ADR-005).

Each mitigation below is tagged **Implemented** or **Planned** so the picture
stays honest.

---

## 1. Threat Model

Cynario is local-first and requires no mandatory Cynario-operated application backend. Authoring, play, validation, encryption, and decryption run in the browser. Optional static hosts and collaboration services extend distribution, so the threat model distinguishes application content from observable transport metadata.

**What we assume is hostile:**

| Source                        | Why it's untrusted                                                                                                                                  |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| An imported `.cynario` file   | Came from disk, email, chat — author and contents unverified                                                                                        |
| A scenario received over P2P  | Sent by a peer we have no reason to trust                                                                                                           |
| A scenario pasted as JSON     | Hand-crafted or machine-generated; may be malformed or hostile                                                                                      |
| A scenario from a marketplace | A federated catalog has no central gatekeeper                                                                                                       |
| Lifecycle metadata/sidecar    | Remote source status, reason, date, and replacement URL are attacker-controlled until bounded parsing and any pinned-signature verification succeed |

**The core rule:** _opening a scenario must be safe regardless of who made it._
A scenario is **data, not a program**. It must never be able to run code on the
recipient's device, read their files, reach the network, or escape into the host
application — no matter how it was authored.

**What we treat as confidential:**

Scenarios may contain sensitive material—incident-response procedures, internal escalation paths, security-posture details, tabletop content, or example PII. (See [Security Analysis](./security-analysis.md#security-posture).) The second rule is therefore scoped to protected transports: _a host or relay without the capability must not receive Scenario plaintext_. Plain public Marketplace sources are intentionally host-readable, and authorized recipient browsers can inspect or copy content after decryption.

Remote lifecycle data follows a different failure rule from executable/content integrity: it is
informational metadata, not permission to take local content away. Invalid, unreadable, or withdrawn
lifecycle may change the notice or add one confirmation before a new import; it must never disable,
delete, or rewrite a saved copy.

**What is out of scope here:** physical device access, a compromised browser or
OS, malicious browser extensions, and a recipient who deliberately leaks a
decryption URL they were given. Those are addressed (where they can be) in
[Security Analysis](./security-analysis.md), not here.

---

## 2. Risks → Mitigations

### 2.1 XSS / arbitrary code execution from an imported or shared file

**The risk.** This is the headline. A scenario is JSON, but it carries author
content (Markdown), conditional logic (an expression AST), and rich media. A
naive implementation would let any of these become a code-execution vector:
a `<script>` tag in node text, an `onerror=` attribute, a `javascript:` URL, an
`eval`-backed expression, or a media embed that runs against the app's session.
If a hostile file could do any of that, _opening_ it would compromise the
recipient — exactly the failure we refuse to allow.

We account for this in **multiple independent layers**, so that no single layer
is load-bearing:

| Layer                                  | What it does                                                                                                                                                                                                                                                                                                                                                                  | Status      |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| **Import gate**                        | `validateScenario()` walks every embedded logic AST through `validateAst()` (allow-listed operators, depth/size caps) and rejects the whole file on any disallowed node — fail closed. Wired into all import paths in `storage.ts`.                                                                                                                                           | Implemented |
| **Sandbox by construction**            | Logic runs in our own interpreter (`src/lib/logic/evaluate.ts`) — **no `eval`, no `Function`, no `with`**. Only an allow-listed set of operators exists; there are **no iteration operators**, so evaluation always terminates. Variable resolution is own-keys-only and rejects `__proto__`/`prototype`/`constructor` (prototype-pollution-safe).                            | Implemented |
| **Templating auto-escape**             | The Liquid-subset templating layer (`src/lib/templating/render.ts`) resolves tokens against a curated read-only context, applies only closed allow-list filters (authors can't define new ones), and **HTML-escapes every interpolated value** before it reaches Markdown.                                                                                                    | Implemented |
| **Output sanitization**                | All rendered content passes through `renderMarkdownSafe()` (`src/lib/sanitize.ts`): Markdown → DOMPurify with a tag/attribute allow-list. No `<script>`, no inline event handlers, no `javascript:` URLs, no `<style>`/`<form>`/`<input>` survive. This is the single chokepoint before any `{@html}`.                                                                        | Implemented |
| **Rich media in a sandboxed iframe**   | Slide/deck media renders inside a sandboxed `<iframe srcdoc>` (`src/components/SlidesView.svelte`) — boxed off from the host app, shown but not run inline against the user's session.                                                                                                                                                                                        | Implemented |
| **Fail-closed runtime**                | The player runtime (`src/lib/runtime/playerRuntime.ts`) routes **every** condition/expression through `safeEvaluate`/`cond`, which never throw — a bad or hostile AST resolves to a safe fallback (falsy / null) instead of crashing the player.                                                                                                                              | Implemented |
| **Markdoc literal-tag withholding**    | If a conditional-family Markdoc tag would print literally (invisible characters in a delimiter, unreadable `and`/`or` conditions, mis-cased or lookalike keywords, orphan or unclosed tags), `src/lib/markup/markdoc.ts` withholds the whole body behind the neutral fail-closed notice instead of showing the tag source or its gated text. Code spans and fences stay code. | Implemented |
| **Production Content-Security-Policy** | `public/_headers` (mirrored in `nginx-security-headers.conf`) sets `default-src 'self'`, hash-pinned `script-src` without script `'unsafe-inline'`, `object-src 'none'`, `frame-ancestors 'none'`, plus HSTS, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer`, and COOP.                                                                                   | Implemented |

**Why this is defense-in-depth, not redundancy.** The import gate _rejects_
unsafe logic up front. But even if a malformed AST slipped past it, the sandbox
_can't execute anything dangerous_ (no `eval`, allow-list only, always
terminates). Even if author text contained markup, the templating layer
_escapes the values_ and the sanitizer _strips the dangerous HTML_. Even if an
expression errored at play time, the runtime _fails closed_ rather than open.
Each layer assumes the previous one might have failed.

> **Accepted markup residuals: GAP 9/10 (design decision, 2026-08-10).** The
> conformance corpus deliberately keeps the disguised-conditional-keyword rows
> failing: a cross-script confusable (for example Cyrillic `і` in `іf`) and
> punctuation/unusual spacing glued into a keyword are not added to Cynario's
> accepted conditional vocabulary. The default Markdoc path refuses the ordinary
> punctuation-glued forms loudly; Legacy and remark are non-default engines. The
> corpus also keeps the confusable and NBSP cases that still affect Markdoc as an
> explicit, breaking-on-fix record rather than hiding the residual. This is an
> accepted limitation, not permission to execute more syntax: imports remain
> untrusted, output still crosses the sanitizer, and unreadable logic fails closed.
> See the GAP 9/10 comments in `src/lib/markup/engineConformance.test.ts`
> for the cases covered by the **2026-08-10** decision.

> **Markdoc literal-tag withholding (design decision, 2026-09-28).** Markdoc prints
> a tag literally, and can render the body it was meant to gate right beside it,
> whenever an opener fails to become a tag. That would leak gated text (for
> example a hidden answer) to participants. Instead, when the default Markdoc
> engine finds such a malformed conditional-family tag in prose, the participant
> sees the existing neutral fail-closed notice for the whole body: no gated text
> and no tag source. Single-line text surfaces (titles, labels, Slides text) are
> withheld per surface. A literal `{%` inside a code span or fence still renders
> as code. Authors see the problem in the Adoption panel's **Malformed tags**
> section, where **Show** highlights the offending tag. The regenerated SCORM 1.2
> runtime applies the same rule. See `src/lib/markup/markdocLiteralTagWithhold.test.ts`.

> **Production CSP.** The shipped policy names YouTube as its only third-party script and
> frame origin (`https://www.youtube.com`, `https://www.youtube-nocookie.com`),
> and embeds load only after the viewer's **Load video** consent.
> `connect-src 'self' https: wss:` is broad so federation sources, signaling, and
> relays can be reached; the encryption and import-gate layers, not CSP, protect
> that traffic. `script-src` hashes must be regenerated after any change to the
> inline scripts or the controlled Reveal runtime (run `bun run build` then
> `bun run csp:hashes`, then mirror into nginx), and `bun run test:production-csp` builds
> fresh source under these headers as the gate. CSP applies on the production
> host, not under `astro dev`.

> **Honest caveat — opaque slide iframe.** The slide iframe uses
> `sandbox="allow-scripts"` without `allow-same-origin`. Reveal and authored
> scripts can execute inside the frame, but the browser assigns the `srcdoc` an
> opaque origin so that code cannot access the parent app's origin, storage, or
> DOM. Authored deck markup remains untrusted inside that sandbox: a future
> slide-position bridge must not treat matching `event.source` alone as proof
> that a message came from Cynario rather than authored frame code. Preserve the
> opaque boundary and do not add `allow-same-origin`.

### 2.2 Malicious or oversized scenario (resource exhaustion / malformed input)

**The risk.** A file doesn't need to run code to cause harm — it can try to hang
or crash the tab with a giant graph, a deeply nested expression, or
structurally malformed fields that throw during processing.

| Mitigation                                                                                                                                                                                   | Status      |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| Structural caps in `validateScenario.ts`: `MAX_NODES_PER_SCENARIO` (5000) and `MAX_EDGES_PER_SCENARIO` (20000); oversized files are rejected.                                                | Implemented |
| AST caps in `logic/types.ts`: `MAX_DEPTH` (64) and `MAX_NODES` (2000) per expression, enforced both at validation and during evaluation.                                                     | Implemented |
| Defensive validation: `validateScenario()` treats every field as possibly-malformed (type-guards before access) and returns the full error list rather than throwing on the first bad field. | Implemented |
| No iteration in the logic language → evaluation cannot loop indefinitely; arithmetic is `NaN`/`Infinity`-safe and division-by-zero yields `0`.                                               | Implemented |
| File, federation, collaboration, and result-import paths apply bounded byte/structure checks before untrusted payloads are accepted.                                                         | Implemented |

### 2.3 Data exfiltration / confidentiality

**The risk.** Protected sharing must keep application plaintext away from hosts, relays, and observers that do not hold the capability. It cannot hide ordinary network metadata, stop an authorized recipient from copying plaintext, or make an intentionally public Marketplace source confidential.

| Mitigation                                                                                                                                                                                                                                                                                                         | Status      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------- |
| **Client-side AES-256-GCM encryption** protects snapshot links and collaboration payloads before transport. Services without the capability receive ciphertext, not Scenario plaintext.                                                                                                                            | Implemented |
| **Snapshot key and ciphertext in the URL fragment.** The fragment is omitted from HTTP requests; the receiver removes it promptly and routes decrypted JSON through the ordinary import gate. Browser history, extensions, clipboard tools, screenshots, and recipients remain in scope as capability-leak risks.  | Implemented |
| **Protected static sources.** Signed bootstrap metadata leads to Argon2id password work, a wrapped random root key, and encrypted catalog-v3 Scenario/cover/media objects. Link, password, and publisher pin are handed off separately; v1/v2 remain readable.                                                     | Implemented |
| **Public Marketplace covers.** Cover metadata is intentionally public. The URL must share the index origin; credentialless bounded fetch, redirect/origin refusal, passive-raster MIME/magic checks, SHA-256 verification, and Blob-only rendering prevent publisher URLs or active formats from reaching `<img>`. | Implemented |
| **Encrypted live collaboration.** Direct WebRTC, signaling/TURN, and an encrypted WebSocket room-relay path are available. Operators may observe IP addresses, opaque room identifiers, timing, sizes, peer counts, and traffic volume.                                                                            | Implemented |
| **Sandboxed authored behavior.** Scenario logic cannot issue arbitrary network requests, and imported/rendered content remains behind the validation and sanitization boundaries.                                                                                                                                  | Implemented |

> The residual risk is the **capability itself**: anyone who receives the complete snapshot link, protected-source password materials, or legitimate room credentials can access or forward what those materials unlock. Encryption is confidentiality, not identity, revocation, DRM, or server-enforced authorization.

### 2.4 Supply-chain / federated marketplace trust

**The risk.** A federated marketplace has no central gatekeeper — anyone can
publish a catalog, and a scenario can arrive from a source you've never vetted.
The instinct is to make a _signature_ the thing that decides whether opening is
safe. That instinct is wrong here, and getting it wrong is itself a risk.

**Our stance:** safety comes from the **sandbox and sanitizer**, not from trust.
Because opening any scenario is safe by construction (§2.1), the marketplace
does **not** depend on signing to keep users safe.

| Mechanism                                                                                                                    | Role                                  | Status      |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | ----------- |
| Import gate + sandbox + sanitizer apply identically to marketplace content (federation flows through the _one_ import gate). | **The safety guarantee**              | Implemented |
| Content hashes (SHA-256) on catalog entries and exact protected ciphertext, verified before acceptance.                      | **Integrity** (did the bytes change?) | Implemented |
| Optional Ed25519 signatures checked against separately pinned keys.                                                          | **Key-relative provenance**           | Implemented |

The critical distinction: **content hashes and signatures are integrity/provenance signals, not a safety gate.** A valid signature proves that the accepted bytes correspond to a signing key. A separately pinned key can provide publisher-key continuity, but it does not independently prove the person or organization controlling that key, authorship, approval, or safety. The sandbox protects the machine for signed and unsigned content alike.

### 2.5 Collaboration transport

**The risk.** Direct WebRTC may need signaling and TURN infrastructure, while restrictive networks may use Cynario's encrypted WebSocket room relay instead. These services must not become plaintext authorities, but they necessarily observe connection metadata.

| Mitigation                                                                                                                                                                                                  | Status                            |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| Trystero/WebRTC uses bounded signaling messages and encrypted application payloads. Signaling services can observe connection metadata but do not receive Scenario plaintext from Cynario's encrypted flow. | Implemented                       |
| Self-hosted coturn can force relayed WebRTC for hard-NAT paths; it forwards encrypted packets and can observe addresses, timing, and traffic volume.                                                        | Implemented and relay-only proven |
| The encrypted WebSocket room relay replaces WebRTC for the full session when needed. It sees opaque room identifiers, connection metadata, and ciphertext rather than Scenario plaintext.                   | Implemented                       |
| Portable snapshots and `.cynario` files remain the degradation floor when live transport is unavailable.                                                                                                    | Implemented                       |

The bounded rule for optional infrastructure is: **no application plaintext without the capability, but no promise of metadata invisibility**. Future authenticated audit or LMS services would have their own deliberately documented data boundary rather than inheriting the encrypted-relay claim.

---

## 3. Defense-in-Depth Summary

Opening and sharing a scenario passes through layered, independent controls.
A failure in any one layer is contained by the next.

```
  UNTRUSTED SCENARIO  (file / P2P / paste / marketplace)
          │
          ▼
  ┌───────────────────────────────────────────────┐
  │ 1. IMPORT GATE   validateScenario()            │
  │    structural caps + walk every logic AST      │
  │    through validateAst() → reject, fail closed │
  └───────────────────────────────────────────────┘
          │  (only allow-listed, bounded logic survives)
          ▼
  ┌───────────────────────────────────────────────┐
  │ 2. SANDBOX       logic/evaluate.ts             │
  │    no eval/Function/with, allow-list ops       │
  │    no loops (always terminates), proto-safe    │
  │    no network access                           │
  └───────────────────────────────────────────────┘
          │  (logic produces values, never code)
          ▼
  ┌───────────────────────────────────────────────┐
  │ 3. TEMPLATE + SANITIZE  render.ts → sanitize.ts│
  │    escape interpolated values, closed filter   │
  │    allow-list, DOMPurify tag/attr allow-list   │
  │    rich media in sandboxed iframe              │
  └───────────────────────────────────────────────┘
          │  (only safe HTML reaches the DOM)
          ▼
  ┌───────────────────────────────────────────────┐
  │ 4. FAIL-CLOSED RUNTIME  playerRuntime.ts       │
  │    every read via safeEvaluate → bad AST = safe│
  │    fallback, never a thrown crash              │
  └───────────────────────────────────────────────┘
          │
          ▼
        SAFELY PLAYED: no code ran, no machine touched

  Orthogonal, on the wire:
  ┌───────────────────────────────────────────────┐
  │ 5. PROTECTED TRANSPORT                          │
  │    client-side encryption, explicit capability  │
  │    infrastructure sees ciphertext + metadata    │
  └───────────────────────────────────────────────┘
```

### The layers in one sentence each

1. **Import gate** — rejects scenarios whose logic isn't provably safe to run.
2. **Sandbox** — runs the surviving logic with no way to execute code, loop, or reach the network.
3. **Template + sanitize** — escapes values and strips dangerous HTML before anything is displayed; boxes rich media off in an iframe.
4. **Fail-closed runtime** — when anything goes wrong at play time, it degrades to a safe value instead of crashing or running unexpectedly.
5. **Protected transport** — encrypts application content client-side so infrastructure without the capability receives ciphertext while ordinary network metadata remains observable.

### Status at a glance

| Layer / property                                      | Status                               |
| ----------------------------------------------------- | ------------------------------------ |
| Import gate (`validateScenario`) wired into imports   | Implemented                          |
| Sandboxed logic evaluator (no eval, allow-list, caps) | Implemented                          |
| Templating auto-escape + closed filter allow-list     | Implemented                          |
| DOMPurify sanitization (fail closed without a DOM)    | Implemented                          |
| Rich media in sandboxed iframe                        | Implemented (flag-hardening tracked) |
| Fail-closed player runtime                            | Implemented                          |
| Markdoc literal-tag withholding (fail-closed notice)  | Implemented                          |
| Production CSP and security headers                   | Implemented and browser-gated        |
| Client-side AES-256-GCM + key-in-fragment (crypto.ts) | Implemented                          |
| Bounded encrypted collaboration transport             | Implemented                          |
| Self-hosted TURN and encrypted room-relay paths       | Implemented and E2E-proven           |
| Catalog/content/ciphertext hashes (integrity)         | Implemented                          |
| Optional Ed25519 signing and pinned-key verification  | Implemented                          |

---

## Related Documents

- [Security Analysis](./security-analysis.md) — threat model for the sharing channel and privacy
- [Zero-Knowledge Sharing](./zero-knowledge-sharing.md) — the encrypt-before-upload model
- [Decisions](./decisions.md) — ADR-004 (Trystero P2P), ADR-005 (zero-knowledge encryption)
- [Architecture](./architecture.md) — system design overview
