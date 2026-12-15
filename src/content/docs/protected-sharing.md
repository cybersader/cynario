---
title: Share a scenario with a password
description: Protect your scenario and its media with a password, then create a link for participants.
group: Guides
order: 5
navLabel: Protected sharing
---

<figure class="sharing-flow" id="make-three-sequential-decisions" aria-label="Where the scenario goes">
  <div>
    <svg aria-hidden="true" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="13" rx="2"></rect><path d="M1 20h22M9 9h6m-6 3h4"></path></svg>
    <strong>Your device</strong><p>Cynario encrypts the scenario and media.</p>
  </div>
  <div>
    <svg aria-hidden="true" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="7" rx="2"></rect><rect x="3" y="14" width="18" height="7" rx="2"></rect><path d="M6 6.5h1m-1 11h1"></path></svg>
    <strong>Your web host</strong><p>Stores the encrypted files.</p>
  </div>
  <div>
    <svg aria-hidden="true" viewBox="0 0 24 24"><rect x="2" y="3" width="20" height="17" rx="2"></rect><path d="M2 8h20m-11 3 5 3-5 3z"></path></svg>
    <strong>Participant’s browser</strong><p>Opens the scenario with the password.</p>
  </div>
</figure>

## Create a participant link

1. <span id="publish-and-verify-the-static-directory">Open [Protect & share](/protect), select your scenario, and set the package password.</span>
2. Choose **Download protected package**. Unzip the download and upload the extracted folder to your web host. Keep `index.json` and all the files in their original locations inside the folder.
3. In **Protect & share**, paste the web address of the uploaded `index.json` into **Hosted index.json URL** and choose **Verify host**. Cynario checks the hosted package before it shows the participant link.
4. Copy the participant link and send it to your participants. Send the password through a separate channel.

**Sharing several scenarios?** One password unlocks every scenario in the package. A link to one scenario only selects which one opens first. For different audiences, create separate packages and use a different password for each.

## Hosting and security

<details class="sharing-reference">
<summary>Where can I host the files?</summary>

<p id="same-origin-storage">If you host the extracted folder on the same origin as Cynario, no cross-origin setup is needed. Use a stable HTTPS address ending in <code>index.json</code>.</p>
<p id="separate-static-origin">If you use a separate static origin, allow your Cynario app’s origin to read the files through CORS. Keep the original directory layout and serve the correct content types.</p>
<p id="3-choose-who-may-reach-the-origin">The browser requests package files with <code>credentials: 'omit'</code>. A sign-in gate that requires cookies or an authorization header can block downloads even after a participant signs in to the app. To limit who can fetch the files, use a private network, VPN or IP restriction that works without those credentials.</p>

</details>
<details class="sharing-reference">
<summary>What can the web host see?</summary>

<p id="what-infrastructure-can-learn">The scenario, catalog, covers and media are encrypted. The source hostname, object paths, client addresses, ciphertext sizes, request timing and access patterns remain visible to the hosts and proxies handling those requests.</p>

The public `index.json` includes the source ID and revision, password derivation settings and salt, the encrypted package key, the catalog path, file sizes, hashes, chunk information and signing information. It does not contain the password or an unencrypted package key. Use neutral names in URLs and limit what your hosts log and how long they keep it.

</details>
<details class="sharing-reference">
<summary>What does a participant link reveal?</summary>

<p id="1-choose-how-participants-open-content">New links put the source address and optional scenario ID after <code>#</code>. The app host receives a request for <code>/campaign</code> without that fragment. Anyone who receives the link can read it, including any tokens in the source address. The source host receives the requested path and query; a cross-origin request also reveals the app’s origin.</p>

Older `?source=` links send the source address to the app host and its access gate before Cynario can clear it. Reissue those links if the address is sensitive. Clearing the address bar requires JavaScript and cannot erase earlier logs, browser history or history sync.

A targeted link selects a scenario after the participant unlocks the package. A link to an unknown scenario stops instead of opening another one. Each separately created package gets its own random encryption key. Changing the scenario ID in a link doesn't create a new access boundary. Someone who has unlocked a package can keep a copy; changing the password later cannot recall it.

</details>
<details class="sharing-reference">
<summary>Why might I need the original link again?</summary>

<p id="reopening-a-link">Until you save a scenario, Cynario keeps a temporary reference in session storage so that you can refresh the page. Up to eight pending visits are kept for up to 15 minutes. A duplicated tab or a window opened by another tab can inherit a copy. Closing the tab normally ends its session, but restoring a browser session can bring it back.</p>

If the browser blocks storage reads, Cynario clears the address without contacting the source. Allow site storage and reopen the original link. If only writes are blocked, you can still unlock the package, but refreshing before you save requires the original link. A saved scenario uses its local source record instead.

</details>
<details class="sharing-reference">
<summary>How do I verify the publisher?</summary>

<p id="keep-the-handoff-artifacts-separate">The password unlocks the catalog. A publisher pin identifies the public key expected to sign the package. Confirm the pin with the publisher through a trusted channel. For a personal source, enter it in the advanced verification controls. A valid signature shows that the holder of that key signed the files; it does not establish a person’s name or identity.</p>

<p id="2-choose-how-the-source-is-discovered">For a managed source, an administrator can put the source address, publisher public key and <code>signature-required</code> policy in the app’s readable <code>/config.json</code>. Never include a password, root key or other unlock capability. The participant’s browser checks the signature and validates decrypted scenarios before import.</p>

<p id="common-combinations"><strong id="a-practical-default">For a workplace campaign,</strong> use a targeted link with a managed source. You can restrict access to the app through your existing corporate gate. This controls who can reach the site; a shared package password cannot identify a participant or assign them a scenario.</p>

</details>

See [Sharing & collaboration](/docs/sharing) for other ways to share and [Self-hosting](/docs/self-hosting) for deployment options.
