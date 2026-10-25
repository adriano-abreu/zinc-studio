// Extracts every wallpaper bundled in an app.asar into assets/wallpapers/<Categoria>/,
// plus small thumbnails in assets/wallpapers/.thumbs/ that the editor gallery loads.
//
//   node scripts/extract-wallpapers.mjs "C:\caminho\app.asar"
//
// Re-running it overwrites the extracted files; nothing else in the project is touched.
import disk from '@electron/asar/lib/disk.js';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'assets', 'wallpapers');
const thumbDir = path.join(outDir, '.thumbs');
const ffmpeg = path.join(root, 'vendor', 'ffmpeg.exe');
const IMAGE = /\.(jpe?g|png|webp)$/i;

const asarPath = process.argv[2] ?? path.join(root, '..', 'output', 'app.asar');
if (!(await fs.stat(ffmpeg).catch(() => null))) throw new Error(`ffmpeg não encontrado em ${ffmpeg} — rode "npm run fetch:ffmpeg" antes.`);
const archive = disk.readFilesystemSync(asarPath);
const header = disk.readArchiveHeaderSync(asarPath).header;

// assets/backgrounds/<Categoria>/<arquivo> — one flat category folder each.
const backgrounds = header.files.assets?.files?.backgrounds?.files;
if (!backgrounds) throw new Error(`nenhuma pasta assets/backgrounds em ${asarPath}`);
const jobs = [];
for (const [category, node] of Object.entries(backgrounds)) {
  for (const [name, info] of Object.entries(node.files ?? {})) {
    if (info.files || !IMAGE.test(name)) continue;
    const rel = path.join(category, name);
    jobs.push({ asarPath: path.join('assets', 'backgrounds', rel), rel, info });
  }
}
if (!jobs.length) throw new Error(`nenhum wallpaper em ${asarPath}`);

let bytes = 0;
for (const job of jobs) {
  const data = disk.readFileSync(archive, job.asarPath, job.info);
  const dest = path.join(outDir, job.rel);
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.writeFile(dest, data);
  bytes += data.length;
}
console.log(`${jobs.length} wallpapers extraídos (${(bytes / 1024 / 1024).toFixed(1)} MB) em ${outDir}`);

// Thumbnails: the gallery shows every wallpaper at once, so the editor must not decode
// 180 full-size JPEGs. 320px wide is plenty for a 16:10 swatch.
const queue = [...jobs];
let made = 0;
await Promise.all(
  Array.from({ length: 8 }, async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const src = path.join(outDir, job.rel);
      const dest = path.join(thumbDir, job.rel.replace(IMAGE, '.jpg'));
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await new Promise((resolve, reject) => {
        const p = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', src, '-vf', 'scale=320:-2', '-q:v', '5', dest], { windowsHide: true });
        p.on('error', reject);
        p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg falhou em ${job.rel} (código ${code})`))));
      });
      made++;
    }
  }),
);
console.log(`${made} miniaturas em ${thumbDir}`);
