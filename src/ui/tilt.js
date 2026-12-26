// Tilt steering, read straight from gravity. Holding the phone level is straight ahead, so there is
// nothing to calibrate: how far the phone is leaned back, and how it was held when a session began,
// make no difference.
import { clamp } from '../tracks/track.js';

const DEG = Math.PI / 180;
const DEAD = 2 * DEG;   // hand tremor and sensor noise
const FULL = 26 * DEG;  // full lock

/** beta, gamma: the deviceorientation angles. angle: screen.orientation.angle. Returns -1 (left) to 1. */
export function tiltSteer(beta, gamma, angle) {
  const b = beta * DEG, g = gamma * DEG, a = angle * DEG;
  // "up" in the phone's own axes
  const x = -Math.cos(b) * Math.sin(g), y = Math.sin(b), z = Math.cos(b) * Math.cos(g);
  // the same along the screen's right and top edges, however the screen is rotated
  const right = x * Math.cos(a) - y * Math.sin(a), top = x * Math.sin(a) + y * Math.cos(a);
  // Steering-wheel angle. The z term keeps it calm when the phone lies nearly flat.
  const roll = Math.atan2(-right, Math.hypot(top, 0.5 * z));
  return Math.sign(roll) * clamp((Math.abs(roll) - DEAD) / (FULL - DEAD), 0, 1);
}
