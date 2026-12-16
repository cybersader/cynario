---
title: 'Agent config: the consistency layer'
description: 'How we use a project brief, a portable reference and optional local playbooks to keep development conventions consistent.'
group: Agent context
order: 4
navLabel: Agent config
---

Cynario's [public source repository](https://github.com/cybersader/cynario) is licensed under
Apache-2.0. Start with the [contributor guide](https://github.com/cybersader/cynario/blob/main/CONTRIBUTING.md)
for setup, code conventions and checks.

We use a shared brief, a portable map and task-specific playbooks to keep our development tools
consistent. The paths below describe our local setup. These optional files are not part of the
public checkout, and you don't need them to build or contribute to Cynario.

---

## `CLAUDE.md`: the project brief

The entry point an agent reads first. It's the standing context for working in
this repo: what Cynario is, the tech stack, the strict rules (no AI attribution
anywhere; encryption is mandatory for sharing), the data model and node types,
file-naming and styling conventions, the knowledge-base gradient, and the index
of which skills and agents exist.

Think of it as the **onboarding doc an agent re-reads every session**. When a
convention changes, it changes here, and every agent picks it up on the next
task.

Local configuration path: `CLAUDE.md`

---

## `AGENTS.md`: the portable map

A condensed, tool-agnostic version of the same knowledge: structured as a
**"where to look" map**: which file to open for a given task, the conventions
that deviate from framework defaults (Svelte 5 runes only, path aliases, 100-char
line width), the project's anti-patterns and gotchas, and the security
non-negotiables.

It exists so the guidance isn't locked to one assistant. `CLAUDE.md` is the
detailed brief; `AGENTS.md` is the portable quick-reference any agent runtime can
load.

Local configuration path: `AGENTS.md`

---

## `.claude/skills/*`: auto-loading playbooks

Skills are **task-scoped playbooks** that load automatically when the work
matches them, so an agent gets the right conventions exactly when it needs them:
without front-loading everything into one giant prompt. Each is a folder under
`.claude/skills/` with a `SKILL.md`.

| Skill                   | Loads when you're working on…                          |
| ----------------------- | ------------------------------------------------------ |
| `scenario-conventions`  | Scenario JSON, the schema, validation, nodes/edges     |
| `svelte-flow-patterns`  | The graph editor: custom nodes, edges, handles         |
| `store-patterns`        | State management, stores, undo/redo, the operation log |
| `p2p-sharing`           | Trystero, WebRTC, encrypted share links                |
| `astro-svelte-patterns` | Astro pages, client directives, routing                |
| `testing-workflow`      | Testing, debugging, logs, guiding manual tests         |
| `dev-workflow`          | Build, lint/format, Docker, the dev server             |
| `knowledge-curator`     | Creating or moving `knowledge-base/` content           |

Local configuration path: `.claude/skills/`

---

## `.claude/agents/*`: explicit specialists

Where skills auto-load, **agents are invoked on purpose** for a focused job. The
team uses one:

- **`scenario-architect`**: designs complex interactive training scenarios
  (phishing simulations, tabletop exercises, branching decision trees), structuring
  the narrative, decision points, and outcome paths.

Local configuration path: `.claude/agents/scenario-architect.md`

---

## How they fit together

```
CLAUDE.md      ─ the standing brief (read every session)
AGENTS.md      ─ the portable "where to look" map
skills/*       ─ auto-loaded when the task matches
agents/*       ─ invoked on purpose for a focused job
```

For more on how we review changes and keep sensitive information out of the repository,
see [How we work](/docs/agent-context/how-we-work).
