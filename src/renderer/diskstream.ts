/**
 * Sends a MediaRecorder's chunks, in order, to a temp file in the main process as they
 * arrive, so a long recording or export never piles up in memory. Call this before
 * rec.start(); after the recorder stops, `finish()` resolves the token the main process
 * takes the file by, and `abort()` drops it.
 */
export async function streamToDisk(rec: MediaRecorder) {
  const token = await window.zinc.beginStream();
  let written: Promise<void> = Promise.resolve();
  let chunks = 0;
  rec.ondataavailable = (e) => {
    if (!e.data.size) return;
    const data = e.data;
    chunks++;
    written = written.then(async () => window.zinc.writeStreamChunk(token, await data.arrayBuffer()));
  };
  return {
    token,
    /** Waits for every chunk to land; null when nothing was recorded (the file is dropped). */
    async finish(): Promise<string | null> {
      try {
        await written;
      } catch (err) {
        await window.zinc.abortStream(token).catch(() => {});
        throw err;
      }
      if (chunks) return token;
      await window.zinc.abortStream(token).catch(() => {});
      return null;
    },
    async abort() {
      await written.catch(() => {});
      await window.zinc.abortStream(token).catch(() => {});
    },
  };
}
