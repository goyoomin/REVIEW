import { DEFAULT_STT_MAX_FILE_SIZE_BYTES } from "@/lib/config/media";

export const LIVE_RECORDING_GUARD = {
  warningFileSizeBytes: Math.floor(DEFAULT_STT_MAX_FILE_SIZE_BYTES * 0.8),
  stopFileSizeBytes: Math.floor(DEFAULT_STT_MAX_FILE_SIZE_BYTES * 0.94),
  maximumRecordedSeconds: 180,
  videoBitsPerSecond: 900_000,
  audioBitsPerSecond: 64_000,
} as const;

export type LiveRecordingGuardState =
  | { level: "safe"; reason: null }
  | { level: "warning"; reason: "size" }
  | { level: "stop"; reason: "size" | "duration" };

export function getLiveRecordingGuardState({
  recordedBytes,
  recordedSeconds,
}: {
  recordedBytes: number;
  recordedSeconds: number;
}): LiveRecordingGuardState {
  if (recordedBytes >= LIVE_RECORDING_GUARD.stopFileSizeBytes) {
    return { level: "stop", reason: "size" };
  }
  if (recordedSeconds >= LIVE_RECORDING_GUARD.maximumRecordedSeconds) {
    return { level: "stop", reason: "duration" };
  }
  if (recordedBytes >= LIVE_RECORDING_GUARD.warningFileSizeBytes) {
    return { level: "warning", reason: "size" };
  }
  return { level: "safe", reason: null };
}
