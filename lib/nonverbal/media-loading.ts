import { VIDEO_UPLOAD_MAX_FILE_SIZE_BYTES } from "@/lib/config/media";
import {
  ensureFiniteVideoDuration, ensureVideoReady, ensureVideoSeekable,
  NonverbalAnalyzerError,
} from "@/lib/nonverbal/browser-analyzer";

async function preflight(video: HTMLVideoElement, signal: AbortSignal) {
  await ensureVideoReady(video, signal);
  await ensureFiniteVideoDuration(video, signal);
  await ensureVideoSeekable(video, signal);
}

function httpSource(source: string) {
  try {
    const url = new URL(source, window.location.href);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

/** One bounded fallback for the SAME media source; never retry object URLs or inference. */
export async function prepareNonverbalVideo(
  video: HTMLVideoElement,
  sourceUrl: string,
  signal: AbortSignal,
): Promise<(() => void) | null> {
  try {
    await preflight(video, signal);
    return null;
  } catch (error) {
    const code = error instanceof Error ? (error as { code?: string }).code : undefined;
    const source = httpSource(sourceUrl);
    if (signal.aborted || !source || !["NETWORK_ERROR", "MEDIA_DECODE_FAILED", "DURATION_UNAVAILABLE", "NOT_SEEKABLE", "TIMEOUT"].includes(code ?? "")) throw error;
    // Do not download another source if the player has changed while loading.
    const originalSrc = video.currentSrc || video.src;
    if (httpSource(originalSrc) !== source) throw error;

    const response = await fetch(source, { credentials: "same-origin", cache: "no-store", signal });
    if (!response.ok) {
      await response.body?.cancel();
      throw new NonverbalAnalyzerError("NETWORK_ERROR", "원격 영상 다운로드에 실패했습니다.");
    }
    const limit = VIDEO_UPLOAD_MAX_FILE_SIZE_BYTES;
    const declaredSize = Number(response.headers.get("content-length"));
    if (declaredSize > limit) {
      await response.body?.cancel();
      throw new NonverbalAnalyzerError("NETWORK_ERROR", "원격 영상이 브라우저 분석용 다운로드 허용 크기를 초과했습니다.");
    }
    const reader = response.body?.getReader();
    if (!reader) throw new NonverbalAnalyzerError("EMPTY_BLOB", "원격 영상 파일이 비어 있습니다.");
    const chunks: ArrayBuffer[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > limit) throw new NonverbalAnalyzerError("NETWORK_ERROR", "원격 영상이 브라우저 분석용 다운로드 허용 크기를 초과했습니다.");
        chunks.push(new Uint8Array(value).buffer);
      }
    } catch (error) {
      await reader.cancel().catch(() => undefined);
      throw error;
    } finally { reader.releaseLock(); }
    if (!size) throw new NonverbalAnalyzerError("EMPTY_BLOB", "원격 영상 파일이 비어 있습니다.");
    signal.throwIfAborted();
    const blob = new Blob(chunks, { type: response.headers.get("content-type") || "" });
    const objectUrl = URL.createObjectURL(blob);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      if (video.src === objectUrl) { video.src = originalSrc; video.load(); }
      URL.revokeObjectURL(objectUrl);
    };
    try {
      video.src = objectUrl;
      video.load();
      await preflight(video, signal);
      return release;
    } catch (error) { release(); throw error; }
  }
}
