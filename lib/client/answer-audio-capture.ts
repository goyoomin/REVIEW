export type AnswerAudioCapture = { stop: () => Promise<Blob | null> };

// Each answer gets its own container header. Slicing the interview's WebM
// chunks would produce undecodable files after the first answer.
export function captureAnswerAudio(stream: MediaStream): AnswerAudioCapture {
  const audioStream = new MediaStream(stream.getAudioTracks());
  const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"]
    .find((type) => MediaRecorder.isTypeSupported(type));
  const recorder = new MediaRecorder(audioStream, {
    ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 64_000,
  });
  const chunks: Blob[] = [];
  let finish: (blob: Blob | null) => void = () => undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const result = new Promise<Blob | null>((resolve) => {
    finish = (blob) => { clearTimeout(timeout); resolve(blob); };
  });
  let stopped = false;
  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  };
  recorder.onstop = () => {
    const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || "audio/webm" });
    finish(blob.size > 0 ? blob : null);
  };
  recorder.onerror = () => {
    finish(null);
    if (recorder.state !== "inactive") recorder.stop();
  };
  recorder.start(250);
  return {
    stop() {
      if (!stopped) {
        stopped = true;
        if (recorder.state !== "inactive") {
          timeout = setTimeout(() => finish(null), 3000);
          try { recorder.stop(); } catch { finish(null); }
        }
      }
      return result;
    },
  };
}
