# Scenarios — Library & Use-Case Knowledge

Two halves, one purpose: make great branching scenarios easy to build and easy to get.

```
scenarios/
├── library/        # PLAYABLE — finished .cynario files, download & run
└── use-cases/      # BUILDABLE — domain knowledge for authoring scenarios
    └── incident-response/   # first stake in the ground
```

## The two halves

**`library/`** — finished, importable scenarios. Each entry is a `.cynario`
file (plus a short README: audience, duration, learning goals). This is the
seed of what may become the Cynario marketplace — but it starts as plain
files in git, which already gives versioning, contributions via PR, and
zero-infrastructure distribution.

**`use-cases/<domain>/`** — the knowledge layer: what makes a _good_
scenario in a given domain. Structured as agent context — an AI (or human)
authoring a scenario loads the domain folder and gets frameworks,
terminology, design patterns, real examples, and injects/branching
inspiration. Domain-agnostic by design: incident response is first, but the
same shape fits safety training, onboarding, pure interactive fiction,
anything.

## Per-domain shape (convention)

```
use-cases/<domain>/
├── README.md          # domain index: what's here, how to use it as context
├── concepts/          # frameworks, terminology, theory (e.g. BC vs IR vs DR)
├── design-patterns/   # how to structure scenarios in this domain
├── examples/          # real exercise material, timelines, injects
└── templates/         # starting points for new scenarios
```

## Raw imports

Review bulk imports outside this tree. Promote only the material selected for publication.

## Publishing (later)

This tree is plain markdown + JSON in git — the existing Starlight docs
site can render it (browsable wiki), and "edit this page on GitHub" gives
community contribution without any CMS. Decide on fancier publishing only
if that proves insufficient.
