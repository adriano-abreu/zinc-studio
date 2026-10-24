import { build } from 'esbuild';
const out = process.argv[2] + '.bundle.mjs';
await build({ entryPoints: ['src/renderer/motion.ts'], bundle: true, format: 'esm', outfile: out, platform: 'node', logLevel: 'error' });
const m = await import('file:///' + out.replace(/\\/g, '/'));
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const stops = [[0.5, 0.5, 0], [0.22, 0.3, 1.5], [0.26, 0.34, 3], [0.7, 0.62, 4.2], [0.72, 0.6, 7], [0.15, 0.8, 7.35], [0.4, 0.45, 9.5], [0.42, 0.47, 12], [0.8, 0.25, 13.2], [0.8, 0.25, 20]];
const ease = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const cursor = [];
for (let t = 0; t <= 20; t += 1 / 60) { let i = 0; while (i < stops.length - 2 && stops[i + 1][2] <= t) i++; const [ax, ay, at] = stops[i]; const [bx, by, bt] = stops[i + 1]; const k = ease(Math.min(1, Math.max(0, (t - at) / Math.min(0.6, bt - at)))); cursor.push({ t, x: ax + (bx - ax) * k, y: ay + (by - ay) * k }); }
const clicks = [2.0, 2.6, 5.0, 7.6, 10.5, 11.0, 15].map((t) => ({ t, ...m.cursorAt(cursor, t), button: 1 }));
const zooms = m.autoZooms(clicks, 20);
const cam = m.simulateCamera({ zooms, motion: 'smooth', clickPunch: true }, cursor, clicks, 20);
for (let t = 0; t < 20; t += 0.25) { const c = m.cameraAt(cam, t), p = m.cursorAt(cursor, t); const half = 0.5 / c.s; const off = Math.max(Math.abs(p.x - c.x), Math.abs(p.y - c.y)) / half; console.log(t.toFixed(2), 's', c.s.toFixed(2), 'cam', c.x.toFixed(2), c.y.toFixed(2), 'cur', p.x.toFixed(2), p.y.toFixed(2), 'off', off.toFixed(2), off > 0.95 ? '<<' : ''); }
