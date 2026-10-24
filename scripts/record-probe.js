// Dev probe (run through ZINC_SNAPSHOT_JS): records ~4 s of the primary display with
// system audio and no mic through the normal flow, then reports what was saved.
(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await window.zinc.beginRecording({ kind: 'screen', displayId: '', micId: '', systemAudio: true, countdown: 0 });
  await wait(4000);
  window.zinc.requestStop();
  await wait(5000);
  const [p] = await window.zinc.listProjects();
  const { project, mime, video } = await window.zinc.loadProject(p.id);
  console.log(
    `RECORD id ${p.id} mime ${mime} bytes ${video.byteLength} duration ${project.duration.toFixed(2)} ` +
      `cursorHidden ${project.cursorHidden} samples ${project.cursor.length} file ${project.videoFile}`,
  );
})();
