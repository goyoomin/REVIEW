import { randomUUID } from "crypto";

import { del, get, head, put } from "@vercel/blob";

import {
  DEFAULT_BINARY_CONTENT_TYPE,
  DEFAULT_MEDIA_FILE_NAME,
  EXTENSION_BY_CONTENT_TYPE,
} from "@/lib/config/media";
import { ANONYMOUS_RECORD_USER_ID } from "@/lib/constants/status";

const ORIGINAL_MEDIA_PREFIX = "original-media";

type UploadOriginalMediaInput = {
  file: File;
  body: Buffer;
  userId: string;
  recordId: string;
};

type OriginalMediaFileLike = {
  name: string;
  type: string;
};

export type UploadedOriginalMedia = {
  pathname: string;
  access: "private";
  contentType: string;
  size: number;
};

export type GetOriginalMediaInput = {
  locator: string;
  access: "public" | "private";
  range?: string;
  ifNoneMatch?: string;
};

function normalizeSegment(value: string, fallback: string) {
  const normalized = value
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);

  return normalized || fallback;
}

function getBaseName(fileName: string) {
  const name = fileName.split(/[\\/]/).pop()?.trim() || DEFAULT_MEDIA_FILE_NAME;
  return name.replace(/\.[^.]+$/, "") || DEFAULT_MEDIA_FILE_NAME;
}

function getExtension(fileName: string, contentType: string) {
  const extension = fileName.match(/\.([a-zA-Z0-9]+)$/)?.[1]?.toLowerCase();
  if (extension) return extension;

  return EXTENSION_BY_CONTENT_TYPE[contentType.toLowerCase()] ?? "bin";
}

export function createOriginalMediaPathname(input: {
  file: OriginalMediaFileLike;
  userId: string;
  recordId: string;
}) {
  const contentType = input.file.type || DEFAULT_BINARY_CONTENT_TYPE;
  const extension = getExtension(input.file.name, contentType);
  const safeUserId = normalizeSegment(input.userId, ANONYMOUS_RECORD_USER_ID);
  const safeRecordId = normalizeSegment(input.recordId, "record");
  const safeBaseName = normalizeSegment(
    getBaseName(input.file.name),
    DEFAULT_MEDIA_FILE_NAME
  );
  return [
    ORIGINAL_MEDIA_PREFIX,
    safeUserId,
    safeRecordId,
    `${Date.now()}-${randomUUID()}-${safeBaseName}.${extension}`,
  ].join("/");
}

export function canUploadOriginalMediaToBlob() {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN?.trim());
}

export async function uploadOriginalMediaToBlob({
  file,
  body,
  userId,
  recordId,
}: UploadOriginalMediaInput): Promise<UploadedOriginalMedia | null> {
  if (!canUploadOriginalMediaToBlob()) {
    return null;
  }

  const contentType = file.type || DEFAULT_BINARY_CONTENT_TYPE;
  const pathname = createOriginalMediaPathname({ file, userId, recordId });

  const blob = await put(pathname, body, {
    access: "private",
    addRandomSuffix: false,
    contentType,
    multipart: body.byteLength >= 8 * 1024 * 1024,
  });

  return {
    pathname: blob.pathname,
    access: "private",
    contentType: blob.contentType || contentType,
    size: body.byteLength,
  };
}

export async function headOriginalMediaFromBlob(locator: string) {
  if (!canUploadOriginalMediaToBlob()) return null;
  const normalized = locator.trim();
  if (!normalized.startsWith(`${ORIGINAL_MEDIA_PREFIX}/`)) return null;
  return head(normalized);
}

export async function getOriginalMediaFromBlob({
  locator,
  access,
  range,
  ifNoneMatch,
}: GetOriginalMediaInput) {
  if (!canUploadOriginalMediaToBlob()) {
    return null;
  }

  const normalizedLocator = locator.trim();
  if (!normalizedLocator) {
    return null;
  }

  const headers: Record<string, string> = {};
  if (range?.trim()) {
    headers.Range = range.trim();
  }

  return get(normalizedLocator, {
    access,
    ifNoneMatch,
    useCache: access === "private" ? false : undefined,
    headers: Object.keys(headers).length > 0 ? headers : undefined,
  });
}

export async function deleteOriginalMediaFromBlob(locator: string) {
  if (!canUploadOriginalMediaToBlob()) {
    return false;
  }

  const normalizedLocator = locator.trim();
  if (!normalizedLocator) {
    return false;
  }

  await del(normalizedLocator);
  return true;
}
