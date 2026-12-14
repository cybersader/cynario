// This module is loaded as a same-origin asset so Astro does not add new inline
// scripts to the static site's Content Security Policy.

function initHomeNav() {
  const header = document.querySelector('[data-home-nav]');
  if (!header) return;

  const update = () => {
    header.dataset.homeNav = window.scrollY > 8 ? 'solid' : 'overlay';
  };
  update();
  window.addEventListener('scroll', update, { passive: true });
  window.addEventListener('pageshow', update);
}

function initDecision() {
  const root = document.querySelector('[data-phish-decision]');
  const choices = root?.querySelector('[data-phish-choices]');
  const buttons = choices?.querySelectorAll('[data-phish-choice]');
  const result = root?.querySelector('#phish-result');
  const reset = root?.querySelector('[data-phish-reset]');
  if (!choices || !buttons || !result || !reset) return;

  let lastChoice;
  for (const button of buttons) {
    const template = root.querySelector(`#phish-result-${button.dataset.phishChoice}`);
    if (!template) continue;
    button.addEventListener('click', () => {
      lastChoice = button;
      choices.hidden = true;
      result.replaceChildren(template.content.cloneNode(true));
      reset.hidden = false;
      reset.focus();
    });
  }
  reset.addEventListener('click', () => {
    reset.hidden = true;
    result.replaceChildren();
    choices.hidden = false;
    Array.from(buttons)
      .find((button) => button !== lastChoice)
      ?.focus();
  });
  choices.hidden = false;
}

function initAiWalkthrough() {
  const demo = document.querySelector('[data-ai-walkthrough]');
  const playback = demo?.querySelector('[data-ai-playback]');
  const label = playback?.querySelector('[data-playback-label]');
  const pauseIcon = playback?.querySelector('[data-playback-icon="pause"]');
  const playIcon = playback?.querySelector('[data-playback-icon="play"]');
  if (!demo || !playback || !label || !pauseIcon || !playIcon) return;

  const buttons = Array.from(demo.querySelectorAll('[data-ai-step]'));
  const frames = Array.from(demo.querySelectorAll('[data-ai-frame]'));
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const lastStep = frames.length - 1;
  let active = 0;
  let paused = false;
  let inView = false;
  let finished = false;
  const announcement = demo.querySelector('[data-ai-announcement]');

  // The progress animation ending advances the scene. Every cue uses that same
  // document timeline and play state, including while scrolled away or hidden.
  const syncMotion = () => {
    const running = !paused && !reducedMotion.matches && inView && !document.hidden;
    demo.style.setProperty('--scene-run', running ? 'running' : 'paused');
    if (!running) {
      // A CSS pause is pending until the next animation frame. Commit each
      // pending pause at its current time so neither the cues nor the bar drift.
      for (const animation of demo.getAnimations({ subtree: true })) {
        if (animation.pending && animation.playState === 'paused') {
          const pausedAt = animation.currentTime;
          if (pausedAt !== null) animation.currentTime = pausedAt;
        }
      }
    }
  };
  const draw = () => {
    frames.forEach((frame, index) => {
      frame.dataset.active = String(index === active);
      frame.dataset.animated = String(index === active && !finished);
    });
    buttons.forEach((button, index) => {
      button.setAttribute('aria-pressed', String(index === active));
      button.dataset.animated = String(index === active && !finished);
    });
    const action = !paused ? 'Pause' : active === lastStep && finished ? 'Replay' : 'Resume';
    label.textContent = action;
    playback.setAttribute('aria-label', `${action} walkthrough`);
    pauseIcon.hidden = paused;
    playIcon.hidden = !paused;
    syncMotion();
  };

  buttons.forEach((button, index) => {
    button.querySelector('[data-ai-progress]')?.addEventListener('animationend', () => {
      if (index !== active || finished || reducedMotion.matches) return;
      if (active < lastStep) active += 1;
      else finished = paused = true;
      draw();
    });
    button.addEventListener('click', () => {
      active = index;
      finished = paused; // A manual jump while paused shows the complete scene.
      draw();
      if (announcement)
        announcement.textContent = frames[index].querySelector('.sr-only')?.textContent ?? '';
    });
  });
  playback.addEventListener('click', () => {
    if (paused && finished) {
      if (active === lastStep) active = 0;
      finished = false;
    }
    paused = !paused;
    draw();
  });

  if ('IntersectionObserver' in window) {
    new IntersectionObserver(
      ([entry]) => {
        inView = entry.intersectionRatio >= 0.35;
        syncMotion();
      },
      { threshold: 0.35 }
    ).observe(demo);
  } else {
    inView = true;
  }
  document.addEventListener('visibilitychange', syncMotion);
  reducedMotion.addEventListener('change', syncMotion);
  demo.dataset.ready = '';
  draw();
}

initHomeNav();
initDecision();
initAiWalkthrough();
