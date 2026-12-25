/** CSS overlay whose strength follows speed and boost. */
export function updateSpeedLines(speed, boosting) {
  const el = document.getElementById('speedlines');
  el.style.opacity = String(Math.max(0, (Math.abs(speed) - 50) / 45) * 0.55 + (boosting ? 0.2 : 0));
}
