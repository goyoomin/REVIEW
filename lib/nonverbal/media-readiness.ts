import type { MediaKind } from "@/lib/config/media";

export type StoredMediaAvailability =
  | "idle"
  | "checking"
  | "ready"
  | "unavailable";

export function canStartStoredNonverbalAnalysis({
  recordId,
  mediaUrl,
  mediaKind,
  availability,
}: {
  recordId: string;
  mediaUrl: string;
  mediaKind: MediaKind;
  availability: StoredMediaAvailability;
}) {
  return Boolean(
    recordId.trim() &&
      mediaUrl.trim() &&
      availability === "ready" &&
      mediaKind === "video"
  );
}
