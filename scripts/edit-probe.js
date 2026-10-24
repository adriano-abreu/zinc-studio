// Dev probe (run through ZINC_SNAPSHOT_JS): opens the newest project, cuts it in the
// middle, deletes the second half, zooms the timeline and plays, then reports state.
document.querySelector('.project-card').click();
setTimeout(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const v = document.querySelector('video');
  const key = (k, extra = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...extra }));
  v.currentTime = v.duration / 2;
  await wait(400);
  key('s');
  await wait(300);
  const clips = () => document.querySelectorAll('.clip').length;
  const afterCut = clips();
  key('Delete');
  await wait(300);
  const afterDelete = clips();
  key('=', { ctrlKey: true });
  key('=', { ctrlKey: true });
  await wait(300);
  const tl = document.querySelector('.timeline');
  const sc = document.querySelector('.timeline-scroll');
  const widthRatio = (tl.scrollWidth / sc.clientWidth).toFixed(2);
  v.currentTime = 0;
  await wait(300);
  document.querySelector('.icon-btn.big').click();
  const times = [];
  const t0 = performance.now();
  while (performance.now() - t0 < 1500) {
    times.push(v.currentTime);
    await wait(50);
  }
  const monotonic = times.every((t, i) => i === 0 || t >= times[i - 1]);
  console.log(`EDIT clips after cut ${afterCut}, after delete ${afterDelete}; timeline ${widthRatio}x; playing ${!v.paused}; monotonic ${monotonic}; time ${document.querySelector('.time').textContent}`);
}, 2500);
