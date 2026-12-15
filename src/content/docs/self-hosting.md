---
title: Self-hosting
description: Publish Cynario as static files or one app container, keep the source repository private if you choose, and add optional services only for a specific need.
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

A public website does **not** require a public source repository. A deployment platform can read a
private repository through scoped provider access and expose only the built site or container.
Changing repository visibility is a separate disclosure decision that requires current-tree and full
Git-history review.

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

Or run the default app container:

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
file-based; there is no central result-ingestion container.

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
per-surface dismissal and a seven-day cooldown. Copy report needs no provider or network.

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

Learner completion and score reporting stays separate: use **SCORM 1.2 export** for an LMS or
portable **`.cynario-result` files** for file-based review. Telemetry is not a learner record store.
See [Privacy](/privacy) for the public data boundary.

## Verify the real deployment

Do not stop at a green hosting dashboard. Against the final trusted HTTPS origin, verify:

- `/`, `/builder/`, and `/marketplace/` return successfully; for the nginx container, `/health` also returns successfully;
- the CSP, HSTS, framing, referrer, permissions, and opener headers are present;
- `/config.json` returns the intended public config or a real `404` when none is mounted;
- the browser console is clean and no page has horizontal overflow at desktop or `375px`;
- the deployed revision matches the reviewed commit;
- no configuration, password, private key, or unrelated service was exposed.

See [Security & trust](/security) for the runtime boundary and [Architecture](/docs/architecture/overview)
for the static-app model. The repository's Starlight operator guides contain the full production,
Docker, deployment-map, content-distribution, relay, TURN, and SSO recipes; automatic public Pages
publication is currently paused.
