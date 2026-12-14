# Contributing to Cynario

Cynario helps people author and play branching learning scenarios while keeping their content local
and sharing encrypted. Bug reports, documentation, tests and focused code changes are welcome at
[github.com/cybersader/cynario](https://github.com/cybersader/cynario).

## Before you start

Search existing issues first. For a substantial feature or a change to layout, interaction or
vocabulary, discuss the intended behavior in an issue before building it. Keep each pull request
focused and include a reproducible example or a regression test. Use fictional scenarios and
synthetic screenshots, never workplace incident data or personal browser storage.

The code is licensed under [Apache-2.0](./LICENSE). Contributions intentionally submitted for inclusion
are under that license unless explicitly stated otherwise. Dependencies, vendored code and fonts
retain their own licenses; see [Third-party notices](./THIRD-PARTY-NOTICES.md). The Cynario name, logo
and official marketplace are not a branding grant for derived services. Forks and self-hosted
variants should use their own name, as described in the README.

## Marketplace scenarios

Use the [Scenario review form](https://github.com/cybersader/cynario/issues/new?template=scenario_submission.yml)
for fictional exercises. Your post and attachments are public immediately. Check the ZIP, presenter
notes and links for private information first. Maintainers review submissions before listing them.

If accepted, original Scenario content is licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
Credit third-party material and document permission to redistribute it under its own terms.
Private and independently hosted scenarios keep their existing terms.

## Local development

Install [Bun](https://bun.sh), a current Node.js version supported by the project's dependencies,
and Git. Bun 1.4.5 is pinned by `packageManager` in the root `package.json`; CI reads that field, and `check:schema` fails on version drift in CI but only warns locally.
To bump Bun deliberately, change that field in one pull request, refresh the matching version tags and digests in the Dockerfiles that use Bun, and regenerate `bun.lock` with the chosen version.

From a checkout of this repository:

```sh
bun install
bun run dev
```

Open `http://localhost:4321`. Start with a new fictional Scenario or the built-in playground.
Development requires no account, deployment token, database or production credentials.

Use Bun for dependency changes and commit the reviewable text lockfile, `bun.lock`, with
`package.json`. Run `bun install --frozen-lockfile` to verify the committed dependency versions.

Useful checks, run separately:

| Command         | Purpose                                                    |
| --------------- | ---------------------------------------------------------- |
| `bun run test`  | Unit and component tests, including generator drift checks |
| `bun run lint`  | ESLint for application source                              |
| `bun run build` | Type checking, production build and publication checks     |
| `bun run help`  | Task-specific commands, including browser gates            |

Use the focused browser gates for behavior that unit tests cannot prove. Test changed Player,
sharing and presentation surfaces on phone and tablet sizes as well as desktop. Local results help
debug changes; they do not replace CI on the exact pull-request commit. See
[Testing](./docs/testing.md). Maintainers verify the release commit before deployment.

## Code conventions

- Use Svelte 5 runes (`$state`, `$derived`, `$effect`, `$props`) for new component state and props.
- Use TypeScript with strict checking. Narrow `unknown` at input boundaries; do not use `as any`.
- Use single quotes, two-space indentation and a 100-character print width. Follow Prettier and ESLint.
- Use store operations for changes that must participate in undo/redo; do not mutate stores directly.
- Read node outputs with `getNodeOutputs()`. A node's type is a visual hint; zero outputs is terminal.
- Keep validation fail-closed. Import, markup sanitization, expression evaluation, encryption,
  protected media and hostile-peer limits apply equally to trusted and untrusted catalog entries.
- Add regression tests for changed behavior. Do not weaken security checks to make a fixture pass.

## Security and privacy

Do not upload unencrypted Scenario content to third-party storage or add hidden network transfers.
Sharing uses browser-side encryption; keys belong in URL fragments, never server-visible query
parameters or logs. A complete sharing link is a bearer capability, not proof of a person's identity.
Do not commit secrets, real hostnames, personal infrastructure addresses, private paths, credentials,
production screenshots or workplace content. Use placeholders and synthetic fixtures.

Run `node scripts/check-sensitive.mjs` on tracked files and explicitly pass new files before staging.
The guard is also part of the pre-commit flow. It is a pattern check, not a complete privacy review.
Never add an exception to hide a publication finding.

Report vulnerabilities privately using our [security policy](./SECURITY.md) and
[private vulnerability reporting](https://github.com/cybersader/cynario/security/advisories/new).
Do not put exploit details, private Scenario data or credentials into a public issue.

## Pull requests and release notes

Explain what changed, why it matters and which checks passed. Include synthetic before/after images
for visual changes and note any checks you did not run. Do not publish private project notes as PR
context.

User-visible changes must update `src/lib/whatsNew.ts`. For changes with no visible application effect,
explain the distinction in the PR and include a justified `No-visible-change:` commit trailer,
for example:

```text
No-visible-change: contributor documentation and local development tooling only
```

A marker is not a substitute for documenting a real behavior change. Maintainers handle deployment
and release after exact-commit CI and review; opening a PR does not authorize a production deployment.

## Dependency notices and source snapshots

After a dependency or asset change, run `node scripts/generate-third-party-notices.mjs`, inspect its
review flags and commit the updated notices. `node scripts/generate-third-party-notices.mjs --check`
checks reproducibility against the installed dependency tree. Keep upstream copyright and license
text with redistributed code, fonts and other assets, including in source snapshots.

If you publish docs from a private fork, set `CYNARIO_PRIVATE_REPOSITORY` to its `owner/repo` so
publication checks flag issue and edit links that readers cannot open. On GitHub Actions, the
checks default to `GITHUB_REPOSITORY`.
