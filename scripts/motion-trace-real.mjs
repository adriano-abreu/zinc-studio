import { build } from 'esbuild'; import fs from 'node:fs'; import path from 'node:path';
const out = process.argv[2] + '.bundle.mjs';
await build({ entryPoints: ['src/renderer/motion.ts'], bundle: true, format: 'esm', outfile: out, platform: 'node', logLevel: 'error' });
const m = await import('file:///' + out.replace(/\\/g, '/'));
const root = path.join(process.env.APPDATA, 'Zinc Studio', 'projects');
const p = fs.readdirSync(root).map((id) => JSON.parse(fs.readFileSync(path.join(root, id, 'project.json'), 'utf8'))).find((p) => p.tracked && p.name !== 'Demo sintético');
const zooms = m.autoZooms(p.clicks, p.duration);
console.log('clicks', p.clicks.map((c) => c.t.toFixed(2)).join(' '), '| zooms', zooms.map((z) => z.start.toFixed(1) + '-' + z.end.toFixed(1)).join(' '));
const cam = m.simulateCamera({ zooms, motion: process.argv[3], clickPunch: true }, p.cursor, p.clicks, p.duration);
for (let t = 0; t < p.duration; t += 0.2) { const c = m.cameraAt(cam, t), q = m.cursorAt(p.cursor, t), h = 0.5 / c.s; const fx = Math.min(Math.max(c.x, h), 1 - h), fy = Math.min(Math.max(c.y, h), 1 - h); const off = Math.max(Math.abs(q.x - fx), Math.abs(q.y - fy)) / h; if (off > 0.95 && c.s > 1.3) console.log(t.toFixed(1), 's', c.s.toFixed(2), 'cam', fx.toFixed(2), fy.toFixed(2), 'cur', q.x.toFixed(2), q.y.toFixed(2), 'off', off.toFixed(2)); }
