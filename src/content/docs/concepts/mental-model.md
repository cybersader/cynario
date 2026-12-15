---
title: The mental model
description: Follow one choice from the Builder map to the participant’s screen, then see how Cynario remembers the route they took.
group: Concepts
order: 1
navLabel: The mental model
---

<span id="1-a-scenario-is-a-graph-of-scenes" class="model-anchor"></span>

## How a scenario works

Each **Scene** is a screen the participant sees. A **path** connects one Scene to the next. The whole map, including the routes a participant might never take, is the **Scenario**.

<figure class="model-graph">
  <figcaption>Scenario: the whole map</figcaption>
  <div class="model-map" role="img" aria-label="Scenario map. Starting Scene: The Notice. The path for Isolate the segment leads to the ending Scene Contained. The path for Notify leadership first leads to the ending Scene Spread Continues.">
    <div class="model-node model-node--entry">
      <div class="model-node__head"><small>Starting Scene</small><b>The Notice</b></div>
      <div class="model-node__body">Three servers show a ransom note. What do you do first?</div>
      <div class="model-node__choices"><span>Isolate the segment</span><span>Notify leadership first</span></div>
    </div>
    <div class="model-wires" aria-hidden="true">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none"><path d="M0 50 H46 Q50 50 50 48 V27 Q50 25 54 25 H100 M46 50 Q50 50 50 52 V73 Q50 75 54 75 H100" fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>
      <span>Path</span>
    </div>
    <div class="model-node model-node--upper"><div class="model-node__head"><small>Ending Scene</small><b>Contained</b></div><div class="model-node__body">The other servers stay online.</div></div>
    <div class="model-node model-node--lower"><div class="model-node__head"><small>Ending Scene</small><b>Spread Continues</b></div><div class="model-node__body">Another server shows the note.</div></div>
  </div>
</figure>

<figure class="model-capture">
  <figcaption>The same scenario in the Builder. <a href="/guide-images/first-branch.png">View full size</a></figcaption>
  <img src="/guide-images/first-branch.png" width="1282" height="632" alt="Builder canvas with The Notice on the left. Its two choices connect to Contained at the top right and Spread Continues at the bottom right." />
</figure>

In the Player, the participant starts at **The Notice**: “Three servers show a ransom note. What do you do first?” Choosing **Isolate the segment** takes them to **Contained**. Choosing **Notify leadership first** takes them to **Spread Continues**. Both Scenes end the run because neither has an outgoing path.

<span id="2-every-scene-is-built-on-the-scene-source" class="model-anchor"></span>
<span id="3-modes-are-abstractions-over-the-same-scene-source" class="model-anchor"></span>

## Inside a Scene

**The Notice** poses a question and offers two choices. To build a Scene like this, choose **Decision** mode. To brief participants across several slides instead, choose **Slides**. A **Mode** determines which editing tools you see and how the Player presents the Scene. Both work with the same **Scene source**.

Suppose you wanted **Contained** to show a score. Three parts of its source would work together:

<dl class="model-rows">
  <dt>Markup</dt><dd>Holds the words and layout. You could add a line that says “Your score:” below “The other servers stay online.”</dd>
  <dt>Binding</dt><dd>Reads the current score into that line. If the score is 5, the participant sees “Your score: 5.”</dd>
  <dt>Logic</dt><dd>Changes the score when something happens. Reading the score on screen never adds points.</dd>
</dl>

<details class="model-detail"><summary>What changes in Custom mode?</summary>

Decision, Slides, Quiz, Video and Image offer editing tools for particular kinds of Scenes. **Custom** exposes the underlying Markup, Bindings and Logic Blocks directly. Opening the **Source view** (“Edit as code”) lets you work on the same Scene without losing its source. See [the Scene source](/docs/concepts/interactive-page) and [how Scenes render](/docs/concepts/scene-rendering).

</details>

<span id="4-logic-is-when--if--do" class="model-anchor"></span>
<span id="5-three-effect-families-memory--content--context" class="model-anchor"></span>

## Give a choice a rule

The map above shows where each choice leads. To extend this example, suppose you want to award five points for isolating the segment **only if** the participant has already identified the affected servers. You could add this rule:

<dl class="model-rows model-rule">
  <dt>When</dt><dd>The participant chooses <strong>Isolate the segment</strong>.</dd>
  <dt>If</dt><dd>The run remembers that the affected servers have been identified.</dd>
  <dt>Do</dt><dd>Add five points to the score.</dd>
</dl>

**When** names the trigger. **If** is an optional condition. Here it controls the points; the path to **Contained** still exists either way. **Do** names the effect. Each effect changes one of three things:

- **Memory** is what the run remembers, such as the five points added to a score.
- **Content** is what appears on screen. A separate effect could reveal a debrief note.
- **Context** is where the participant is. Going to **Contained** changes the current Scene.

<details class="model-detail"><summary>What else can a rule respond to?</summary>

A rule can run on a click, on arrival at a Scene, or on departure. An automatic rule checks its condition at an interaction boundary. A gate (“if” or “while”) allows or blocks an action without firing a rule itself. Conditions can compare numbers, combine facts or check lists and ranges. See [triggers, conditions and effects](/docs/concepts/logic).

</details>

<span id="6-the-playthrough-log-is-the-truth-memorycontentcontext-are-views" class="model-anchor"></span>

## Replay one run

Two people can start at **The Notice** and reach different endings. The **Playthrough log** records what actually happened for one participant, in order. For someone who took the upper path, the sequence would read like this:

<ol class="model-trace">
  <li><strong>Arrived at</strong> The Notice</li>
  <li><strong>Chose</strong> Isolate the segment</li>
  <li><strong>Reached</strong> Contained</li>
</ol>

On replay, Cynario follows the recorded choice back to **Contained**. Stepping back before the choice returns the participant to **The Notice**, where the other path is still available. If you share a run, its record tells the recipient which path was taken.

<details class="model-detail"><summary>What does Cynario rebuild from the log?</summary>

The log is the source of truth. Memory reflects the facts accumulated during the run. Cynario uses those facts and the sequence of events to reconstruct Content and Context, so it doesn’t need a saved copy of each screen. If a Scenario uses a random roll, replay uses the recorded result. See [state and the truth model](/docs/concepts/state-and-truth).

</details>

<span id="7-reuse-lives-in-the-workspace-library" class="model-anchor"></span>

## Reuse a rule in another Scene

If several decisions award points in the same way, make the scoring rule a **Logic Block** in the **Workspace Library** in Explorer. Place it in each Scene and fill in its inputs: one decision could award five points, another ten. Both placements link to the same definition.

The Library can also hold a **Component**, such as a debrief note with its own reveal rule, or a **Blueprint**, a preset you fill in to build something like a scored decision. Grouping items on the canvas only organizes their appearance. To reuse them, make a Library definition.

<details class="model-detail"><summary>How do linked placements change?</summary>

Edit the definition to update its linked instances. Override an input for one placement, or detach it to edit independently. The Library also lets you find usages, swap definitions and push a local change back to the definition. See [reuse and the Workspace Library](/docs/concepts/reuse-and-library).

</details>

<span id="the-picture-all-at-once" class="model-anchor"></span>

## Where to go next

[Build your first branch](/docs/getting-started) to connect two Scenes yourself. For the names you’ll see in the Builder and Player, use the [concept glossary](/docs/concepts/glossary).
