// Renders build/icon.svg to build/icon.png (1024px) using Electron's offscreen renderer.
// usage: npx electron scripts/make-icon.cjs
// NOTE: superseded by scripts/make-ico.cjs (builds from build/new-icon.png); running this overwrites icon.png with the old design.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#52525b"/><stop offset="1" stop-color="#09090b"/>
    </linearGradient>
  </defs>
  <rect x="40" y="40" width="944" height="944" rx="220" fill="url(#g)"/>
  <rect x="40" y="40" width="944" height="944" rx="220" fill="none" stroke="#ffffff" stroke-opacity=".12" stroke-width="6"/>
  <rect x="250" y="300" width="524" height="424" rx="60" fill="none" stroke="#f4f4f5" stroke-width="44"/>
  <circle cx="512" cy="512" r="70" fill="#fafafa"/>
</svg>`;

app.whenReady().then(async () => {
  const out = path.join(__dirname, '..', 'build');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'icon.svg'), svg);
  const win = new BrowserWindow({ width: 1024, height: 1024, show: false, transparent: true, frame: false, webPreferences: { offscreen: true } });
  await win.loadURL(`data:text/html,<style>html,body{margin:0;background:transparent}</style>${encodeURIComponent(svg)}`);
  await new Promise((r) => setTimeout(r, 500));
  const img = await win.webContents.capturePage({ x: 0, y: 0, width: 1024, height: 1024 });
  fs.writeFileSync(path.join(out, 'icon.png'), img.resize({ width: 1024, height: 1024 }).toPNG());
  app.quit();
});
