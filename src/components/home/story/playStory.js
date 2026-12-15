/* global document, window, performance, clearTimeout, matchMedia, IntersectionObserver */
const steps = [
  { scene: 'note', pick: 0, edge: 'a', first: true },
  { scene: 'spread', pick: 0, edge: 'b' },
  { scene: 'it', pick: 0, edge: 'c' },
  { scene: 'ok' },
  { scene: 'note', pick: 2, edge: 'd', first: true },
  { scene: 'more', pick: 1, edge: 'e' },
  { scene: 'gone' },
];
const timing = { show: 2100, pick: 900, ending: 3400 };

/** A single clock drives the Preview, pressed choices and graph. No framework hydration. */
function playStory(root) {
  root.classList.add('live');
  const button = root.querySelector('.pp');
  const all = (s) => Array.from(root.querySelectorAll(s));
  const nodes = all('[data-node]'),
    wires = all('[data-e]'),
    layers = all('[data-scene]'),
    chips = all('[data-pick]');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let index = 0,
    picking = false,
    want = !motion.matches,
    seen = false;
  let previousScene;
  let remaining = timing.show,
    deadline = 0,
    timer;

  function render() {
    const current = steps[index];
    let start = index;
    while (start > 0 && !steps[start].first) start--;
    const past = steps.slice(start, index);
    const visited = new Set(past.map((s) => s.scene));
    const edges = new Set(past.map((s) => s.edge));
    if (picking) edges.add(current.edge);
    for (const el of nodes) {
      el.classList.toggle('act', el.dataset.node === current.scene);
      el.classList.toggle('vis', visited.has(el.dataset.node) && el.dataset.node !== current.scene);
    }
    for (const el of wires) el.classList.toggle('hot', edges.has(el.dataset.e));
    for (const el of layers) {
      el.classList.toggle('on', el.dataset.scene === current.scene);
      if (el.classList.contains('art'))
        el.classList.toggle('was', el.dataset.scene === previousScene);
    }
    for (const el of chips)
      el.classList.toggle(
        'press',
        picking &&
          el.parentElement?.dataset.scene === current.scene &&
          Number(el.dataset.pick) === current.pick
      );
  }
  function advance() {
    timer = undefined;
    if (steps[index].edge && !picking) picking = true;
    else {
      previousScene = steps[index].scene;
      index = (index + 1) % steps.length;
      picking = false;
    }
    remaining = picking ? timing.pick : steps[index].edge ? timing.show : timing.ending;
    render();
    sync();
  }
  let frozen = [];
  function sync() {
    const running = want && seen && !document.hidden;
    if (timer !== undefined && !running) {
      // Freeze in-flight fades and wire draws as well as the story clock.
      frozen = root.getAnimations({ subtree: true }).filter((a) => a.playState === 'running');
      for (const animation of frozen) animation.pause();
      clearTimeout(timer);
      remaining = Math.max(0, deadline - performance.now());
      timer = undefined;
    } else if (timer === undefined && running) {
      for (const animation of frozen) if (animation.playState === 'paused') animation.play();
      frozen = [];
      deadline = performance.now() + remaining;
      timer = window.setTimeout(advance, remaining);
    }
    root.classList.toggle('playing', want);
    root.classList.toggle('running', running);
    button.setAttribute('aria-label', want ? 'Pause the story' : 'Play the story');
  }
  button.addEventListener('click', () => {
    want = !want;
    sync();
  });
  document.addEventListener('visibilitychange', sync);
  motion.addEventListener('change', () => {
    if (motion.matches) {
      want = false;
      sync();
      index = 0;
      picking = false;
      previousScene = undefined;
      remaining = timing.show;
      render();
    }
  });
  const observer = new IntersectionObserver(
    ([entry]) => {
      seen = entry.intersectionRatio >= 0.25;
      sync();
    },
    { threshold: [0, 0.25] }
  );
  observer.observe(root);
  sync();
  button.hidden = false;
}

document.querySelectorAll('[data-hero-story]').forEach(playStory);
