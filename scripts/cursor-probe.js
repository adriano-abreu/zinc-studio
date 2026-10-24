// Dev probe (run through ZINC_SNAPSHOT_JS): opens the newest project, cuts out the range
// 5s–9s, then parks the playhead inside a zoom so the drawn cursor is visible.
document.querySelector('.project-card').click();
setTimeout(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const v = document.querySelector('video');
  const key = (k) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
  for (const t of [5, 9]) {
    v.currentTime = t;
    await wait(400);
    key('s');
    await wait(300);
  }
  document.querySelectorAll('.clip')[1].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  window.dispatchEvent(new PointerEvent('pointerup'));
  await wait(200);
  key('Delete');
  await wait(400);
  v.currentTime = 3.3;
  await wait(600);
  const clips = [...document.querySelectorAll('.clip')].map((c) => `${c.style.left}+${c.style.width}`);
  console.log(`CURSOR clips ${clips.join(' ')}; time ${document.querySelector('.time').textContent}; mime ok ${v.videoWidth}x${v.videoHeight}`);
}, 2500);
