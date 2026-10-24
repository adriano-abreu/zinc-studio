// Dev probe (run through ZINC_SNAPSHOT_JS with ZINC_EXPORT_PATH set): opens the newest
// project, cuts out its middle third and exports a 720p MP4.
document.querySelector('.project-card').click();
setTimeout(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const v = document.querySelector('video');
  const key = (k) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
  for (const f of [1 / 3, 2 / 3]) {
    v.currentTime = v.duration * f;
    await wait(400);
    key('s');
    await wait(300);
  }
  document.querySelectorAll('.clip')[1].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  window.dispatchEvent(new PointerEvent('pointerup'));
  await wait(200);
  key('Delete');
  await wait(300);
  console.log(`EXPORT kept ${document.querySelector('.time').textContent}`);
  [...document.querySelectorAll('.btn.primary')].find((b) => b.textContent.includes('Exportar')).click();
  await wait(300);
  const dlg = document.querySelector('.dialog');
  [...dlg.querySelectorAll('button')].find((b) => b.textContent === '720p').click();
  await wait(100);
  [...dlg.querySelectorAll('.btn.primary')][0].click();
}, 2500);
