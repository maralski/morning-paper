// Applies the chosen theme before the page paints, so a dark choice never flashes light. Classic script, not a
// module, so it runs before first paint; the choice is mirrored in localStorage for that reason.
(() => {
  const t = localStorage.getItem('theme');
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
})();
