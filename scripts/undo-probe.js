// Dev probe (run through ZINC_SNAPSHOT_JS): cuts out the middle of the newest project,
// then undoes and redoes, reporting the clips and total length after each step.
document.querySelector('.project-card').click();
setTimeout(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const v = document.querySelector('video');
  const key = (k, extra = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...extra }));
  const state = () => `${document.querySelectorAll('.clip').length} clips, ${document.querySelector('.time .muted').textContent.trim()}`;
  const log = [];
  for (const t of [5, 9]) {
    v.currentTime = t;
    await wait(700);
    key('s');
    await wait(700);
  }
  log.push(`cut: ${state()}`);
  document.querySelectorAll('.clip')[1].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  window.dispatchEvent(new PointerEvent('pointerup'));
  await wait(700);
  key('Delete');
  await wait(700);
  log.push(`delete: ${state()}`);
  key('z', { ctrlKey: true });
  await wait(500);
  log.push(`undo: ${state()}`);
  key('z', { ctrlKey: true });
  await wait(500);
  key('z', { ctrlKey: true });
  await wait(500);
  log.push(`undo x3: ${state()}`);
  key('y', { ctrlKey: true });
  await wait(500);
  key('y', { ctrlKey: true });
  await wait(500);
  key('y', { ctrlKey: true });
  await wait(500);
  log.push(`redo x3: ${state()}`);
  console.log(`UNDO ${log.join(' | ')}`);
}, 2500);
