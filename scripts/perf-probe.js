// Dev probe (run through ZINC_SNAPSHOT_JS): opens the newest project, plays it and
// reports how smoothly the preview is drawn.
document.querySelector('.project-card').click();
setTimeout(() => {
  const v = document.querySelector('video');
  document.querySelector('.icon-btn.big').click();
  const deltas = [];
  const videoSteps = [];
  let last = performance.now();
  let lastVideo = v.currentTime;
  const loop = (t) => {
    deltas.push(t - last);
    last = t;
    videoSteps.push(v.currentTime - lastVideo);
    lastVideo = v.currentTime;
    if (deltas.length < 240) return requestAnimationFrame(loop);
    const s = [...deltas].sort((a, b) => a - b);
    const c = document.querySelector('canvas');
    const stalled = videoSteps.filter((x) => x === 0).length;
    console.log(`PERF canvas ${c.width}x${c.height} raf median ${s[120].toFixed(1)}ms p90 ${s[216].toFixed(1)}ms max ${s[239].toFixed(1)}ms; video time stalled on ${stalled} of 240 frames`);
  };
  requestAnimationFrame(loop);
}, 2500);
