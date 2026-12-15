export const DEFAULT_BINARY_CONTENT_TYPE = "application/octet-stream";
export const DEFAULT_AUDIO_FILE_NAME = "audio.webm";
export const DEFAULT_MEDIA_FILE_NAME = "media";
export const DEFAULT_LIVE_RECORDING_MIME_TYPE = "video/webm";
export const VIDEO_UPLOAD_MAX_FILE_SIZE_BYTES = 100 * 1024 * 1024;
export const DEFAULT_STT_MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024;
export const DEFAULT_LIVE_ANALYSIS_TIMEOUT_MS = 5 * 60 * 1000;

export const MEDIA_MIME_PREFIX = {
  audio: "audio/",
  video: "video/",
} as const;

export const VIDEO_MEDIA_ACCEPT = "video/*";
export const AUDIO_MEDIA_ACCEPT = "audio/*";

export const LIVE_RECORDING_MIME_TYPE_CANDIDATES = [
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  DEFAULT_LIVE_RECORDING_MIME_TYPE,
] as const;

export const ALLOWED_AUDIO_EXTENSIONS = [
  "m4a",
  "mp3",
  "wav",
  "ogg",
  "oga",
  "opus",
  "aac",
  "flac",
] as const;

export const ALLOWED_VIDEO_EXTENSIONS = [
  "webm",
  "mp4",
  "mov",
  "m4v",
  "avi",
  "mkv",
] as const;

export const ALLOWED_STT_EXTENSIONS = [
  ...ALLOWED_AUDIO_EXTENSIONS,
  ...ALLOWED_VIDEO_EXTENSIONS,
] as const;

export const UPLOAD_MEDIA_ACCEPT = [
  ...ALLOWED_STT_EXTENSIONS.map((extension) => `.${extension}`),
  VIDEO_MEDIA_ACCEPT,
  AUDIO_MEDIA_ACCEPT,
].join(",");

export const EXTENSION_BY_CONTENT_TYPE: Record<string, string> = {
  "audio/aac": "aac",
  "audio/flac": "flac",
  "audio/m4a": "m4a",
  "audio/mp4": "m4a",
  "audio/mpeg": "mp3",
  "audio/ogg": "ogg",
  "audio/wav": "wav",
  "audio/webm": "webm",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
  "video/x-m4v": "m4v",
  "video/x-matroska": "mkv",
  "video/x-msvideo": "avi",
};

type MediaFileLike = {
  name: string;
  type: string;
};

export type MediaKind = "video" | "audio" | "unsupported";

function getExtensionPattern(extensions: readonly string[]) {
  return new RegExp(`\\.(${extensions.join("|")})(?:$|[?#])`, "i");
}

export function isRemoteHttpUrl(url: string) {
  return /^https?:\/\//i.test(url);
}

export function isVideoMediaSource(fileName: string, fileUrl = "") {
  return [fileName, fileUrl].some(source => getExtensionPattern(ALLOWED_VIDEO_EXTENSIONS).test(source.trim().split(/[?#]/, 1)[0]));
}

export function isAudioMediaSource(fileName: string, fileUrl = "") {
  return [fileName, fileUrl].some(source => getExtensionPattern(ALLOWED_AUDIO_EXTENSIONS).test(source.trim().split(/[?#]/, 1)[0]));
}

export function getMediaKind({
  fileName = "",
  fileUrl = "",
  contentType = "",
  blobPathname = "",
}: {
  fileName?: string;
  fileUrl?: string;
  contentType?: string;
  blobPathname?: string;
}): MediaKind {
  const normalizedContentType = contentType.trim().toLowerCase();
  if (normalizedContentType.startsWith(MEDIA_MIME_PREFIX.video)) return "video";
  if (normalizedContentType.startsWith(MEDIA_MIME_PREFIX.audio)) return "audio";
  // Persisted Blob MIME is preferred, including audio/webm and audio/mp4.
  // Without MIME, contradictory extensions are ambiguous rather than silently video.
  const sources = [blobPathname, fileUrl, fileName];
  const video = sources.some(source => isVideoMediaSource(source));
  const audio = sources.some(source => isAudioMediaSource(source));
  if (video && !audio) return "video";
  if (audio && !video) return "audio";
  return "unsupported";
}

export type StoredMediaMetadata = {
  fileName?: unknown;
  fileUrl?: unknown;
  blobUrl?: unknown;
  blobPathname?: unknown;
  blobContentType?: unknown;
  nonverbalStatus?: unknown;
  nonverbalAttemptId?: unknown;
};

export function getRecordMediaKind(record: StoredMediaMetadata): MediaKind {
  const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
  return getMediaKind({
    fileName: text(record.fileName),
    fileUrl: text(record.blobUrl) || text(record.fileUrl),
    blobPathname: text(record.blobPathname),
    contentType: text(record.blobContentType),
  });
}

export function isSupportedSttMediaFile(file: MediaFileLike) {
  if (
    file.type.startsWith(MEDIA_MIME_PREFIX.audio) ||
    file.type.startsWith(MEDIA_MIME_PREFIX.video)
  ) {
    return true;
  }

  return getExtensionPattern(ALLOWED_STT_EXTENSIONS).test(file.name);
}
