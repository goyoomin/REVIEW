import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import { toFile } from "openai/uploads";
import { getMediaKind } from "@/lib/config/media";

const maxTranscriptionBytes = 24_000_000;

export async function prepareInterviewTranscriptionFile(
  bytes: Buffer, fileName: string, contentType: string, signal?: AbortSignal,
) {
  if (bytes.length <= maxTranscriptionBytes || getMediaKind({ fileName, contentType }) !== "video") {
    return toFile(bytes, fileName, { type: contentType });
  }

  const { default: ffmpeg } = await import("ffmpeg-static");
  if (!ffmpeg) throw new Error("영상 음성 추출을 지원하지 않는 실행 환경입니다.");
  const workspace = await mkdtemp(join(tmpdir(), "review-stt-"));
  const input = join(workspace, "video");
  try {
    await writeFile(input, bytes);
    const { stdout } = await promisify(execFile)(ffmpeg, [
      "-nostdin", "-hide_banner", "-loglevel", "error",
      "-protocol_whitelist", "file,pipe",
      "-format_whitelist", "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi",
      "-i", input, "-map", "0:a:0", "-vn", "-ac", "1", "-ar", "16000",
      "-codec:a", "libmp3lame", "-b:a", "32k", "-f", "mp3", "pipe:1",
    ], { encoding: "buffer", maxBuffer: maxTranscriptionBytes, timeout: 60_000, signal, windowsHide: true });
    if (!stdout.length || stdout.length > maxTranscriptionBytes) throw new Error("Invalid extracted audio size");
    return toFile(stdout, "interview.mp3", { type: "audio/mpeg" });
  } catch {
    signal?.throwIfAborted();
    throw Object.assign(new Error("영상에서 음성을 추출하지 못했습니다. 음성이 있는 영상인지 확인하고, 영상이 너무 길면 나누어 업로드해 주세요."), { status: 422 });
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}
