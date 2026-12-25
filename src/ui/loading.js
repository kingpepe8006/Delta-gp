/** Static banner with a progress bar; paintFrame lets it repaint between heavy build steps. */
export const progress = (p, text) => {
  document.getElementById('progress').style.width = `${Math.round(p * 100)}%`;
  if (text) document.getElementById('loadtext').textContent = text;
};
export const paintFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
