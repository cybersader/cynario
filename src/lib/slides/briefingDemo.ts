/** Clearly synthetic, text-only examples shared by the public demo and authoring guidance. */
export const BRIEFING_SYNTHETIC_SURFACES = [
  `<div class="briefing-scene briefing-accent--blue">
  <p class="briefing-kicker">Synthetic practice exercise</p>
  <h1>Before the workshop opens</h1>
  <p class="briefing-lead">It is Monday, 07:40, in the Harbor training room. The first workshop starts at 08:00.</p>
  <p>Two instructors are checking the lab devices. The exercise console is ready, but <mark>training account checks are still in progress</mark>.</p>
  <p class="briefing-caption">This setting is invented for the demo, not an operational record.</p>
</div>`,
  `<div class="briefing-accent--violet">
  <h2>How the workshop gets access</h2>
  <div class="briefing-flow">
    <div class="briefing-flow-inputs">
      <p class="briefing-link">Sign-in requests</p>
      <div class="briefing-entity"><h3>Training accounts</h3></div>
      <div class="briefing-entity"><h3>Lab devices</h3></div>
    </div>
    <div class="briefing-flow-hub">
      <div class="briefing-entity"><h3>Practice directory</h3><p>Checks training identities</p></div>
    </div>
    <div class="briefing-flow-outputs">
      <p class="briefing-link">Authenticated sessions</p>
      <div class="briefing-entity"><h3>Workshop portal</h3></div>
      <div class="briefing-entity"><h3>Exercise console</h3></div>
    </div>
  </div>
  <p class="briefing-caption">Training accounts and lab devices send sign-in requests to the practice directory. The directory authenticates access to the workshop portal and exercise console.</p>
</div>`,
  `<div class="briefing-accent--blue">
  <h2>Coverage for the first session</h2>
  <dl class="briefing-facts">
    <dt>People</dt><dd>Two instructors and twelve learners.</dd>
    <dt>Devices</dt><dd>Six shared lab devices, one pair of learners per device.</dd>
    <dt>Access checked</dt><dd>The workshop portal opens on all six devices.</dd>
    <dt>Not yet checked</dt><dd><mark>Training account sign-in</mark> on the exercise console.</dd>
  </dl>
  <p class="briefing-caption">Source: the synthetic instructor setup checklist, 07:40.</p>
</div>`,
  `<div class="briefing-accent--amber">
  <h2>What the setup check recorded</h2>
  <ol class="briefing-timeline briefing-timeline--compact">
    <li><strong>07:32</strong><p>The instructor opened the workshop portal on all six devices.</p></li>
    <li><strong>07:36</strong><p>The exercise console loaded. Training account sign-in was not tested.</p></li>
    <li><strong>07:40</strong><p>The second instructor began the remaining account checks.</p></li>
  </ol>
  <aside class="briefing-callout briefing-callout--evidence">
    <strong>Evidence limit</strong>
    <p>A loaded page does not establish that a learner can sign in.</p>
  </aside>
</div>`,
] as const;

export const BRIEFING_SYNTHETIC_DECK = `---
theme: briefing-v1
---
${BRIEFING_SYNTHETIC_SURFACES[0]}

<!-- notes: Ask which setup checks are complete. Keep the learner-facing setting separate from facilitator prompts. -->

---

${BRIEFING_SYNTHETIC_SURFACES[1]}

--

${BRIEFING_SYNTHETIC_SURFACES[2]}

---

${BRIEFING_SYNTHETIC_SURFACES[3]}`;
