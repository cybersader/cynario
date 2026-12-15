---
title: 'Agent context: get oriented'
description: "The shared context that keeps people and AI agents building Cynario the same way. What this section is, who it's for, and how to use it: a curated landing into the project's working brain, not a full mirror of it."
group: Agent context
order: 1
navLabel: Get oriented
---

This is the deepest, most behind-the-scenes layer of the docs. The rest of the
site explains **what Cynario is and how to use it**. This section explains **how
Cynario is built**: the shared context that keeps every contributor, human or
AI, pulling in the same direction.

> **The idea in one line:** the same notes a person reads to get oriented are the
> notes an agent reads to stay consistent. One context, two kinds of reader.

---

## Who this is for

Two audiences, the same material:

- **People joining the project**: contributors who want the map before they
  touch the code: where things live, how decisions get recorded, what the
  conventions are.
- **AI coding agents**: the assistants that build alongside us. They read
  `CLAUDE.md`, `AGENTS.md`, and the skills under `.claude/` on every task. Those
  files are summarized here so a human can see, in plain prose, the same rules
  the agents are running on.

It is **not** for someone who just wants to build a scenario: that's the
[Guides](/docs/getting-started). This is one level under the
[Concepts](/docs/concepts/mental-model) and
[Architecture](/docs/architecture/overview): past _how the product thinks_ and
into _how the project works_.

---

## What's in here

A curated landing: the entrances, not the whole building. Four pages:

| Page                                             | What it gives you                                                                             |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| **Get oriented** (this page)                     | Why this section exists and how to read it                                                    |
| [Codebase map](/docs/agent-context/codebase-map) | The load-bearing modules and the seams between them, where to look first                      |
| [How we work](/docs/agent-context/how-we-work)   | The knowledge-base temperature gradient, and how we develop in the open without leaking infra |
| [Agent config](/docs/agent-context/agent-config) | What `CLAUDE.md`, `AGENTS.md`, and the `.claude/skills/*` are _for_: the consistency layer    |

Each page is a **map with links**, not a copy. When it points at a real file in
the repo, follow the link: the file is the source of truth; this is the
orientation.

---

## How to use it

- **New to the project?** Read this page, then the
  [Codebase map](/docs/agent-context/codebase-map), then
  [How we work](/docs/agent-context/how-we-work). Twenty minutes and you know
  where everything is and why it's arranged that way.
- **Picking up an agent's work?** Start with
  [How we work](/docs/agent-context/how-we-work): the knowledge-base gradient is
  where the reasoning trail lives, so you can continue the same direction instead
  of guessing it.
- **Wondering why an agent did something a certain way?** The answer is usually
  in [Agent config](/docs/agent-context/agent-config): the rules it follows are
  written down, not improvised.

---

## Why it's published at all

Cynario publishes a curated working context alongside its public roadmap. That publication is
deliberate rather than a promise that every repository surface or draft is public. Two axes keep it
safe by construction:

- **Machine and personal specifics are _config_, never _content_.** Hosts, IP
  addresses, and personal paths live in gitignored config; in prose we always
  write placeholders like `<host>.<tailnet>.ts.net`, `<tailnet-ip>`, and
  `<repo-root>`. An automated guard rejects any commit that smuggles a real one
  in.
- **Everything else is _content that matures_.** Nothing here is secret; raw
  work just isn't _done_. We publish what has cooled and settled and hold back
  what's still raw.

Both axes are spelled out in [How we work](/docs/agent-context/how-we-work).
The upshot: you're reading the project's actual working brain, with the
machine-specific bits swapped for placeholders.
