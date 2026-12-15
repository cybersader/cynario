(() => {
  const root = document.documentElement;
  Reveal.initialize({
    embedded: root.dataset.cynarioEmbedded !== 'false',
    controls: true,
    progress: true,
    hash: false,
    transition: root.dataset.cynarioTransition || 'slide',
    keyboardCondition: 'focused',
    // Room displays: Reveal stops growing content at 2x its 960x700 design size by
    // default, which leaves 4K slides small inside a full-screen frame.
    maxScale: 6,
    // Opaque srcdoc cannot access sessionStorage used by narrow scroll view.
    scrollActivationWidth: null
  });
})();