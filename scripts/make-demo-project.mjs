// Creates a synthetic project (ffmpeg test video + cursor path + clicks) for testing the editor.
// --native mimics a native capture: H.264 MP4 with no system cursor, drawn by the editor.
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ffmpeg from 'ffmpeg-static';

const duration = 14;
const native = process.argv.includes('--native');
const videoFile = native ? 'video.mp4' : 'video.webm';
const root = path.join(process.env.APPDATA ?? path.join(os.homedir(), '.config'), 'Zinc Studio', 'projects');
const id = randomUUID();
const dir = path.join(root, id);
fs.mkdirSync(dir, { recursive: true });

const r = spawnSync(ffmpeg, [
  '-hide_banner', '-y', '-f', 'lavfi', '-i', `testsrc2=size=1920x1080:rate=60:duration=${duration}`,
  '-f', 'lavfi', '-i', `sine=frequency=330:duration=${duration}`,
  ...(native
    ? ['-c:v', 'libx264', '-preset', 'veryfast', '-g', '60', '-pix_fmt', 'yuv420p', '-c:a', 'aac']
    : ['-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '4M', '-c:a', 'libopus']),
  path.join(dir, videoFile),
], { stdio: 'inherit' });
if (r.status !== 0) process.exit(1);

const cursor = [];
for (let t = 0; t <= duration; t += 1 / 60) {
  cursor.push({ t, x: 0.5 + 0.32 * Math.sin(t * 0.6), y: 0.5 + 0.28 * Math.cos(t * 0.45) });
}
const at = (t) => cursor[Math.round(t * 60)];
const clicks = [2.5, 3.1, 7.4, 11.2].map((t) => ({ t, x: at(t).x, y: at(t).y, button: 1 }));

fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({
  id, name: native ? 'Demo nativo' : 'Demo sintético', createdAt: Date.now(), duration, tracked: true, videoFile, cursorHidden: native,
  cursor, clicks, display: { width: 1920, height: 1080, scaleFactor: 1 }, edits: null,
}));
console.log(id);
