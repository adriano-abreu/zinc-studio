import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
const out = process.argv[2] + '.bundle.mjs';
await build({ entryPoints: ['src/renderer/motion.ts'], bundle: true, format: 'esm', outfile: out, platform: 'node', logLevel: 'error' });
const m = await import('file:///' + out.replace(/\\/g, '/'));
const root = path.join(process.env.APPDATA, 'Zinc Studio', 'projects');
const projects = fs.readdirSync(root).map((id) => JSON.parse(fs.readFileSync(path.join(root, id, 'project.json'), 'utf8'))).filter((p) => p.tracked && p.name !== 'Demo sintético');
for (const p of projects) {
  const zooms = m.autoZooms(p.clicks, p.duration);
  console.log(`${p.name}: ${p.duration.toFixed(1)}s, ${p.cursor.length} amostras, ${p.clicks.length} cliques, ${zooms.length} zooms`);
  for (const motion of ['slow', 'smooth', 'snappy']) {
    const cam = m.simulateCamera({ zooms, motion, clickPunch: true }, p.cursor, p.clicks, p.duration);
    const dt = 1 / 120; let acc = 0, off = 0, zf = 0;
    for (let i = 2; i < cam.length; i++) {
      const [a, b, c] = [cam[i - 2], cam[i - 1], cam[i]];
      acc = Math.max(acc, Math.hypot(c.x - 2 * b.x + a.x, c.y - 2 * b.y + a.y) / dt / dt);
      if (c.s > 1.3) { zf++; const q = m.cursorAt(p.cursor, i * dt), h = 0.5 / c.s; const fx = Math.min(Math.max(c.x, h), 1 - h), fy = Math.min(Math.max(c.y, h), 1 - h); if (Math.max(Math.abs(q.x - fx), Math.abs(q.y - fy)) > h * 0.95) off++; }
    }
    console.log('  ', motion.padEnd(6), `pan accel max ${acc.toFixed(2)}/s²  cursor fora do quadro ${(off / Math.max(1, zf) * 100).toFixed(1)}%`);
  }
}

