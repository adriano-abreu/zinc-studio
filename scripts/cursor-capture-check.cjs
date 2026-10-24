// Checks whether screen capture honours `cursor: 'never'` (so the app can draw its own cursor).
// usage: npx electron scripts/cursor-capture-check.cjs
const { app, BrowserWindow, desktopCapturer, session } = require('electron');

app.whenReady().then(async () => {
  session.defaultSession.setDisplayMediaRequestHandler(async (_req, cb) => {
    const [screen] = await desktopCapturer.getSources({ types: ['screen'] });
    cb({ video: screen });
  });
  const win = new BrowserWindow({ width: 300, height: 200 });
  win.webContents.on('console-message', (e) => console.log('[page]', e.message));
  await win.loadFile(require('node:path').join(__dirname, 'blank.html'));
  setTimeout(() => {
    console.log('TIMEOUT');
    app.exit(1);
  }, 20000);
  const result = await win.webContents.executeJavaScript(
    `(async () => {
      const out = { supported: navigator.mediaDevices.getSupportedConstraints().cursor ?? false };
      for (const cursor of ['never', 'always']) {
        try {
          const s = await navigator.mediaDevices.getDisplayMedia({ video: { cursor } });
          const t = s.getVideoTracks()[0];
          out[cursor] = { settings: t.getSettings().cursor ?? null, caps: t.getCapabilities().cursor ?? null };
          s.getTracks().forEach((x) => x.stop());
        } catch (e) {
          out[cursor] = 'ERR ' + e.message;
        }
      }
      return out;
    })()`,
    true,
  );
  console.log('RESULT ' + JSON.stringify(result));
  app.exit(0);
});

