---
title: Sharing, collaboration & protected sources
description: How Cynario shares scenarios with encrypted links, live collaboration, files, and protected static sources, including what infrastructure can still observe.
group: Guides
order: 4
navLabel: Sharing & collaboration
---

Choose a sharing method based on who should be able to read the Scenario. For **encrypted play
links**, Cynario encrypts the content in your browser. The **decryption key stays in the URL
fragment** (`#…`), which browsers do not send in ordinary HTTP requests. Hosts and relays can still
see connection metadata.

Ordinary JSON files, ZIP exports and public Marketplace submissions do **not** have that protection.
Check them for private notes, links and personal data before you send them.

## Ways to share

### Encrypted play links

Your browser encrypts the Scenario with AES-256-GCM. The encrypted copy and its key travel together
after the `#` in the link. Anyone with the complete link can read that copy, so treat the link as a secret.

### Live collaboration

Invite trusted co-authors to edit a Scenario together. The room uses an encrypted relay when
configured, or a direct connection on deployments that use peer-to-peer sharing. Co-authors can read
and change the Scenario. Undo and redo of Scene titles sync across participants. Other edits you
undo locally can leave collaborators with different versions.

### Protected static sources

Use **Protect & share** to prepare a password-protected package for Marketplace-style distribution.
You can host it as static files or from a container without giving the host the password.

**Protect & share** emits catalog v3 packages with uploaded media and Scenario-cover metadata
encrypted until unlock. It verifies the real hosted source before a participant link is handed out.
Readers remain compatible with catalog v1/v2. See [Protected sharing routes](/docs/protected-sharing)
for the targeted-link, organization-managed, and corporate-gated deployment choices, including what the
host can still observe.

### Adding a Marketplace source

Open [Manage sources](/marketplace/sources). Under **From a URL**, paste the address of the
publisher's catalog index. Under **From a file**, choose a Marketplace JSON file the publisher
sent you. Review the source before granting trust. Its scenarios then appear in your Marketplace.
Removing the source later leaves the scenarios you already saved in **My scenarios**.

### Plain Marketplace sources and public covers

Plain sources intentionally expose listing metadata and Scenario files to their host. A verified
Scenario-owned cover is also public listing artwork. Its URL must share the index origin; Cynario
fetches it without credentials and requires bounded bytes, passive-raster MIME/file magic, and the
published SHA-256 before rendering a Blob URL. Cross-origin app/source hosting therefore needs CORS;
same-origin hosting avoids it. Readable Scenario structure remains behind the explicit spoiler reveal
and ordinary import inspection.

### Submit a public example for review

Choose **Submit a scenario** in [Marketplace](/marketplace) or [My scenarios](/scenarios). Use
fictional material only. Review the ZIP, including presenter notes and media, before sharing it.

- **GitHub:** Sign in to attach a ZIP or paste a public link. Your post and attachments are public
  immediately. On a phone, paste a public link or finish attaching the ZIP on desktop.
- **Without a GitHub account:** Choose **Send via Feedback** and paste a public link, the audience
  and the learning goal. This sends a message, not a file. On a self-hosted site, check who receives
  feedback. If sending is unavailable, **Copy report** only copies the message.

Maintainers review submissions before listing them. Accepted original content uses **CC BY 4.0**.
Credit third-party material and document permission to redistribute it under its own terms. See the
[contribution guide](https://github.com/cybersader/cynario/blob/main/CONTRIBUTING.md#marketplace-scenarios)
for details. Signing a Scenario for self-hosting does not submit it for review.

### File export

A Scenario can travel as readable JSON for review/versioning, or as `.cynario.zip` when its
content-addressed cover/media bytes must travel too. Imported files still pass through Cynario's local
import gate before they are saved or played.

For reports and signed results, see [what to share after a run](/docs/player#choose-what-to-share-after-a-run).

## What signatures establish

Catalog hashes can show that fetched bytes match the bytes a publisher declared. An Ed25519
signature can show that the holder of a particular private key signed those bytes. Neither fact, by
itself, proves the legal name or real-world identity of a person. Identity comes from how you obtained
and verified the public key.

Safety does not depend on a signature: signed and unsigned scenarios go through the same import,
logic, and rendering boundaries.

## Honest limits

- A leaked complete share link is effectively a leaked decryption key.
- Hosts and relays can see normal request, timing, IP, and connection metadata unless another layer
  hides it.
- Encryption protects content in transit and at rest on an untrusted host; it does not make a
  participant device trustworthy.
- Local or signed result files can establish integrity and key possession, not that a particular
  human completed a run fairly.

See [Security & trust](/security) for the full boundary model.
