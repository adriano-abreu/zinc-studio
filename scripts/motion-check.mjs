// Numeric smoothness check of the camera engine on a realistic synthetic session.
// usage: node scripts/motion-check.mjs <temp-file-prefix>
import { build } from 'esbuild';

const out = process.argv[2] + '.bundle.mjs';
await build({ entryPoints: ['src/renderer/motion.ts'], bundle: true, format: 'esm', outfile: out, platform: 'node', logLevel: 'error' });
const m = await import('file:///' + out.replace(/\\/g, '/'));

// Realistic hand motion: eased moves between UI targets, pauses, a fast flick, and jitter.
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const stops = [[0.5, 0.5, 0], [0.22, 0.3, 1.5], [0.26, 0.34, 3], [0.7, 0.62, 4.2], [0.72, 0.6, 7], [0.15, 0.8, 7.35], [0.4, 0.45, 9.5], [0.42, 0.47, 12], [0.8, 0.25, 13.2], [0.8, 0.25, 20]];
const ease = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const cursor = [];
for (let t = 0; t <= 20; t += 1 / 60) {
  let i = 0;
  while (i < stops.length - 2 && stops[i + 1][2] <= t) i++;
  const [ax, ay, at] = stops[i];
  const [bx, by, bt] = stops[i + 1];
  const k = ease(Math.min(1, Math.max(0, (t - at) / Math.min(0.6, bt - at))));
  cursor.push({ t, x: ax + (bx - ax) * k + (rnd() - 0.5) * 0.003, y: ay + (by - ay) * k + (rnd() - 0.5) * 0.003 });
}
const clicks = [2.0, 2.6, 5.0, 7.6, 10.5, 11.0, 15].map((t) => ({ t, ...m.cursorAt(cursor, t), button: 1 }));
const zooms = m.autoZooms(clicks, 20);
console.log('zooms', zooms.map((z) => `${z.start.toFixed(1)}-${z.end.toFixed(1)}`).join(' '));

for (const motion of ['slow', 'smooth', 'snappy']) {
  const cam = m.simulateCamera({ zooms, motion, clickPunch: true }, cursor, clicks, 20);
  let maxPanJerk = 0, maxScaleJerk = 0, maxPanSpeed = 0, offscreen = 0, zoomedFrames = 0;
  const dt = 1 / 120;
  for (let i = 2; i < cam.length; i++) {
    const [a, b, c] = [cam[i - 2], cam[i - 1], cam[i]];
    const ax = c.x - 2 * b.x + a.x, ay = c.y - 2 * b.y + a.y;
    maxPanJerk = Math.max(maxPanJerk, Math.hypot(ax, ay) / dt / dt);
    maxScaleJerk = Math.max(maxScaleJerk, Math.abs(c.s - 2 * b.s + a.s) / dt / dt);
    maxPanSpeed = Math.max(maxPanSpeed, Math.hypot(c.x - b.x, c.y - b.y) / dt);
    if (c.s > 1.3) {
      zoomedFrames++;
      const p = m.cursorAt(cursor, i * dt);
      const half = 0.5 / c.s;
      const fx = Math.min(Math.max(c.x, half), 1 - half), fy = Math.min(Math.max(c.y, half), 1 - half);
      if (Math.abs(p.x - fx) > half * 0.95 || Math.abs(p.y - fy) > half * 0.95) offscreen++;
    }
  }
  console.log(motion.padEnd(6), `pan accel max ${maxPanJerk.toFixed(2)}/s²  scale accel max ${maxScaleJerk.toFixed(2)}/s²  pan speed max ${maxPanSpeed.toFixed(2)}/s  cursor off-frame ${((offscreen / Math.max(1, zoomedFrames)) * 100).toFixed(1)}%`);
}
