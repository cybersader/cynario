---
title: Player
description: 'How a scenario plays: the narrative interface, choices and branching, what carries between Scenes, and how a run can be undone, replayed, and shared.'
group: Guides
order: 3
navLabel: Player
---

The **[Player](/player)** is the clean, narrative side of Cynario. It takes a scenario you (or
someone else) built and plays it from the start Scene to one of its endings.

## What playing looks like

- You read a **Scene**: its title, body, and media.
- You make a **choice**: clicking a path moves you to the next Scene.
- The run keeps a **score, facts, and history** as you go, when the scenario uses them.
- You arrive at an **ending** (success, failure, or neutral) based on the path you took and the
  state you accumulated.

## Move through slides

In the standalone Player, use the arrow keys to move horizontally or vertically through a deck.
Space advances; Shift+Space goes back. When you return to an earlier slide, its text is already
revealed. On a phone, use the controls at the bottom of the screen. To take a branching choice,
select its button rather than advancing the slide.

## Present and review a run

Open a scenario in **[My scenarios](/scenarios)** and choose **Present**. Show the participant
window to the group and keep your notes in the Presenter window. For a trusted group, the read-only
Audience pilot can share supported Slides and Decision views on participants' devices. The
facilitator controls navigation. Late joiners can look back only at views their device received.

If you use the facilitation assistant, review the disclosure before you acknowledge it and choose
**Prepare & copy**. The copied context can include future Scenes, presenter notes and submitted
answers. Cynario saves a prepared record locally. You decide whether to paste the context into an
outside service.

Choose **Review this run** to see the recorded Scenes and choices. Some older runs lack the detail
to redraw every view. Find earlier saved runs in the Scenario's **Run history** on this device.

## Choose what to share after a run

Cynario creates these files on your device. Downloading a file does not send it to anyone.

- **Presented run:** In Review, check the audience setting before exporting a **Readable report**
  (print or PDF), **Run data** (JSON) or a **Spreadsheet** (CSV). JSON and CSV can include typed
  answers. **Full facilitator** can also include private notes and material the group never saw.
- **Evidence bundle:** This raw export always includes notes and answers, regardless of the audience
  setting. It asks for confirmation first. Markdown downloads are available in **Recovery**.
- **Solo run:** with local history enabled, recording starts at the first choice. For a recorded
  run, **Download a copy** offers a report, JSON or CSV that can include your answers. When
  available, **Save results → Download result file** creates a separate signed `.cynario-result` file without typed
  answers. It can still reveal your route, outcome and score.

## What carries between Scenes

A scenario can remember things as you play: a score, a flag, a list of what you've collected. The
endings can resolve from that accumulated state, not just your last click. The author-facing model
for this is the three effect families (**Memory**, **Content**, and **Context**) covered in
[Logic, when, if, do](/docs/concepts/logic).

## Undo, replay, and share

Because Cynario records the **Playthrough log** (the sequence of what happened) rather than a
snapshot of the screen, a run can be:

- **Undone**: step back to a previous choice and try a different path.
- **Replayed**: the engine uses the recorded choices and random rolls to rebuild the run.
- **Shared for review**: choose a report or result file based on what the recipient needs to see.

Why this works is the subject of [State & the truth model](/docs/concepts/state-and-truth).

## Sharing a scenario to play

Scenarios can travel through encrypted links, live sessions, protected static sources, or files. A
host or relay may carry ciphertext and connection metadata, while the link-fragment key stays with
participants. See [Sharing & collaboration](/docs/sharing).
