// Downloads the ffmpeg build bundled with the app into vendor/ffmpeg.exe.
// ffmpeg 8+ is needed for Windows Graphics Capture (gfxcapture), which keeps the
// system cursor out of recordings; ffmpeg-static only ships 6.x.
import { execFileSync } from 'node:child_process';
import { createWriteStream, existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const VERSION = '9.0.2';
const NAME = `ffmpeg-${VERSION}-essentials_build`;
const URLS = [
  `https://github.com/GyanD/codexffmpeg/releases/download/${VERSION}/${NAME}.zip`,
  `https://www.gyan.dev/ffmpeg/builds/packages/${NAME}.zip`,
];

const target = path.resolve('vendor', 'ffmpeg.exe');
if (existsSync(target)) {
  console.log(`ffmpeg já está em ${target}`);
  process.exit(0);
}

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'zinc-ffmpeg-'));
const zip = path.join(tmp, `${NAME}.zip`);
try {
  let ok = false;
  for (const url of URLS) {
    console.log(`baixando ${url}`);
    const res = await fetch(url);
    if (!res.ok || !res.body) {
      console.warn(`  falhou: HTTP ${res.status}`);
      continue;
    }
    await pipeline(Readable.fromWeb(res.body), createWriteStream(zip));
    ok = true;
    break;
  }
  if (!ok) throw new Error('não foi possível baixar o ffmpeg');
  // tar.exe (bsdtar) ships with Windows 10+ and reads zip files.
  execFileSync('tar', ['-xf', zip, '-C', tmp, `${NAME}/bin/ffmpeg.exe`], { stdio: 'inherit' });
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.copyFile(path.join(tmp, NAME, 'bin', 'ffmpeg.exe'), target);
  console.log(`ffmpeg ${VERSION} salvo em ${target}`);
} finally {
  await fs.rm(tmp, { recursive: true, force: true });
}
