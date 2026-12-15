export function finiteMediaDuration(media: Pick<HTMLMediaElement, "duration">) {
  return Number.isFinite(media.duration) && media.duration > 0 ? media.duration : 0;
}

// MediaRecorder WebM often has no duration header. Seeking to its tail makes
// the browser scan the complete recording, including answers after a pause.
export function resolveMediaDuration(media: HTMLMediaElement, signal?: AbortSignal): Promise<number> {
  if (signal?.aborted) return Promise.reject(new DOMException("Aborted", "AbortError"));
  const known = finiteMediaDuration(media);
  if (known) return Promise.resolve(known);
  const originalTime = Number.isFinite(media.currentTime) ? media.currentTime : 0;

  return new Promise((resolve, reject) => {
    let probing = false;
    let settled = false;
    const cleanup = () => {
      clearTimeout(timeout);
      for (const event of ["loadedmetadata", "durationchange", "seeked", "loadeddata"]) {
        media.removeEventListener(event, check);
      }
      media.removeEventListener("error", fail);
      signal?.removeEventListener("abort", abort);
    };
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      const duration = finiteMediaDuration(media);
      if (probing && !signal?.aborted) {
        try { media.currentTime = Math.min(originalTime, duration || originalTime); } catch { /* Source may have changed. */ }
      }
      if (error) reject(error); else resolve(duration);
    };
    const check = () => {
      if (finiteMediaDuration(media)) { finish(); return; }
      if (media.readyState >= 1 && !probing) {
        probing = true;
        try { media.currentTime = 1e101; } catch { finish(); }
      }
    };
    const fail = () => finish(new Error("미디어 길이를 확인하지 못했습니다."));
    const abort = () => finish(new DOMException("Aborted", "AbortError"));
    const timeout = setTimeout(() => finish(), 15_000);
    for (const event of ["loadedmetadata", "durationchange", "seeked", "loadeddata"]) {
      media.addEventListener(event, check);
    }
    media.addEventListener("error", fail);
    signal?.addEventListener("abort", abort, { once: true });
    check();
  });
}
