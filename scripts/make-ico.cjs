// Builds build/icon.ico (16–256px) and build/icon.png from build/new-icon.png, cropping the
// transparent margin so the logo fills the icon and stays legible in the taskbar.
// usage: npx electron scripts/make-ico.cjs
const { app, nativeImage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const SIZES = [16, 24, 32, 48, 64, 128, 256];

app.whenReady().then(() => {
  const dir = path.join(__dirname, '..', 'build');
  const src = nativeImage.createFromPath(path.join(dir, 'new-icon.png'));
  const { width, height } = src.getSize();
  const bmp = src.toBitmap();

  let minX = width, minY = height, maxX = 0, maxY = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (bmp[(y * width + x) * 4 + 3] > 16) {
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      }
    }
  }
  // Square crop centred on the opaque area, with a hair of margin for anti-aliasing.
  const side = Math.min(width, height, Math.max(maxX - minX, maxY - minY) + 1 + 4);
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const x = Math.max(0, Math.min(width - side, Math.round(cx - side / 2)));
  const y = Math.max(0, Math.min(height - side, Math.round(cy - side / 2)));
  const cropped = src.crop({ x, y, width: side, height: side });

  fs.writeFileSync(path.join(dir, 'icon.png'), cropped.resize({ width: 512, height: 512, quality: 'best' }).toPNG());

  const pngs = SIZES.map((s) => cropped.resize({ width: s, height: s, quality: 'best' }).toPNG());
  const header = Buffer.alloc(6 + 16 * pngs.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngs.length, 4);
  let offset = header.length;
  pngs.forEach((png, i) => {
    const e = 6 + 16 * i;
    header.writeUInt8(SIZES[i] >= 256 ? 0 : SIZES[i], e);
    header.writeUInt8(SIZES[i] >= 256 ? 0 : SIZES[i], e + 1);
    header.writeUInt16LE(1, e + 4);
    header.writeUInt16LE(32, e + 6);
    header.writeUInt32LE(png.length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += png.length;
  });
  fs.writeFileSync(path.join(dir, 'icon.ico'), Buffer.concat([header, ...pngs]));
  console.log(`crop ${side}px at ${x},${y} -> icon.ico (${SIZES.join(', ')}) + icon.png 512`);
  app.quit();
});
