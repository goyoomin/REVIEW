import { createHash } from "crypto";

import { del, get } from "@vercel/blob";
import { ObjectId } from "mongodb";

import { getResumeFromS3, getS3BodyBuffer } from "@/lib/aws/s3";
import { DEFAULT_BINARY_CONTENT_TYPE } from "@/lib/config/media";
import { RESUME_UPLOAD_CONFIG } from "@/lib/config/resume";

const RESUME_BLOB_PREFIX = "resumes";
const MAX_SAFE_FILE_NAME_LENGTH = 180;

type RawRecord = Record<string, unknown>;

export type RawResumeItem = RawRecord & {
  _id?: unknown;
  fileName?: unknown;
  mimeType?: unknown;
  contentType?: unknown;
  size?: unknown;
  data?: unknown;
  storage?: unknown;
  s3Key?: unknown;
  blobPathname?: unknown;
  blobAccess?: unknown;
  blobContentType?: unknown;
  blobSize?: unknown;
  checksum?: unknown;
  uploadedAt?: unknown;
  generatedQuestions?: unknown;
  questionsGeneratedAt?: unknown;
};

export type ResumeFilePayload = {
  fileName: string;
  mimeType: string;
  buffer: Buffer;
};

export type ResumeUploadMetadataValidation = {
  ok: true;
  fileName: string;
  extension: ".pdf" | ".doc" | ".docx";
  mimeType: string;
} | {
  ok: false;
  message: string;
};

export type ResumeUploadValidation =
  | (Extract<ResumeUploadMetadataValidation, { ok: true }> & { checksum: string })
  | Extract<ResumeUploadMetadataValidation, { ok: false }>;

export function isRecord(value: unknown): value is RawRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function toRecord(value: unknown): RawRecord {
  return isRecord(value) ? value : {};
}

function safeString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

export function getResumeId(item: RawResumeItem) {
  return String(item?._id ?? "");
}

export function getResumeFileName(item: RawResumeItem) {
  return safeString(item.fileName);
}

export function getResumeMimeType(item: RawResumeItem) {
  return (
    safeString(item.mimeType) ||
    safeString(item.contentType) ||
    safeString(item.blobContentType) ||
    DEFAULT_BINARY_CONTENT_TYPE
  );
}

export function getResumeSize(item: RawResumeItem) {
  const size = Number(item.size ?? item.blobSize ?? 0);
  return Number.isFinite(size) && size > 0 ? size : 0;
}

export function getResumeStorage(item: RawResumeItem): "s3" | "blob" | "mongodb" {
  if (safeString(item.storage) === "s3" || safeString(item.s3Key)) {
    return "s3";
  }
  return safeString(item.storage) === "blob" || safeString(item.blobPathname)
    ? "blob"
    : "mongodb";
}

function hasLegacyData(item: RawResumeItem) {
  return Boolean(item.data);
}

function hasBlobData(item: RawResumeItem) {
  return Boolean(safeString(item.blobPathname));
}

function hasS3Data(item: RawResumeItem) {
  return Boolean(safeString(item.s3Key));
}

function isResumeLike(value: unknown): value is RawResumeItem {
  if (!isRecord(value)) return false;
  return Boolean(safeString(value.fileName)) &&
    (Boolean(value._id) || hasLegacyData(value) || hasBlobData(value) || hasS3Data(value));
}

export function getResumeItemsFromRawUser(user: unknown) {
  const rawUser = toRecord(user);
  const resumes = Array.isArray(rawUser.resumes) ? rawUser.resumes.filter(isResumeLike) : [];

  if (resumes.length > 0) {
    return resumes;
  }

  const legacyResume = isRecord(rawUser.resume) ? rawUser.resume : null;
  if (isResumeLike(legacyResume)) {
    return [legacyResume];
  }

  return [];
}

export function normalizeResumeItems(items: RawResumeItem[]) {
  return items.map((item) => {
    const storage = getResumeStorage(item);

    return {
      _id: item._id ?? new ObjectId(),
      fileName: getResumeFileName(item),
      mimeType: getResumeMimeType(item),
      size: getResumeSize(item),
      storage,
      s3Key: storage === "s3" ? safeString(item.s3Key) : "",
      blobPathname: safeString(item.blobPathname),
      blobAccess: storage === "blob" ? "private" : "",
      blobContentType: safeString(item.blobContentType) || getResumeMimeType(item),
      blobSize: Number(item.blobSize ?? item.size ?? 0) || 0,
      checksum: safeString(item.checksum),
      data: storage === "mongodb" ? item.data ?? null : null,
      uploadedAt: item.uploadedAt ?? new Date(),
      generatedQuestions: item.generatedQuestions ?? null,
      questionsGeneratedAt: item.questionsGeneratedAt ?? null,
    };
  });
}

export function formatResumeItem(item: RawResumeItem) {
  const questionsGeneratedAt =
    item.questionsGeneratedAt instanceof Date
      ? item.questionsGeneratedAt.toISOString()
      : typeof item.questionsGeneratedAt === "string"
        ? item.questionsGeneratedAt
        : null;

  return {
    id: getResumeId(item),
    fileName: getResumeFileName(item),
    mimeType: getResumeMimeType(item),
    contentType: getResumeMimeType(item),
    size: getResumeSize(item),
    uploadedAt:
      item.uploadedAt instanceof Date
        ? item.uploadedAt.toISOString()
        : typeof item.uploadedAt === "string"
          ? item.uploadedAt
          : null,
    hasGeneratedQuestions: Boolean(item.generatedQuestions),
    questionsGeneratedAt,
  };
}

export type ResumeMeta = ReturnType<typeof formatResumeItem>;

export function sortResumeMeta(resumes: ResumeMeta[]) {
  return resumes.sort((a, b) => {
    const left = a.uploadedAt ? new Date(a.uploadedAt).getTime() : 0;
    const right = b.uploadedAt ? new Date(b.uploadedAt).getTime() : 0;
    return right - left;
  });
}

function getExtension(fileName: string) {
  const normalized = fileName.toLowerCase();
  const dotIndex = normalized.lastIndexOf(".");
  return dotIndex >= 0 ? normalized.slice(dotIndex) : "";
}

function hasUnsafeFileNameCharacters(fileName: string) {
  return /[\\/:\0-\x1f\x7f]/.test(fileName) || fileName.includes("\uFFFD");
}

function getDisplayFileName(fileName: string) {
  return fileName.split(/[\\/]/).pop()?.trim() ?? "";
}

function getChecksum(buffer: Buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function startsWithBytes(buffer: Buffer, bytes: number[]) {
  if (buffer.length < bytes.length) return false;
  return bytes.every((byte, index) => buffer[index] === byte);
}

export function hasExpectedResumeMagicBytes(buffer: Buffer, extension: string) {
  if (extension === ".pdf") {
    return buffer.subarray(0, 5).toString("ascii") === "%PDF-";
  }

  if (extension === ".docx") {
    return startsWithBytes(buffer, [0x50, 0x4b, 0x03, 0x04]) ||
      startsWithBytes(buffer, [0x50, 0x4b, 0x05, 0x06]) ||
      startsWithBytes(buffer, [0x50, 0x4b, 0x07, 0x08]);
  }

  if (extension === ".doc") {
    return startsWithBytes(buffer, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  }

  return false;
}

function isExpectedMimeType(mimeType: string, extension: string) {
  const normalized = mimeType.toLowerCase();
  if (!normalized || normalized === DEFAULT_BINARY_CONTENT_TYPE) return true;
  if (extension === ".pdf") return normalized === "application/pdf";
  if (extension === ".doc") return normalized === "application/msword";
  if (extension === ".docx") {
    return normalized ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  }
  return false;
}

export function validateResumeUploadMetadata(input: {
  fileName: string;
  mimeType: string;
  size: number;
}): ResumeUploadMetadataValidation {
  const fileName = getDisplayFileName(input.fileName);
  const extension = getExtension(fileName) as ".pdf" | ".doc" | ".docx";
  const mimeType = input.mimeType || DEFAULT_BINARY_CONTENT_TYPE;

  if (!fileName) {
    return { ok: false, message: "파일 이름이 필요합니다." };
  }

  if (fileName.length > MAX_SAFE_FILE_NAME_LENGTH || hasUnsafeFileNameCharacters(fileName)) {
    return { ok: false, message: "파일 이름에 사용할 수 없는 문자가 포함되어 있습니다." };
  }

  if (input.size <= 0) {
    return { ok: false, message: "빈 파일은 업로드할 수 없습니다." };
  }

  if (input.size > RESUME_UPLOAD_CONFIG.maxFileSizeBytes) {
    return {
      ok: false,
      message: `파일 크기는 ${RESUME_UPLOAD_CONFIG.maxFileSizeLabel} 이하여야 합니다.`,
    };
  }

  if (!RESUME_UPLOAD_CONFIG.allowedExtensions.includes(extension)) {
    return { ok: false, message: "PDF, DOC, DOCX 파일만 업로드할 수 있습니다." };
  }

  if (!isExpectedMimeType(mimeType, extension)) {
    return { ok: false, message: "허용되지 않은 이력서 파일 형식입니다." };
  }

  return {
    ok: true,
    fileName,
    extension,
    mimeType,
  };
}

export function validateResumeUpload(input: {
  fileName: string;
  mimeType: string;
  size: number;
  buffer: Buffer;
}): ResumeUploadValidation {
  const metadata = validateResumeUploadMetadata(input);
  if (!metadata.ok) return metadata;

  if (input.buffer.length !== input.size) {
    return { ok: false, message: "파일 크기 정보가 실제 내용과 일치하지 않습니다." };
  }

  if (!hasExpectedResumeMagicBytes(input.buffer, metadata.extension)) {
    return { ok: false, message: "파일 내용이 확장자와 일치하지 않습니다." };
  }

  return { ...metadata, checksum: getChecksum(input.buffer) };
}

export function canUsePrivateResumeBlobStorage() {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN?.trim());
}

export async function deleteResumeBlob(pathname: string) {
  if (!canUsePrivateResumeBlobStorage()) return false;
  const normalized = pathname.trim();
  if (!normalized || !normalized.startsWith(`${RESUME_BLOB_PREFIX}/`)) return false;
  await del(normalized);
  return true;
}

export async function getResumeBlob(pathname: string, ifNoneMatch?: string) {
  if (!canUsePrivateResumeBlobStorage()) return null;
  const normalized = pathname.trim();
  if (!normalized || !normalized.startsWith(`${RESUME_BLOB_PREFIX}/`)) return null;

  return get(normalized, {
    access: "private",
    ifNoneMatch,
    useCache: false,
  });
}

export function getResumeBuffer(data: unknown) {
  if (Buffer.isBuffer(data)) return data;

  if (data instanceof Uint8Array) {
    return Buffer.from(data);
  }

  const dataRecord = toRecord(data);
  if (dataRecord.buffer instanceof Uint8Array) {
    return Buffer.from(dataRecord.buffer);
  }

  if (typeof data === "string") {
    return Buffer.from(data);
  }

  return null;
}

export async function getResumeFilePayload(item: RawResumeItem): Promise<ResumeFilePayload | null> {
  const fileName = getResumeFileName(item);
  const mimeType = getResumeMimeType(item);

  if (!fileName) return null;

  if (getResumeStorage(item) === "s3") {
    const key = safeString(item.s3Key);
    if (!key) return null;
    const object = await getResumeFromS3(key);
    return {
      fileName,
      mimeType: object.ContentType || mimeType,
      buffer: await getS3BodyBuffer(object.Body),
    };
  }

  if (getResumeStorage(item) === "blob") {
    const pathname = safeString(item.blobPathname);
    const blob = await getResumeBlob(pathname);
    if (!blob) return null;

    const arrayBuffer = await new Response(blob.stream).arrayBuffer();
    return {
      fileName,
      mimeType: blob.blob.contentType || mimeType,
      buffer: Buffer.from(arrayBuffer),
    };
  }

  const buffer = getResumeBuffer(item.data);
  return buffer ? { fileName, mimeType, buffer } : null;
}
