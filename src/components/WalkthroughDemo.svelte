<script lang="ts">
  /*
   * WalkthroughDemo — the homepage feature-tour walkthrough (v4), as a LIVE
   * inline animation (not a rendered video). A single deterministic timeline
   * driven by a `t` clock (seconds) advanced by requestAnimationFrame. Because
   * every element's opacity/transform is a pure function of `t`, the timeline is
   * perfectly reproducible, seekable, and loops cleanly by resetting t→0.
   *
   * Why live and not a video file (owner direction 2026-07-09): a click-to-play
   * <video> "kind of sucks"; the Linear/Stripe scroll-demo pattern reads better.
   * It's THEME-AWARE live (token-driven — light + dark both), starts on
   * scroll-into-view, needs no controls chrome, and honours
   * prefers-reduced-motion by freezing on the final composed frame.
   *
   * v5 — the owner's storyboard (a FEATURE TOUR, in his order, ~60s). Order
   * updated 2026-07-09: the decision example is the HOOK now (shown right after
   * the logo), the logo is a brisk ~2s stinger, and org-training zooms out to a
   * facilitator results card:
   *   0. THE REAL LOGO (brisk ~2s STINGER) — the actual public/logo.svg (a blue
   *      open book holding a white 3-node/2-edge share-graph glyph). Its real
   *      path data is inlined below and animated snappily: the book vessel
   *      fades/scales in, the real node-graph glyph DRAWS itself
   *      (stroke-dashoffset over the real path) and settles to its solid fill
   *      with a pulsing accent glow, then the "Cynario" wordmark slides in. No
   *      redrawn approximation — LOGO_BOOK_BODY / LOGO_BOOK_FRAME / LOGO_GRAPH
   *      are the three real fill paths, verbatim, split into animatable groups.
   *   a. The decision example (THE HOOK) — nodes in → a choice types → the wire
   *      draws to the success/failure outcomes.
   *   b. Builder anatomy — a slide-title heading; the builder mockup appears and
   *      a soft glow sweeps through each layout area WITH its name labeled
   *      (Explorer, Canvas, Scene editor, Inspector).
   *   c. Center feature titles pop — "Make interactive videos" now carries the
   *      REAL interactive-video demo AS its visual (owner 2026-07-09): a video
   *      plays (abstract content), PAUSES, then an interactive region draws on
   *      it — held long enough to read as the feature, not a flourish. Then
   *      "Make slides" (a deck fanning out). The old standalone video-scene beat
   *      is gone; this is the one place the video demonstration lives.
   *      After slides, a presenter advances the scene on both screens. Their
   *      private notes appear only beside the presenter view.
   *   d. Explore the marketplace: a grid of scenario cards staggering in.
   *   e. "Organizational training" — a play-through finishing on a hero SCORE
   *      counting up, THEN zooming out to a facilitator "Session results" card
   *      (a team's collected runs — deliberately not a leaderboard: no accounts,
   *      ranks, or avatars).
   *   f. Closing card (honesty microcopy removed at owner direction — "no
   *      functionality — the real builder is one click away."
   *
   * Pixel-faithfulness: the mock UI reuses the real design tokens (rgb(var(--…)))
   * — the builder's dot-grid canvas + UnifiedNode cards (colored header + icon +
   * body, rounded border-2), the airy Scene editor's title/mode-bar + Paths row,
   * and the player's content card / choices strip / outcome banner. The accent
   * logo keeps its own blue (13 150 233 = #0d96e9) via --wt-logo-blue, so the real
   * mark stays faithful in every app theme (the theme accent is no longer that blue).
   *
   * All sizing is in container-query units (cqw) off the stage, so it scales
   * identically from ~375px mobile to desktop with zero media queries.
   */
  import { onMount } from 'svelte';

  // ---- the REAL logo path data (verbatim from public/logo.svg) -----------
  // Three fill paths, each one continuous subpath = three animatable groups.
  const LOGO_BOOK_BODY =
    'M505.163 290.915C507.734 286.753 512.415 281.003 515.435 276.822C522.69 266.67 530.03 256.58 537.455 246.552C544.92 236.455 552.317 225.869 560.007 215.959C561.743 213.721 564.389 212.786 567.1 211.981C587.504 205.924 608.205 200.398 628.675 194.626C665.531 183.937 702.452 173.47 739.435 163.227L783.632 150.558C792.837 147.934 803.609 144.099 813.043 143.417C835.402 141.8 854.056 159.873 854.484 182.047C854.719 194.231 854.557 206.538 854.556 218.778L854.544 290.053L854.604 503.751L854.638 648.305L854.686 693.77C854.704 709.408 857.335 726.469 846.055 738.733C835.187 748.789 825.09 750.101 811.099 753.907C798.944 757.224 786.769 760.466 774.575 763.635L664.404 792.888L622.953 803.857C602.916 809.046 580.048 813.574 563.91 827.261C558.923 831.492 554.656 836.673 550.134 841.403C541.504 850.462 530.254 856.591 517.963 858.93C489.262 864.392 468.3 853.757 450.551 832.513C437.971 817.456 414.777 810.865 396.362 805.634L361.764 795.819L242.317 762.185C227.43 758.011 193.481 750.468 182.504 742.885C175.69 738.177 171.29 730.725 169.94 722.558C168.762 715.43 169.366 707.515 169.359 700.268L169.365 661.402L169.371 526.626L169.402 296.217L169.425 222.372C169.394 208.892 168.89 194.887 169.5 181.473C170.423 161.159 184.752 146.7 204.303 143.649C215.481 142.033 232.818 148.611 243.862 152.006L288.232 165.44L383.802 194.627C397.871 198.886 433.776 209.084 447.797 214.675C449.264 215.26 467.798 240.889 470.363 244.373L505.163 290.915Z';
  const LOGO_GRAPH =
    'M614.325 317.677C639.256 316.693 665.039 318.092 690.043 317.516C694.321 317.417 702.851 317.819 706.301 320.55C709.397 322.97 711.366 326.552 711.75 330.463C712.284 335.647 712.062 343.534 712.064 348.869L712.054 380.249L712.036 403.012C712.037 407.188 712.272 412.259 711.769 416.367C709.861 431.925 691.883 429.043 680.802 428.968L655.319 428.999L630.294 429.049C623.316 429.059 611.014 430.046 605.376 425.272C599.853 420.596 600.421 412.793 600.353 406.126C584.531 414.031 567.476 423.753 551.599 432.098L402.097 511.411L402.031 524.495C449.282 548.98 496.09 574.917 543.16 599.738C561.091 609.194 582.332 621.567 600.132 630.032C600.28 625.198 599.994 619.63 602.251 615.208C604.123 611.542 607.37 609.708 611.222 608.554C619.494 606.077 662.45 607.525 673.264 607.547C680.998 607.563 689.223 606.836 696.885 607.508C699.773 607.761 702.65 608.341 705.166 609.847C708.497 611.84 710.665 615.506 711.468 619.233C713.042 626.535 712.009 648.439 712.009 656.914L712.001 686.835C711.993 700.917 715.24 714.98 698.089 718.364C697.646 718.394 697.203 718.423 696.76 718.452C671.454 718.585 646.134 718.525 620.829 718.515C614.843 718.513 609.328 718.398 604.778 713.927C602.923 712.138 601.627 709.848 601.047 707.337C599.93 702.663 600.378 692.4 600.391 687.191L600.433 657.573C594.823 653.768 583.161 647.81 576.667 644.281L528.859 618.735L401.982 550.76C402.033 556.797 402.652 563.136 398.549 568.169C392.192 575.968 377.98 573.974 368.374 573.94L337.229 573.853C326.676 573.838 315.229 574.21 304.709 573.73C302.199 573.616 297.734 571.963 295.947 570.147C291.858 565.989 290.769 562.617 290.735 557.023C290.632 539.918 290.633 523.036 290.644 505.915C291.086 495.881 289.879 484.976 291.121 475.038C292.398 464.82 303.139 462.496 311.335 462.473C327.663 462.59 343.992 462.606 360.32 462.522C363.72 462.512 367.418 462.373 370.77 462.495C379.837 462.824 391.192 460.692 398.226 467.785C402.712 472.308 401.969 479.527 401.901 485.258C414.728 479.072 430.635 469.953 443.579 463.059L524.562 420.17L572.279 394.968C578.773 391.582 595.139 383.517 600.495 379.715L600.463 347.738C600.451 334.375 597.713 321.128 614.325 317.677Z';
  const LOGO_BOOK_FRAME =
    'M899.171 208.328C913.969 220.549 919.45 232.478 921.44 251.685L921.476 586.706L921.489 692.939L921.545 726.202C921.555 732.356 921.802 740.885 921.216 746.842C919.134 768.024 907.897 786.751 889.8 798.065C876.504 806.377 854.862 810.53 839.263 814.722C821.637 819.536 803.98 824.242 786.295 828.837L656.421 863.062L627.436 870.615C623.519 871.625 613.339 874.087 609.958 875.729C606.429 877.442 599.042 887.613 595.807 890.843C592.824 893.822 590.457 896.052 587.085 898.821C560.765 920.812 526.748 931.373 492.601 928.152C460.821 924.918 428.808 909.261 407.94 884.774C405.288 881.662 400.847 876.049 397.066 874.72C389.908 872.203 382.375 870.273 375.06 868.19L331.508 855.865L194.797 817.545L165.178 809.329C145.385 803.878 131.612 800.123 118.011 783.226C109.586 772.897 104.34 760.345 102.91 747.093C102.078 739.655 102.455 726.338 102.461 718.487L102.501 666.581L102.466 497.159L102.458 327.624L102.455 277.7C102.451 268.885 102.078 255.504 103.008 247.236C104.694 232.148 112.346 218.362 124.258 208.95C125.13 210.458 124.863 232.684 124.864 236.391L124.841 323.867L124.792 732.836C124.86 744.247 124.753 749.272 129.346 759.827C138.594 781.081 158.098 784.003 178.43 789.653L216.692 800.283C264.83 813.562 312.898 827.089 360.896 840.865C369.612 843.34 378.343 845.763 387.087 848.134C394.129 850.075 402.139 851.888 408.553 855.294C417.401 859.992 421.88 868.023 428.896 874.874C449.66 895.432 477.864 906.705 507.078 906.123C534.453 905.71 560.581 894.604 579.875 875.179C585.929 869.028 591.422 860.663 598.813 856.278C604.851 852.696 614.844 850.569 621.888 848.732L782.297 806.501C800.149 801.879 817.971 797.143 835.763 792.295C848.834 788.849 864.778 785.582 876.747 779.69C888.274 774.016 897.648 759.087 898.915 746.486C899.654 739.131 899.402 730.578 899.375 722.995L899.364 688.756L899.398 567.403L899.356 335.784C899.353 293.915 900.029 249.982 899.171 208.328Z';

  // ---- timeline (seconds) ------------------------------------------------
  const B = {
    // logo is a brisk ~2s STINGER now (owner 2026-07-09), not a title sequence
    logo: [0, 2.0],
    // decision is the HOOK — shown right after the logo (owner 2026-07-09)
    decision: [2.0, 11.5],
    anatomy: [11.5, 21.5],
    // features now carries the REAL interactive-video demo (play→pause→region)
    // as the "Make interactive videos" visual, so it's a longer beat — the
    // standalone video beat was folded in here (owner 2026-07-09)
    features: [21.5, 33.5],
    live: [33.5, 41.5],
    market: [41.5, 49.0],
    // training now runs the scored play-through AND zooms out to a facilitator
    // "Session results" card (owner 2026-07-09), so it's a longer beat
    training: [49.0, 60.5],
    close: [60.5, 64.0],
  } as const;
  const DUR = B.close[1];
  const LOOP_PAUSE = 1.8; // hold the close card before looping

  let t = $state(0);
  let reduced = $state(false);
  let stageEl: HTMLDivElement;
  let raf = 0;
  let clockStart = 0;
  let running = false;

  // ---- easing helpers ----------------------------------------------------
  const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const smooth = (x: number) => {
    const c = clamp(x);
    return c * c * (3 - 2 * c);
  };
  const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
  // raw local progress 0..1 across [s,e]
  const raw = (s: number, e: number) => clamp((t - s) / (e - s));
  // eased local progress 0..1 across [s,e]
  const seg = (s: number, e: number) => smooth((t - s) / (e - s));
  // beat opacity with fade-in/out edges (a soft cut between beats)
  const beat = (s: number, e: number, fi = 0.35, fo = 0.35) =>
    clamp(Math.min((t - s) / fi, (e - t) / fo, 1));
  // subtle motivated push-in for a beat's content
  const push = (s: number, e: number) => lerp(1, 1.03, raw(s, e));
  // gentle sine pulse 0..1
  const pulse = (hz: number) => 0.5 + 0.5 * Math.sin(t * hz);

  // ---- slide title (top band, cross-fades per beat) ----------------------
  const TITLES = [
    // order follows the storyboard: decision (the hook) precedes anatomy
    { text: 'Building a branching scenario', s: B.decision[0] + 0.3, e: B.decision[1] },
    { text: 'Anatomy of the builder', s: B.anatomy[0] + 0.3, e: B.anatomy[1] },
    // feature beat carries two titles in sequence; "Make interactive videos" now
    // holds long enough for its play→pause→region demo to read (owner 2026-07-09)
    { text: 'Make interactive videos', s: 22.0, e: 28.6 },
    { text: 'Make slides', s: 28.6, e: B.features[1] },
    { text: 'Run it live with a group', s: B.live[0] + 0.3, e: B.live[1] },
    { text: 'Explore the marketplace', s: B.market[0] + 0.3, e: B.market[1] },
    { text: 'Organizational training', s: B.training[0] + 0.3, e: B.training[1] },
  ];
  const activeTitle = $derived(
    TITLES.map((c) => ({ ...c, o: beat(c.s, c.e, 0.4, 0.4) })).reduce(
      (best, c) => (c.o > best.o ? c : best),
      { text: '', o: 0, s: 0, e: 0 }
    )
  );

  // ---- typed choice text (decision beat) --------------------------------
  const CHOICE_TEXT = 'Verify out-of-band';
  const typed = $derived(CHOICE_TEXT.slice(0, Math.round(raw(5.6, 7.8) * CHOICE_TEXT.length)));

  // ---- decision: the "Verify" choice CLICK (must read unmistakably) -------
  // Self-contained drivers so any seeked frame is exact: one press dip (0→1→0),
  // one ping ramp (0→1). The accent fill SNAPS at the press bottom, a cursor dot
  // presses onto the pill and pings an expanding ring — all inside the beat.
  const clickPress = $derived(Math.sin(clamp((t - 10.0) / 0.5) * Math.PI));
  const clickPingP = $derived(clamp((t - 10.15) / 0.6));
  const chosen = $derived(t >= 10.25);
  const cursorIn = $derived(seg(9.4, 9.95));
  const cursorOn = $derived(beat(9.3, 11.0, 0.4, 0.3));

  // ---- builder anatomy: layout areas (% of the builder frame) ------------
  const RG = {
    explorer: { l: 1.5, t: 3, w: 20, h: 94 },
    canvas: { l: 23.5, t: 3, w: 47, h: 94 },
    editor: { l: 72, t: 3, w: 26.5, h: 53 },
    preview: { l: 72, t: 59, w: 26.5, h: 38 },
  };
  const HILITES = [
    { k: 'explorer', name: 'Explorer', s: 13.3, e: 15.2 },
    { k: 'canvas', name: 'Canvas', s: 15.2, e: 17.1 },
    { k: 'editor', name: 'Scene editor', s: 17.1, e: 19.0 },
    { k: 'preview', name: 'Inspector', s: 19.0, e: 20.9 },
  ] as const;

  // ---- marketplace cards -------------------------------------------------
  const MARKET = [
    { title: 'Phishing Response', tag: 'Security', color: '#3b82f6' },
    { title: 'Ransomware Tabletop', tag: 'Tabletop', color: '#ef4444' },
    { title: 'SOC Analyst Onboarding', tag: 'Training', color: '#22c55e' },
    { title: 'Insider Threat Drill', tag: 'Security', color: '#a855f7' },
    { title: 'Cloud Breach Response', tag: 'Incident', color: '#06b6d4' },
    { title: 'Exec Crisis Comms', tag: 'Leadership', color: '#f59e0b' },
  ];

  // ---- training: score count-up -----------------------------------------
  const trainingSeg = (s: number, e: number) => seg(B.training[0] + s, B.training[0] + e);
  const score = $derived(Math.round(lerp(0, 92, trainingSeg(4.1, 6.1))));
  const liveAdvanced = $derived(t >= B.live[0] + 4.6);
  const livePressed = $derived(seg(B.live[0] + 3.6, B.live[0] + 4.1));

  // ---- training: zoom-out facilitator "Session results" card ------------
  // Deliberately NOT a leaderboard (no accounts/ranks/avatars) — a facilitator
  // collecting a team's runs. Grades reuse the demo's outcome vocabulary.
  const RESULTS = [
    { name: 'Priya S.', verdict: 'Textbook response', score: 96, color: '#22c55e' },
    { name: 'Marcus L.', verdict: 'Contained', score: 81, color: '#f59e0b' },
    { name: 'Wei C.', verdict: 'Contained', score: 74, color: '#f59e0b' },
    { name: 'Dana R.', verdict: 'Close call', score: 62, color: '#ef4444' },
  ];

  // ---- interactive-video demo (in the features beat): playhead + freeze ---
  const vProg = $derived(raw(22.3, 24.9)); // 0→1 during play, then holds (freeze)

  // ---- icons (heroicon-style, matches the real node headers) ------------
  const IC = {
    mail: 'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM3 7l9 6 9-6',
    check: 'M20 6 9 17l-5-5',
    x: 'M18 6 6 18M6 6l12 12',
    video:
      'M15 10l4.55-2.28A1 1 0 0 1 21 8.62v6.76a1 1 0 0 1-1.45.9L15 14M4 6h9a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z',
  };

  // ---- render loop -------------------------------------------------------
  function frame(now: number) {
    if (!clockStart) clockStart = now;
    const e = (now - clockStart) / 1000;
    if (e <= DUR) t = e;
    else if (e <= DUR + LOOP_PAUSE) t = DUR;
    else {
      clockStart = now;
      t = 0;
    }
    raf = requestAnimationFrame(frame);
  }
  function start() {
    if (running || reduced) return;
    running = true;
    clockStart = 0;
    raf = requestAnimationFrame(frame);
  }
  function stop() {
    running = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  onMount(() => {
    reduced =
      typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      // freeze on the final composed frame (the closing card). Land on the close
      // card's opacity PLATEAU, not t=DUR — at exactly DUR the close beat is on
      // its own fade-out edge (opacity 0), which would freeze on a blank stage.
      t = DUR - 0.4;
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const en of entries) {
          if (en.isIntersecting) start();
          else stop();
        }
      },
      { threshold: 0.35 }
    );
    io.observe(stageEl);
    return () => {
      io.disconnect();
      stop();
    };
  });
</script>

<!--
  The stage is a 16:9 container-query context. Everything inside sizes in cqw
  (1cqw = 1% of stage width), so the whole composition scales as one unit.
-->
<div
  bind:this={stageEl}
  class="wt-stage"
  role="img"
  aria-label="Animated feature tour: build a branching decision, explore the builder, make interactive videos and slides, then lead a live session. The group follows each choice on their own screens while presenter notes stay private. The tour ends with marketplace examples and scored training."
>
  <!-- ============================ BEAT: THE REAL LOGO ================ -->
  <div class="wt-layer wt-center" style="opacity:{beat(B.logo[0], B.logo[1], 0.2, 0.4)}">
    <div class="wt-logo-row" style="transform:scale({push(B.logo[0], B.logo[1])})">
      <div
        class="wt-logo-mark"
        style="opacity:{seg(0.05, 0.3)};
               transform:scale({lerp(0.72, 1, seg(0.05, 0.35))});
               filter:drop-shadow(0 0 {lerp(
          0.4,
          3.2,
          pulse(3.4)
        )}cqw rgb(var(--wt-logo-blue-rgb) / {lerp(0.2, 0.55, pulse(3.4))}))"
      >
        <svg viewBox="0 0 1024 1024" class="wt-logo-svg" aria-hidden="true">
          <!-- the real blue book vessel (frame + body) -->
          <path d={LOGO_BOOK_FRAME} fill="var(--wt-logo-blue)" opacity={seg(0.05, 0.3)} />
          <path d={LOGO_BOOK_BODY} fill="var(--wt-logo-blue)" opacity={seg(0.12, 0.35)} />
          <!-- the real node-graph glyph DRAWS itself (stroke), then settles to fill -->
          <path
            d={LOGO_GRAPH}
            fill="none"
            stroke="#fff"
            stroke-width="16"
            stroke-linecap="round"
            stroke-linejoin="round"
            pathLength="1"
            stroke-dasharray="1"
            stroke-dashoffset={1 - seg(0.3, 0.9)}
            opacity={1 - seg(0.9, 1.05)}
          />
          <path d={LOGO_GRAPH} fill="#fff" opacity={seg(0.85, 1.05)} />
        </svg>
      </div>
      <span
        class="wt-wordmark"
        style="opacity:{seg(1.0, 1.6)};
               transform:translateX({lerp(-2.5, 0, seg(1.0, 1.65))}cqw)">Cynario</span
      >
    </div>
  </div>

  <!-- ============================ BEAT a: BUILDER ANATOMY ============ -->
  <div class="wt-layer" style="opacity:{beat(B.anatomy[0], B.anatomy[1])}">
    <div class="wt-builder" style="opacity:{seg(11.7, 12.6)}; transform:scale({push(11.7, 21.5)})">
      <!-- Explorer -->
      <div
        class="wt-panel"
        style="left:{RG.explorer.l}%;top:{RG.explorer.t}%;width:{RG.explorer.w}%;height:{RG.explorer
          .h}%"
      >
        <div class="wt-panel-head">Explorer</div>
        <div class="wt-scene-list" data-wt-scenes-rail>
          <span class="wt-scene-row wt-scene-row-selected" data-wt-scene-row>
            <span class="wt-scene-dot wt-scene-dot-start" aria-hidden="true"></span>
            <span class="wt-scene-title" data-wt-scene-title>Suspicious email</span>
          </span>
          <span class="wt-scene-row" data-wt-scene-row>
            <span class="wt-scene-dot wt-scene-dot-success" aria-hidden="true"></span>
            <span class="wt-scene-title" data-wt-scene-title>Reported</span>
          </span>
          <span class="wt-scene-row" data-wt-scene-row>
            <span class="wt-scene-dot wt-scene-dot-failure" aria-hidden="true"></span>
            <span class="wt-scene-title" data-wt-scene-title>Funds wired</span>
          </span>
        </div>
      </div>
      <!-- Canvas -->
      <div
        class="wt-panel wt-panel-canvas"
        style="left:{RG.canvas.l}%;top:{RG.canvas.t}%;width:{RG.canvas.w}%;height:{RG.canvas.h}%"
      >
        <svg
          class="wt-mini-edges"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          fill="none"
          stroke="rgb(var(--border-strong))"
          stroke-width="1.25"
        >
          <path d="M34 50 C49 50 51 26 66 26" />
          <path d="M34 50 C49 50 51 74 66 74" />
        </svg>
        <div
          class="wt-mini-node"
          style="left:6%;top:39%;background:rgb(var(--graph-decision))"
          aria-hidden="true"
        ></div>
        <div
          class="wt-mini-node"
          style="left:66%;top:15%;background:rgb(var(--graph-success))"
          aria-hidden="true"
        ></div>
        <div
          class="wt-mini-node"
          style="left:66%;top:63%;background:rgb(var(--graph-failure))"
          aria-hidden="true"
        ></div>
      </div>
      <!-- Scene editor -->
      <div
        class="wt-panel"
        style="left:{RG.editor.l}%;top:{RG.editor.t}%;width:{RG.editor.w}%;height:{RG.editor.h}%"
      >
        <div class="wt-panel-head">Scene editor <span class="wt-panel-mode">Decision</span></div>
        <div class="wt-lines">
          <span class="wt-line" style="width:86%"></span>
          <span class="wt-line" style="width:70%"></span>
          <span class="wt-line" style="width:78%"></span>
          <span class="wt-line wt-line-accent" style="width:54%"></span>
        </div>
      </div>
      <!-- Inspector -->
      <div
        class="wt-panel"
        style="left:{RG.preview.l}%;top:{RG.preview.t}%;width:{RG.preview.w}%;height:{RG.preview
          .h}%"
      >
        <div class="wt-panel-head">
          <span class="wt-tab wt-tab-on">Preview</span>
          <span class="wt-tab">Paths</span>
          <span class="wt-tab">Bindings</span>
        </div>
        <div class="wt-preview-mini">
          <span class="wt-line" style="width:74%"></span>
          <span class="wt-chip-mini"></span>
          <span class="wt-chip-mini" style="width:40%"></span>
        </div>
      </div>

      <!-- glow sweep + labels -->
      {#each HILITES as h}
        {@const g = RG[h.k as keyof typeof RG]}
        {@const o = beat(h.s, h.e, 0.4, 0.45)}
        <div
          class="wt-hilite"
          style="left:{g.l}%;top:{g.t}%;width:{g.w}%;height:{g.h}%;opacity:{o}"
        ></div>
        <div
          class="wt-hilabel"
          style="left:{g.l + g.w / 2}%;top:{g.t +
            g.h / 2}%;opacity:{o};transform:translate(-50%,-50%) scale({lerp(
            0.92,
            1,
            beat(h.s, h.e, 0.4, 0.45)
          )})"
        >
          {h.name}
        </div>
      {/each}
    </div>
  </div>

  <!-- ============================ BEAT b: DECISION EXAMPLE =========== -->
  <div class="wt-layer wt-grid" style="opacity:{beat(B.decision[0], B.decision[1])}">
    <div class="wt-body">
      <div class="wt-canvas" style="transform:scale({push(B.decision[0], B.decision[1])})">
        <!-- edges draw in after nodes land, then the accent choice wire -->
        <svg class="wt-edges" viewBox="0 0 1280 720" preserveAspectRatio="xMidYMid meet">
          <path
            d="M410 320 C 615 320, 615 175, 820 175"
            fill="none"
            stroke="rgb(var(--accent))"
            stroke-width="5"
            pathLength="1"
            stroke-dasharray="1"
            stroke-dashoffset={1 - seg(8.4, 10.2)}
          />
          <path
            d="M410 320 C 615 320, 615 465, 820 465"
            fill="none"
            stroke="rgb(var(--border-strong))"
            stroke-width="4"
            pathLength="1"
            stroke-dasharray="1"
            stroke-dashoffset={1 - seg(8.8, 10.6)}
          />
        </svg>

        <!-- decision node with two choice pills; the first choice types itself -->
        <div
          class="wt-node"
          style="left:6%;top:24%;width:33%;border-color:#3b82f6;opacity:{seg(
            2.3,
            2.8
          )};transform:scale({lerp(0.85, 1, seg(2.3, 2.8))})"
        >
          <div class="wt-node-head" style="background:#3b82f6">
            <svg viewBox="0 0 24 24" class="wt-node-ic" data-wt-email-icon aria-hidden="true">
              <path
                d={IC.mail}
                fill="none"
                stroke="#fff"
                stroke-width="2.4"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
            <span class="wt-node-title">Suspicious email</span>
          </div>
          <div class="wt-node-body">A finance email asks you to wire $48,000 today.</div>
          <div class="wt-pills">
            <div
              class="wt-pill wt-pill-choice"
              style="opacity:{seg(5.2, 5.8)};transform:scale({1 -
                0.05 * clickPress});border-color:{chosen
                ? 'rgb(var(--accent))'
                : 'rgb(var(--border))'};background:{chosen
                ? 'rgb(var(--accent))'
                : 'rgb(var(--surface))'};color:{chosen
                ? 'rgb(var(--accent-fg))'
                : 'rgb(var(--fg))'}"
            >
              {typed}<span
                class="wt-caret"
                style="opacity:{typed.length < CHOICE_TEXT.length && t > 5.6
                  ? 0.5 + 0.5 * Math.sin(t * 10)
                  : 0}">|</span
              >
              <!-- cursor dot presses onto the choice and pings a ring: the click read -->
              <span
                class="wt-cursor"
                style="opacity:{cursorOn};transform:translate({lerp(2.4, 0, cursorIn)}cqw, {lerp(
                  -2.4,
                  0,
                  cursorIn
                )}cqw) scale({1 - 0.4 * clickPress})"
              >
                <span
                  class="wt-cursor-ring"
                  style="opacity:{Math.sin(
                    clickPingP * Math.PI
                  )};transform:translate(-50%, -50%) scale({lerp(0.3, 2.0, clickPingP)})"
                ></span>
              </span>
            </div>
            <div class="wt-pill wt-pill-dim" style="opacity:{seg(5.6, 6.2)}">
              Approve the transfer
            </div>
          </div>
        </div>

        <!-- success + failure outcome nodes -->
        {@render nodeCard(
          64.1,
          15.3,
          '#22c55e',
          IC.check,
          'Reported',
          'You caught it. Nice work.',
          'success',
          seg(6.4, 7.4),
          lerp(0.85, 1, seg(6.4, 7.4))
        )}
        {@render nodeCard(
          64.1,
          56.4,
          '#ef4444',
          IC.x,
          'Funds wired',
          'The money is gone. A hard lesson.',
          'failure',
          seg(7.6, 8.6),
          lerp(0.85, 1, seg(7.6, 8.6))
        )}
      </div>
    </div>
  </div>

  <!-- ============================ BEAT c: FEATURE TITLES ============= -->
  <div class="wt-layer" style="opacity:{beat(B.features[0], B.features[1])}">
    <div class="wt-body">
      <!-- "Make interactive videos" (title in the top band) — THE REAL DEMO now
           (owner 2026-07-09): a video plays, PAUSES, then an interactive region
           draws on it, held below the title long enough to read as the feature -->
      <div class="wt-fill" style="opacity:{beat(21.8, 28.8, 0.4, 0.6)}">
        <div class="wt-vscene" style="transform:scale({lerp(0.9, 1, seg(21.8, 22.5))})">
          <!-- abstract video content that plays, then freezes -->
          <div class="wt-vstage">
            <div class="wt-vcontent" style="transform:translateX({lerp(0, -12, vProg)}cqw)">
              <span class="wt-vshape" style="left:12%;top:24%;background:#3b82f6"></span>
              <span
                class="wt-vshape"
                style="left:46%;top:52%;background:#06b6d4;width:9cqw;height:9cqw"
              ></span>
              <span class="wt-vshape" style="left:74%;top:30%;background:#a855f7;border-radius:50%"
              ></span>
            </div>
            <!-- pause overlay -->
            <div class="wt-vpause" style="opacity:{seg(24.9, 25.4)}">
              <span></span><span></span>
            </div>
            <!-- region draws on the paused frame -->
            <svg class="wt-vregion-svg" viewBox="0 0 300 169" preserveAspectRatio="none">
              <rect
                x="150"
                y="34"
                width="120"
                height="70"
                rx="6"
                fill="rgb(var(--accent) / 0.12)"
                stroke="rgb(var(--accent))"
                stroke-width="3"
                pathLength="1"
                stroke-dasharray="1"
                stroke-dashoffset={1 - seg(25.6, 27.0)}
              />
            </svg>
            <div class="wt-vregion-label" style="opacity:{seg(27.0, 27.6)}">Next Scene →</div>
            <!-- playhead -->
            <div class="wt-vbar"><span style="width:{lerp(3, 62, vProg)}%"></span></div>
          </div>
        </div>
      </div>
      <!-- "Make slides" (title in the top band) — a deck fanning out -->
      <div class="wt-fill" style="opacity:{beat(28.7, B.features[1], 0.4, 0.35)}">
        <div class="wt-feature-visual">
          <div class="wt-deck">
            <div
              class="wt-slide"
              style="transform:rotate({lerp(0, -11, seg(29.0, 29.8))}deg) translateX({lerp(
                0,
                -6,
                seg(29.0, 29.8)
              )}cqw)"
            >
              <div class="wt-slide-content">
                <span class="wt-slide-bar" style="width:64%"></span>
                <span class="wt-slide-bar" style="width:88%"></span>
                <span class="wt-slide-bar" style="width:52%"></span>
              </div>
            </div>
            <div class="wt-slide" style="transform:rotate({lerp(0, -1, seg(29.2, 30.0))}deg)">
              <div class="wt-slide-content">
                <span class="wt-slide-bar" style="width:74%"></span>
                <span class="wt-slide-bar" style="width:58%"></span>
                <span class="wt-slide-bar" style="width:80%"></span>
              </div>
            </div>
            <div
              class="wt-slide wt-slide-front"
              style="transform:rotate({lerp(0, 10, seg(29.4, 30.2))}deg) translateX({lerp(
                0,
                6,
                seg(29.4, 30.2)
              )}cqw)"
            >
              <div class="wt-slide-content">
                <span class="wt-slide-titlebar"></span>
                <div class="wt-slide-diagram">
                  <span class="wt-slide-circle"></span>
                  <span class="wt-slide-rect"></span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>

  <!-- Live session: the presenter chooses for the group. -->
  <div class="wt-layer" style="opacity:{beat(...B.live)}">
    <div class="wt-body wt-live">
      <div class="wt-console">
        <div class="wt-live-head">Presenter</div>
        {@render sharedScene()}
        <div
          class="wt-live-action"
          style="transform:scale({liveAdvanced ? 1 : 1 - 0.05 * livePressed})"
        >
          {liveAdvanced ? 'Shared with group ✓' : 'Verify the request →'}
        </div>
        <div class="wt-note">
          <strong>Private notes</strong>
          {liveAdvanced ? 'Discuss the warning signs.' : 'Ask who could confirm the email.'}
        </div>
      </div>
      <div class="wt-audience" style="opacity:{seg(B.live[0] + 0.6, B.live[0] + 1.2)}">
        <div class="wt-phone">
          <div class="wt-speaker"></div>
          {@render sharedScene()}
        </div>
        <strong>Audience phone</strong>
      </div>
    </div>
  </div>

  <!-- ============================ BEAT d: MARKETPLACE ================ -->
  <div class="wt-layer" style="opacity:{beat(B.market[0], B.market[1])}">
    <div class="wt-market">
      {#each MARKET as card, i}
        {@const s = B.market[0] + 0.8 + i * 0.28}
        <div
          class="wt-mcard"
          style="opacity:{seg(s, s + 0.7)};transform:translateY({lerp(
            3,
            0,
            seg(s, s + 0.7)
          )}cqw) scale({lerp(0.94, 1, seg(s, s + 0.7))})"
        >
          <div class="wt-mcard-thumb" style="background:{card.color}">
            <span class="wt-mcard-tag">{card.tag}</span>
          </div>
          <div class="wt-mcard-body">
            <span class="wt-mcard-title">{card.title}</span>
            <span class="wt-mcard-meta">
              <span class="wt-mcard-dot" style="background:{card.color}"></span>Play now
            </span>
          </div>
        </div>
      {/each}
    </div>
  </div>

  <!-- ============================ BEAT e: ORG TRAINING (play-through) = -->
  <div class="wt-layer" style="opacity:{beat(B.training[0], B.training[1])}">
    <div class="wt-body">
      <!-- the scored play-through — then it zooms/scales out (owner 2026-07-09) -->
      <div
        class="wt-player"
        style="opacity:{1 - trainingSeg(6.5, 7.5)};transform:scale({push(
          B.training[0],
          B.training[1]
        ) * lerp(1, 0.86, trainingSeg(6.5, 7.5))})"
      >
        <div class="wt-player-head">
          <span class="wt-player-badge">Decision</span>
          <div class="wt-progress">
            <span style="width:{lerp(45, 100, raw(B.training[0] + 0.5, B.training[0] + 6.5))}%"
            ></span>
          </div>
        </div>
        <div class="wt-player-body">
          <p>You verified the request and stopped the wire.</p>
        </div>
        <div class="wt-player-foot">
          <div class="wt-outcome" style="opacity:{trainingSeg(2.1, 3.1)}">
            <p class="wt-outcome-title">Great catch ✓</p>
            <!-- the SCORE is the payoff of this beat — hero-number treatment -->
            <div class="wt-score">
              <span class="wt-score-num">{score}</span><span class="wt-score-max">/ 100</span>
            </div>
          </div>
        </div>
      </div>

      <!-- zoom-out reveal: the facilitator's "Session results" card — a team's
           runs collected (NOT a leaderboard: no accounts, ranks, or avatars) -->
      <div
        class="wt-results"
        style="opacity:{trainingSeg(6.9, 7.9)};transform:translate(-50%, -50%) scale({lerp(
          0.9,
          1,
          trainingSeg(6.9, 7.9)
        )})"
      >
        <div class="wt-results-head">Session results</div>
        {#each RESULTS as r, i}
          {@const rs = B.training[0] + 7.5 + i * 0.3}
          <div
            class="wt-results-row"
            style="opacity:{seg(rs, rs + 0.6)};transform:translateY({lerp(
              1.5,
              0,
              seg(rs, rs + 0.6)
            )}cqw)"
          >
            <span class="wt-results-name">{r.name}</span>
            <span class="wt-results-verdict"
              ><span class="wt-results-dot" style="background:{r.color}"></span>{r.verdict}</span
            >
            <span class="wt-results-score" style="color:{r.color}">{r.score}</span>
          </div>
        {/each}
      </div>
    </div>
  </div>

  <!-- ============================ BEAT f: CLOSING CARD =============== -->
  <div class="wt-layer wt-center" style="opacity:{beat(B.close[0], B.close[1], 0.45, 0.2)}">
    <div class="wt-close">
      <div class="wt-logo-mark wt-logo-mark-sm">
        <svg viewBox="0 0 1024 1024" class="wt-logo-svg" aria-hidden="true">
          <path d={LOGO_BOOK_FRAME} fill="var(--wt-logo-blue)" />
          <path d={LOGO_BOOK_BODY} fill="var(--wt-logo-blue)" />
          <path d={LOGO_GRAPH} fill="#fff" />
        </svg>
      </div>
      <p class="wt-close-title">Build scenarios people can play through</p>
      <p class="wt-close-url">cynar.io</p>
    </div>
  </div>

  <!-- slide-title band (house token; cross-fades per beat) -->
  {#if activeTitle.o > 0.01}
    <div class="wt-title" style="opacity:{activeTitle.o}">
      <span class="wt-title-kicker"></span>{activeTitle.text}
    </div>
  {/if}
</div>

{#snippet sharedScene()}
  <div class="wt-live-scene" class:wt-live-outcome={liveAdvanced}>
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d={liveAdvanced ? IC.check : IC.mail} />
    </svg>
    <strong>{liveAdvanced ? 'Transfer stopped' : 'Suspicious email'}</strong>
  </div>
{/snippet}

<!-- reusable node card (matches UnifiedNode: colored header + icon + body) -->
{#snippet nodeCard(
  left: number,
  top: number,
  color: string,
  icon: string,
  title: string,
  body: string,
  badge: string,
  op: number,
  scale: number
)}
  <div
    class="wt-node"
    style="left:{left}%;top:{top}%;border-color:{color};opacity:{op};transform:scale({scale})"
  >
    <div class="wt-node-head" style="background:{color}">
      <svg viewBox="0 0 24 24" class="wt-node-ic"
        ><path
          d={icon}
          fill="none"
          stroke="#fff"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        /></svg
      >
      <span class="wt-node-title">{title}</span>
      {#if badge}<span class="wt-node-badge">{badge}</span>{/if}
    </div>
    <div class="wt-node-body">{body}</div>
  </div>
{/snippet}

<style>
  .wt-stage {
    position: relative;
    width: 100%;
    aspect-ratio: 16 / 9;
    overflow: hidden;
    background: rgb(var(--canvas));
    container-type: inline-size;
  }
  /* 16:9 height fallback that does NOT rely on `aspect-ratio`. Every layer is
     position:absolute, so the stage has no in-flow content; on iOS Safari a
     query container (container-type: inline-size) with `aspect-ratio` but no
     in-flow children collapses to block-size:0 — the whole tour renders blank
     and the IntersectionObserver (threshold on a 0-height box) never starts it.
     This in-flow ::before spacer reserves the 56.25% block-size pre-hydration
     and in every engine; where `aspect-ratio` DOES apply the two agree exactly,
     so desktop is unchanged. */
  .wt-stage::before {
    content: '';
    display: block;
    padding-top: 56.25%;
  }
  .wt-layer {
    position: absolute;
    inset: 0;
  }
  .wt-center {
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .wt-grid {
    /* px-capped dot radius so the grid stays subtle at any container width
       (cqw radii inflate the dots on wide screens); spacing clamped too */
    background-image: radial-gradient(rgb(var(--fg) / 0.13) 1.1px, transparent 1.4px);
    background-size: clamp(16px, 2.6cqw, 22px) clamp(16px, 2.6cqw, 22px);
    background-position: -6px -6px;
  }

  /* ---- the real logo ---- */
  .wt-logo-row {
    display: flex;
    align-items: center;
    gap: 3cqw;
  }
  .wt-logo-mark {
    /* The logo keeps its own blue (public/logo.svg) in every app theme; the
       theme accent is no longer the logo color. */
    --wt-logo-blue-rgb: 13 150 233;
    --wt-logo-blue: rgb(var(--wt-logo-blue-rgb));
    width: 24cqw;
    height: 24cqw;
  }
  .wt-logo-mark-sm {
    width: 15cqw;
    height: 15cqw;
    margin: 0 auto 2cqw;
    filter: drop-shadow(0 0 3cqw rgb(var(--wt-logo-blue-rgb) / 0.35));
  }
  .wt-logo-svg {
    width: 100%;
    height: 100%;
    display: block;
  }
  .wt-wordmark {
    font-size: 12cqw;
    font-weight: 800;
    letter-spacing: -0.02em;
    color: rgb(var(--fg));
  }

  /* ---- builder anatomy ---- */
  .wt-builder {
    position: absolute;
    left: 4cqw;
    right: 4cqw;
    top: 11cqw;
    bottom: 3cqw;
  }
  /* consistent content region: below the reserved title zone, so a beat's title
     never overlaps the content it introduces */
  .wt-body {
    position: absolute;
    left: 0;
    right: 0;
    top: 11cqw;
    bottom: 3cqw;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .wt-live {
    gap: 5cqw;
    color: rgb(var(--fg));
    font-size: 2.6cqw;
    line-height: 1.25;
  }
  .wt-console,
  .wt-phone {
    background: rgb(var(--surface));
    border: 0.25cqw solid rgb(var(--border-strong));
    box-shadow: 0 0.8cqw 2cqw rgb(0 0 0 / 0.12);
  }
  .wt-console {
    width: 48cqw;
    overflow: hidden;
    border-radius: 1.5cqw;
  }
  .wt-live-head,
  .wt-note {
    padding: 1.4cqw 2.3cqw;
    background: rgb(var(--surface-2));
  }
  .wt-live-head {
    font-weight: 700;
    border-bottom: 0.2cqw solid rgb(var(--border));
  }
  .wt-live-scene {
    display: flex;
    align-items: center;
    gap: 1.2cqw;
    padding: 2.4cqw;
    font-size: 3cqw;
  }
  .wt-live-scene svg {
    box-sizing: content-box;
    flex: none;
    width: 4cqw;
    padding: 1.1cqw;
    border-radius: 1.3cqw;
    background: rgb(var(--accent) / 0.12);
    color: rgb(var(--accent));
  }
  .wt-live-outcome svg {
    background: rgb(var(--success) / 0.12);
    color: rgb(var(--success));
  }
  .wt-live-action {
    width: fit-content;
    margin: 0 2.3cqw 2.2cqw;
    padding: 1cqw 1.65cqw;
    border-radius: 0.8cqw;
    background: rgb(var(--accent));
    color: rgb(var(--accent-fg));
    font-weight: 650;
  }
  .wt-note {
    border-top: 0.2cqw solid rgb(var(--border));
  }
  .wt-note strong {
    display: block;
    margin-bottom: 0.4cqw;
    color: rgb(var(--fg-muted));
    font-size: 2.2cqw;
  }
  .wt-audience {
    text-align: center;
  }
  .wt-phone {
    width: 20cqw;
    min-height: 28cqw;
    margin: 0 auto 1.2cqw;
    border-width: 0.55cqw;
    border-radius: 2.6cqw;
  }
  .wt-speaker {
    width: 4.2cqw;
    height: 0.6cqw;
    margin: 1.4cqw auto;
    border-radius: 1cqw;
    background: rgb(var(--border-strong));
  }
  .wt-phone .wt-live-scene {
    flex-direction: column;
    gap: 2cqw;
    padding: 2.2cqw 1cqw;
  }
  .wt-fill {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .wt-panel {
    position: absolute;
    background: rgb(var(--surface));
    border: 0.22cqw solid rgb(var(--border));
    border-radius: 1.2cqw;
    overflow: hidden;
    box-shadow: 0 0.6cqw 1.6cqw rgb(0 0 0 / 0.12);
  }
  .wt-panel-head {
    display: flex;
    align-items: center;
    gap: 0.8cqw;
    padding: 0.9cqw 1.2cqw;
    font-size: 1.5cqw;
    font-weight: 700;
    color: rgb(var(--fg-muted));
    border-bottom: 0.2cqw solid rgb(var(--border));
    background: rgb(var(--surface-2));
  }
  .wt-panel-mode {
    margin-left: auto;
    font-size: 1.1cqw;
    font-weight: 600;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: rgb(var(--fg-faint));
  }
  .wt-scene-list {
    display: flex;
    flex-direction: column;
    gap: 0.45cqw;
    padding: 1cqw 0.8cqw;
  }
  .wt-scene-row {
    display: flex;
    min-width: 0;
    align-items: center;
    gap: 0.55cqw;
    padding: 0.55cqw 0.7cqw;
    border-radius: 0.45cqw;
    color: rgb(var(--fg-muted));
    font-size: 1.35cqw;
  }
  .wt-scene-row-selected {
    box-shadow: inset 0.25cqw 0 rgb(var(--accent));
    background: rgb(var(--accent) / 0.09);
    color: rgb(var(--fg));
    font-weight: 600;
  }
  .wt-scene-dot {
    width: clamp(3px, 0.85cqw, 7px);
    height: clamp(3px, 0.85cqw, 7px);
    flex: none;
    border-radius: 0.3cqw;
  }
  .wt-scene-dot-start {
    background: rgb(var(--accent));
  }
  .wt-scene-dot-success {
    background: rgb(var(--success));
  }
  .wt-scene-dot-failure {
    background: rgb(var(--failure));
  }
  .wt-scene-title {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .wt-panel-canvas {
    background-image: radial-gradient(rgb(var(--fg) / 0.12) 1px, transparent 1.2px);
    background-size: clamp(12px, 2cqw, 16px) clamp(12px, 2cqw, 16px);
  }
  .wt-mini-edges {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }
  .wt-mini-node {
    position: absolute;
    display: grid;
    place-items: center;
    color: rgb(var(--graph-header-fg));
    font-size: 1.95cqw;
    font-weight: 600;
    line-height: 1.15;
    padding: 0.65cqw 1.25cqw;
    text-align: center;
    text-wrap: balance;
    width: 28%;
    height: 22%;
    border-radius: 1cqw;
    box-shadow: 0 0.5cqw 1.2cqw rgb(0 0 0 / 0.2);
  }
  .wt-lines {
    display: flex;
    flex-direction: column;
    gap: 1.4cqw;
    padding: 1.6cqw 1.4cqw;
  }
  .wt-line {
    height: 1.3cqw;
    border-radius: 0.7cqw;
    background: rgb(var(--border-strong) / 0.5);
  }
  .wt-line-accent {
    background: rgb(var(--accent) / 0.55);
  }
  .wt-tab {
    font-size: 1.15cqw;
    font-weight: 600;
    color: rgb(var(--fg-faint));
  }
  .wt-tab-on {
    color: rgb(var(--accent));
  }
  .wt-preview-mini {
    display: flex;
    flex-direction: column;
    gap: 1.1cqw;
    padding: 1.4cqw;
  }
  .wt-chip-mini {
    height: 2.4cqw;
    width: 70%;
    border-radius: 0.6cqw;
    border: 0.2cqw solid rgb(var(--border));
    background: rgb(var(--surface-2));
  }
  .wt-hilite {
    position: absolute;
    border-radius: 1.2cqw;
    box-shadow:
      0 0 0 0.4cqw rgb(var(--accent)),
      0 0 4cqw 0.6cqw rgb(var(--accent) / 0.45);
    pointer-events: none;
  }
  .wt-hilabel {
    position: absolute;
    padding: 0.9cqw 1.8cqw;
    border-radius: 4cqw;
    background: rgb(var(--accent));
    color: rgb(var(--accent-fg));
    font-size: 2cqw;
    font-weight: 700;
    white-space: nowrap;
    box-shadow: 0 0.6cqw 1.6cqw rgb(0 0 0 / 0.25);
  }

  /* ---- canvas + nodes ---- */
  .wt-canvas {
    /* centered 16:9 canvas inside the body region: nodes (positioned by %) and
       edges (viewBox 1280x720, also 16:9) map to the SAME space, so they stay
       aligned, and the whole graph sits below the reserved title zone */
    position: relative;
    width: 74cqw;
    aspect-ratio: 16 / 9;
  }
  .wt-edges {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
  }
  .wt-node {
    position: absolute;
    width: 30cqw;
    border: 0.3cqw solid;
    border-radius: 1.4cqw;
    overflow: hidden;
    background: rgb(var(--surface));
    box-shadow: 0 1cqw 2.2cqw rgb(0 0 0 / 0.18);
  }
  .wt-node-head {
    display: flex;
    align-items: center;
    gap: 1cqw;
    padding: 1.2cqw 1.5cqw;
    color: #fff;
  }
  .wt-node-ic {
    /* Keep compact node glyphs above a crisp 10px floor on the narrow homepage
       card. Their 24-unit strokes otherwise rasterize below 1px and the icon
       reads as clipped fragments instead of a deliberate mark. */
    width: clamp(10px, 2.4cqw, 20px);
    height: clamp(10px, 2.4cqw, 20px);
    flex: none;
    display: block;
    overflow: visible;
  }
  /* the node title — scoped to its own class so it does NOT also style the
     badge span (a `.wt-node-head > span` rule would win on specificity and force
     the badge to this size + ellipsis). Sized to fit its labels with no clip. */
  .wt-node-title {
    flex: 0 1 auto;
    min-width: 0;
    font-size: 1.7cqw;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .wt-node-badge {
    margin-left: auto;
    flex: none;
    font-size: 1.3cqw;
    font-weight: 600;
    padding: 0.2cqw 0.75cqw;
    border-radius: 0.7cqw;
    background: rgb(255 255 255 / 0.22);
    text-transform: capitalize;
  }
  .wt-node-body {
    padding: 1.2cqw 1.5cqw;
    font-size: 1.9cqw;
    line-height: 1.4;
    color: rgb(var(--fg-muted));
  }
  .wt-pills {
    padding: 0 1.5cqw 1.4cqw;
    display: flex;
    flex-direction: column;
    gap: 0.8cqw;
  }
  .wt-pill {
    position: relative;
    font-size: 1.7cqw;
    padding: 0.7cqw 1.1cqw;
    border: 0.25cqw solid rgb(var(--border));
    border-radius: 0.9cqw;
    background: rgb(var(--surface));
    color: rgb(var(--fg));
    min-height: 3.2cqw;
  }
  /* the Verify choice — the pill that gets clicked; transform-origin center so
     the press dip reads as a downward tap, not a corner squash */
  .wt-pill-choice {
    transform-origin: center;
  }
  .wt-pill-dim {
    color: rgb(var(--fg-faint));
  }
  .wt-caret {
    color: rgb(var(--accent));
    font-weight: 400;
  }

  /* ---- the click cursor: a dot that presses onto the Verify choice ---- */
  .wt-cursor {
    position: absolute;
    right: 1.1cqw;
    bottom: 0.3cqw;
    width: 2.3cqw;
    height: 2.3cqw;
    border-radius: 50%;
    background: rgb(var(--accent));
    border: 0.35cqw solid rgb(var(--surface));
    box-shadow: 0 0.4cqw 1cqw rgb(0 0 0 / 0.35);
    transform-origin: center;
    pointer-events: none;
  }
  /* the ping ring flashes outward at the moment of the click */
  .wt-cursor-ring {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 2.3cqw;
    height: 2.3cqw;
    border-radius: 50%;
    border: 0.45cqw solid rgb(var(--accent));
    pointer-events: none;
  }

  /* ---- feature flourishes (beat c; titles render in the top band) ---- */
  .wt-feature-visual {
    position: relative;
  }
  .wt-deck {
    position: relative;
    width: 40cqw;
    aspect-ratio: 16 / 9;
  }
  .wt-slide {
    position: absolute;
    inset: 0;
    border-radius: 1.6cqw;
    background: rgb(var(--surface));
    border: 0.3cqw solid rgb(var(--border));
    box-shadow: 0 1.4cqw 3cqw rgb(0 0 0 / 0.22);
    transform-origin: bottom center;
  }
  .wt-slide-front {
    background: rgb(var(--surface));
    border-color: rgb(var(--accent) / 0.5);
  }
  /* placeholder slide content so the fanned deck reads as real slides ---- */
  .wt-slide-content {
    position: absolute;
    inset: 0;
    padding: 2.4cqw 2.6cqw;
    display: flex;
    flex-direction: column;
    gap: 1.2cqw;
  }
  .wt-slide-titlebar {
    width: 54%;
    height: 1.9cqw;
    border-radius: 0.9cqw;
    background: rgb(var(--fg-faint) / 0.6);
  }
  .wt-slide-diagram {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 1.8cqw;
  }
  .wt-slide-circle {
    width: 6cqw;
    height: 6cqw;
    flex: none;
    border-radius: 50%;
    background: rgb(var(--accent) / 0.22);
    border: 0.3cqw solid rgb(var(--accent) / 0.45);
  }
  .wt-slide-rect {
    flex: 1;
    height: 5cqw;
    border-radius: 0.8cqw;
    background: rgb(var(--border-strong) / 0.4);
  }
  .wt-slide-bar {
    height: 1.5cqw;
    border-radius: 0.75cqw;
    background: rgb(var(--fg-faint) / 0.5);
  }

  /* ---- marketplace grid ---- */
  .wt-market {
    position: absolute;
    left: 5cqw;
    right: 5cqw;
    top: 11cqw;
    bottom: 3cqw;
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    grid-auto-rows: 1fr;
    gap: 2.4cqw;
  }
  .wt-mcard {
    background: rgb(var(--surface));
    border: 0.22cqw solid rgb(var(--border));
    border-radius: 1.4cqw;
    overflow: hidden;
    box-shadow: 0 0.8cqw 2cqw rgb(0 0 0 / 0.14);
    display: flex;
    flex-direction: column;
  }
  .wt-mcard-thumb {
    position: relative;
    flex: 1;
    min-height: 8cqw;
  }
  .wt-mcard-tag {
    position: absolute;
    left: 1cqw;
    top: 1cqw;
    font-size: 1.2cqw;
    font-weight: 700;
    padding: 0.3cqw 1cqw;
    border-radius: 0.7cqw;
    background: rgb(255 255 255 / 0.9);
    color: #0f172a;
  }
  .wt-mcard-body {
    padding: 1.2cqw 1.4cqw;
    display: flex;
    flex-direction: column;
    gap: 0.6cqw;
  }
  .wt-mcard-title {
    font-size: 1.8cqw;
    font-weight: 700;
    color: rgb(var(--fg));
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .wt-mcard-meta {
    display: flex;
    align-items: center;
    gap: 0.8cqw;
    font-size: 1.35cqw;
    color: rgb(var(--fg-muted));
  }
  .wt-mcard-dot {
    width: 1.2cqw;
    height: 1.2cqw;
    border-radius: 50%;
    flex: none;
  }

  /* ---- player card (org training) ---- */
  .wt-player {
    position: relative;
    width: 56cqw;
    margin-bottom: 4cqw;
    background: rgb(var(--surface));
    border-radius: 1.6cqw;
    overflow: hidden;
    box-shadow: 0 2cqw 4cqw rgb(0 0 0 / 0.24);
  }
  .wt-player-head {
    display: flex;
    align-items: center;
    gap: 1.6cqw;
    padding: 1.6cqw 2.2cqw;
    border-bottom: 0.22cqw solid rgb(var(--border));
  }
  .wt-player-badge {
    font-size: 1.5cqw;
    font-weight: 600;
    padding: 0.4cqw 1.2cqw;
    border-radius: 0.7cqw;
    background: rgb(var(--surface-2));
    color: rgb(var(--fg-muted));
  }
  .wt-progress {
    margin-left: auto;
    width: 16cqw;
    height: 1.1cqw;
    border-radius: 1cqw;
    background: rgb(var(--surface-2));
    overflow: hidden;
  }
  .wt-progress span {
    display: block;
    height: 100%;
    background: rgb(var(--accent));
  }
  .wt-player-body {
    padding: 2.4cqw 2.2cqw;
    font-size: 2.1cqw;
    line-height: 1.55;
    color: rgb(var(--fg));
  }
  .wt-player-body p {
    margin: 0;
  }
  .wt-player-foot {
    position: relative;
    min-height: 20cqw;
  }
  .wt-outcome {
    position: absolute;
    inset: 0;
    padding: 1.6cqw 2.2cqw;
    border-top: 0.22cqw solid rgb(var(--border));
    background: rgb(var(--surface-2));
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.4cqw;
  }
  .wt-outcome-title {
    font-size: 2.6cqw;
    font-weight: 800;
    color: rgb(var(--fg));
    margin: 0;
  }
  /* the SCORE is the payoff of this beat — hero number, the largest thing here */
  .wt-score {
    display: flex;
    align-items: baseline;
    gap: 0.8cqw;
    color: rgb(var(--accent));
    font-variant-numeric: tabular-nums;
    line-height: 1;
  }
  .wt-score-num {
    font-size: 11cqw;
    font-weight: 900;
    letter-spacing: -0.03em;
  }
  .wt-score-max {
    font-size: 3cqw;
    font-weight: 700;
    opacity: 0.6;
  }

  /* ---- facilitator "Session results" card (zoom-out ending) ---- */
  .wt-results {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 52cqw;
    background: rgb(var(--surface));
    border: 0.22cqw solid rgb(var(--border));
    border-radius: 1.6cqw;
    overflow: hidden;
    box-shadow: 0 2cqw 4cqw rgb(0 0 0 / 0.24);
  }
  .wt-results-head {
    padding: 1.4cqw 2cqw;
    font-size: 2cqw;
    font-weight: 800;
    color: rgb(var(--fg));
    border-bottom: 0.22cqw solid rgb(var(--border));
    background: rgb(var(--surface-2));
  }
  .wt-results-row {
    display: flex;
    align-items: center;
    gap: 1.4cqw;
    padding: 1.3cqw 2cqw;
    border-bottom: 0.16cqw solid rgb(var(--border));
  }
  .wt-results-row:last-child {
    border-bottom: 0;
  }
  .wt-results-name {
    width: 34%;
    font-size: 1.9cqw;
    font-weight: 700;
    color: rgb(var(--fg));
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .wt-results-verdict {
    display: flex;
    align-items: center;
    gap: 0.9cqw;
    flex: 1;
    font-size: 1.7cqw;
    color: rgb(var(--fg-muted));
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .wt-results-dot {
    width: 1.2cqw;
    height: 1.2cqw;
    border-radius: 50%;
    flex: none;
  }
  .wt-results-score {
    margin-left: auto;
    font-size: 2.6cqw;
    font-weight: 800;
    font-variant-numeric: tabular-nums;
  }

  /* ---- interactive-video demo (now the "Make interactive videos" visual) ---- */
  .wt-vscene {
    width: 58cqw;
  }
  .wt-vstage {
    position: relative;
    width: 100%;
    aspect-ratio: 16 / 9;
    border-radius: 1.6cqw;
    overflow: hidden;
    background: #0b1220;
    box-shadow: 0 2cqw 4cqw rgb(0 0 0 / 0.3);
  }
  .wt-vcontent {
    position: absolute;
    inset: 0;
  }
  .wt-vshape {
    position: absolute;
    width: 7cqw;
    height: 7cqw;
    border-radius: 1.2cqw;
    opacity: 0.85;
  }
  .wt-vpause {
    position: absolute;
    top: 3cqw;
    left: 3cqw;
    display: flex;
    gap: 0.8cqw;
  }
  .wt-vpause span {
    width: 1.4cqw;
    height: 4cqw;
    border-radius: 0.4cqw;
    background: rgb(255 255 255 / 0.9);
  }
  .wt-vregion-svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }
  .wt-vregion-label {
    position: absolute;
    right: 8cqw;
    top: 3.2cqw;
    font-size: 1.7cqw;
    font-weight: 700;
    padding: 0.5cqw 1.2cqw;
    border-radius: 0.8cqw;
    background: rgb(var(--accent));
    color: rgb(var(--accent-fg));
  }
  .wt-vbar {
    position: absolute;
    left: 3cqw;
    right: 3cqw;
    bottom: 2.4cqw;
    height: 1cqw;
    border-radius: 1cqw;
    background: rgb(255 255 255 / 0.2);
    overflow: hidden;
  }
  .wt-vbar span {
    display: block;
    height: 100%;
    background: rgb(var(--accent));
  }

  /* ---- closing card ---- */
  .wt-close {
    text-align: center;
    padding: 0 6cqw;
  }
  .wt-close-title {
    font-size: 4.2cqw;
    font-weight: 600;
    letter-spacing: -0.04em;
    color: rgb(var(--fg));
    margin: 0;
  }
  .wt-close-url {
    font-size: 2.4cqw;
    font-weight: 600;
    color: rgb(var(--accent));
    margin: 1cqw 0 0;
  }

  /* ---- slide-title band (house token) ---- */
  .wt-title {
    position: absolute;
    left: 50%;
    top: 4.5cqw;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 1.4cqw;
    font-size: 3.4cqw;
    font-weight: 600;
    letter-spacing: -0.04em;
    color: rgb(var(--fg));
    white-space: nowrap;
  }
  .wt-title-kicker {
    width: 3cqw;
    height: 0.5cqw;
    border-radius: 1cqw;
    background: rgb(var(--accent));
  }
</style>
