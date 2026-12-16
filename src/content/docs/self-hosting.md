---
title: Self-hosting
description: Build Cynario from public source, serve static files or run one app container, and configure optional services.
group: Guides
order: 6
navLabel: Self-hosting
---

Cynario's Builder and Player are a **static browser application**. There is no required application
backend, account database, or result service.

## The default deployment

- **Static host or CDN: zero runtime containers.** Run the production build and publish only `dist/`.
  Your provider must apply Cynario's security headers and route behavior.
- **Dockerfile platform or your own server: one app container.** The repository's Dockerfile serves the
  same static build through nginx on container port `80`; `/health` is the health endpoint.
- **Additional services are optional.** Add an SSO proxy only when access must require sign-in. Add a
  room relay, signaling tracker, or TURN server only for a collaboration/network requirement you can
  name.

Cynario's [source code](https://github.com/cybersader/cynario) is public. You can deploy your own
build from a private repository. Give the deployment platform access only to what it needs and
publish only the built site or container.

## Build or run it locally

Clone the public repository and build from a revision you have reviewed:

```bash
git clone https://github.com/cybersader/cynario.git
cd cynario
bun install --frozen-lockfile
bun run dev      # local development server
bun run build    # production build → dist/
bun run preview  # preview the production build
```

Or build the app container from the same checkout. If you use a prebuilt image instead, verify its
published tag and digest separately. The version on cynar.io does not establish which container
images are available.

```bash
docker compose up -d --build
```

The Compose default exposes the app at `http://localhost:8080`. For a public deployment, attach a
trusted TLS domain through your hosting platform or reverse proxy; do not expose a second unmanaged
application port.

## Production platform settings

For a Dockerfile platform such as Dokploy, use the same provider-neutral shape:

```text
Build type: Dockerfile
Build context: .
Dockerfile: Dockerfile
Container port: 80
Health path: /health
Environment variables: none
Config mount: none for the default app
```

Keep provider credentials, application identifiers, hostnames, certificate paths, and private route
topology in the deployment platform, not in Git or public documentation.

## Configuration and optional services

A missing `/config.json` is normal. If you mount one, the browser can read it, so it is not a
server-side secret store. Use it for organization defaults, pinned content sources, public publisher
keys, and collaboration endpoints; never place private signing keys or protected-source passwords in
it.

Public Marketplace sources and protected packages are static files, not application services. They
can share the app origin or live on another correctly configured static origin. The
[Protected sharing routes](/docs/protected-sharing) guide compares same-origin and separate storage,
organization-managed discovery, and corporate-gated reachability. Portable result review remains
file-based; there is no central result-ingestion container. The built-in examples work without a
remote official catalog. The remote official source is off by default. You can enable it or pin
sources for your deployment.

## Telemetry, diagnostics, and feedback (off by default)

Self-hosted Cynario makes **zero outbound telemetry requests** when `/config.json` is absent or
omits `telemetry`. Builder, Player, Presenter and shared links do not send analytics by default.
There is no required telemetry service, build-time analytics key or automatic session recording.
The same-origin request for `/config.json` and normal app assets still occurs; an absent config
returning `404` is expected. Features you explicitly use, such as live collaboration, external
videos or remote catalogs, have their own network traffic.

To verify the default on your deployment:

1. Use a clean browser profile without extensions, open DevTools **Network**, and enable
   **Preserve log** before reloading the app.
2. Confirm `/config.json` is absent or contains no `telemetry` field. Open Builder, Player and
   Presenter with a local demo scenario, without joining a live room or loading remote media.
3. Inspect **All** requests, including Fetch/XHR, scripts, WebSockets and beacons. Expect app
   assets and the same-origin configuration lookup, with no analytics, error-reporting, feedback
   or replay requests. Inspect unexpected requests and their initiators before using sensitive data.

Organizations using Cynario as a learning environment can configure their own optional integrations
through runtime `/config.json`. The independent `telemetry` channels are:

| Channel    | Optional providers and purpose                                                                                                                                   |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `usage`    | `posthog`, `umami`, `plausible` or `webhook` for limited usage events.                                                                                           |
| `feedback` | `posthog`, `umami`, `web3forms`, `formspree` or `webhook` for submitted feedback. Separate `feedbackUrl`, `issueUrl` and `jamUrl` fields provide external links. |
| `replay`   | `posthog`, `umami-recorder` or `rrweb-local` eligibility seam only. No recorder is implemented. States are `disabled` or `eligible`, never recording.            |
| `errors`   | `sentry-envelope` for Bugsink, GlitchTip or Sentry, or `posthog` for diagnostic reports.                                                                         |

Use the telemetry section of `cynario.config.example.json` as the configuration reference for
provider fields. Set `"issueUrl": null` in `telemetry` to hide public GitHub issue links; configure
an internal destination instead when appropriate. `/config.json` is public to every browser, so
never put provider admin tokens, private API keys or other server-side credentials in it.

PostHog error reporting uses `telemetry.usage.key` as its public ingest key and the configured
`errors.endpoint`. Umami feedback can use `feedback.key` as its website ID when no
`usage.siteId` is configured. All channels also accept provider `none`.

Background `trackUsage` requires local opt-in and respects Global Privacy Control (GPC).
Explicit Send feedback, Send diagnostics and rating submissions authorize only that action;
they work when configured without background opt-in, including under GPC. Micro prompts
appear only with `feedback.microPrompts: true`, background opt-in and no GPC; they remember
per-surface dismissal and a seven-day cooldown. **Copy report** needs no provider or network.
It does not deliver a message. **Send via Feedback** for Marketplace review uses your configured
feedback destination, which may be internal to your organization.

Endpoint configuration does not itself grant permission to send a diagnostic report.
The dialog previews the exact JSON: app version, build commit, route template, browser/OS family,
viewport class, deployment kind and bounded allowlisted event entries. Reports exclude scenario
content, titles, variables and URLs. Free-text feedback and optional reply email are separate;
remind users not to paste private material. Replay eligibility requires separate consent and a
non-sensitive-scenario warning, and respects GPC. It does not capture the DOM, load a recorder
or inject scripts. An external `jamUrl` link is a separate service, not this inert replay seam.

The operator owns endpoint access, retention and privacy notices. Your hosting CSP must permit
only the endpoints you intend to use; a same-origin intake can forward to your service without
opening the browser policy broadly. Configuring telemetry does not change security headers for you.

Learner completion and score reporting are separate from telemetry. Use portable
**`.cynario-result` files** for [file-based review](/docs/player#choose-what-to-share-after-a-run)
or **SCORM 1.2 export** for eligible Scenarios. The export check can block unsupported external
dependencies and missing or oversized media. Test the package in your learning platform before
assigning it. See [Privacy](/privacy) for the public data boundary.

## Verify the real deployment

Do not stop at a green hosting dashboard. Against the final trusted HTTPS origin, verify:

- `/`, `/builder/`, and `/marketplace/` return successfully; for the nginx container, `/health` also returns successfully;
- the CSP, HSTS, framing, referrer, permissions, and opener headers are present;
- `/config.json` returns the intended public config or a real `404` when none is mounted;
- the browser console is clean and no page has horizontal overflow at desktop or `375px`;
- the deployed revision matches the reviewed commit;
- no configuration, password, private key, or unrelated service was exposed.

See [Security & trust](/security) for the runtime boundary and [Architecture](/docs/architecture/overview)
for the static-app model. The [operator guides in the repository](https://github.com/cybersader/cynario/tree/main/docs-site/src/content/docs/guides)
cover production deployment, Docker, content distribution, relay, TURN and SSO setup.
