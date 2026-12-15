import "server-only";

import { randomUUID } from "crypto";

import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  type GetObjectCommandOutput,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const RESUME_KEY_PREFIX = "resumes/";

let s3Client: S3Client | null = null;

function requiredEnv(name: "AWS_REGION" | "AWS_S3_BUCKET_NAME") {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

function getS3Client() {
  s3Client ??= new S3Client({ region: requiredEnv("AWS_REGION") });
  return s3Client;
}

function normalizeKeySegment(value: string, fallback: string) {
  const normalized = value
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);

  return normalized || fallback;
}

export function canUseResumeS3Storage() {
  return Boolean(
    process.env.AWS_REGION?.trim() && process.env.AWS_S3_BUCKET_NAME?.trim()
  );
}

export function createResumeS3Key(input: {
  userId: string;
  resumeId: string;
  extension: ".pdf" | ".doc" | ".docx";
}) {
  const userId = normalizeKeySegment(input.userId, "user");
  const resumeId = normalizeKeySegment(input.resumeId, "resume");
  return `${RESUME_KEY_PREFIX}${userId}/${resumeId}-${randomUUID()}${input.extension}`;
}

export function validateResumeS3Key(key: string) {
  const normalized = key.trim();
  const segments = normalized.split("/");
  if (
    !normalized.startsWith(RESUME_KEY_PREFIX) ||
    normalized.includes("\\") ||
    segments.some((segment) => !segment || segment === "." || segment === "..")
  ) {
    throw new Error("Resume S3 key is invalid.");
  }
  return normalized;
}

export async function uploadResumeToS3(input: {
  key: string;
  body: Buffer;
  contentType: string;
}) {
  const key = validateResumeS3Key(input.key);
  await getS3Client().send(
    new PutObjectCommand({
      Bucket: requiredEnv("AWS_S3_BUCKET_NAME"),
      Key: key,
      Body: input.body,
      ContentType: input.contentType,
      ContentLength: input.body.byteLength,
      ServerSideEncryption: "AES256",
    })
  );

  return {
    key,
    contentType: input.contentType,
    size: input.body.byteLength,
  };
}

export async function createResumeUploadUrl(input: {
  key: string;
  contentType: string;
  size: number;
  checksumBase64: string;
  userId: string;
  resumeId: string;
  expiresInSeconds: number;
}) {
  const key = validateResumeS3Key(input.key);
  const command = new PutObjectCommand({
    Bucket: requiredEnv("AWS_S3_BUCKET_NAME"),
    Key: key,
    ContentType: input.contentType,
    ContentLength: input.size,
    ChecksumSHA256: input.checksumBase64,
    ServerSideEncryption: "AES256",
    Metadata: {
      owner: normalizeKeySegment(input.userId, "user"),
      resumeid: normalizeKeySegment(input.resumeId, "resume"),
    },
  });

  return getSignedUrl(getS3Client(), command, {
  expiresIn: input.expiresInSeconds,
  unhoistableHeaders: new Set(["x-amz-checksum-sha256"]),
  });
}

export async function headResumeFromS3(key: string) {
  return getS3Client().send(
    new HeadObjectCommand({
      Bucket: requiredEnv("AWS_S3_BUCKET_NAME"),
      Key: validateResumeS3Key(key),
      ChecksumMode: "ENABLED",
    })
  );
}

export async function getResumeFromS3(key: string, range?: string) {
  return getS3Client().send(
    new GetObjectCommand({
      Bucket: requiredEnv("AWS_S3_BUCKET_NAME"),
      Key: validateResumeS3Key(key),
      ...(range ? { Range: range } : {}),
    })
  );
}

export async function deleteResumeFromS3(key: string) {
  await getS3Client().send(
    new DeleteObjectCommand({
      Bucket: requiredEnv("AWS_S3_BUCKET_NAME"),
      Key: validateResumeS3Key(key),
    })
  );
  return true;
}

export async function getS3BodyBuffer(body: GetObjectCommandOutput["Body"]) {
  if (!body) throw new Error("Resume S3 object body is missing.");
  return Buffer.from(await body.transformToByteArray());
}

export function getS3BodyWebStream(body: GetObjectCommandOutput["Body"]) {
  if (!body) throw new Error("Resume S3 object body is missing.");
  return body.transformToWebStream();
}

export function getSafeS3Error(error: unknown) {
  if (typeof error !== "object" || error === null) {
    return { name: "S3Error", statusCode: null };
  }

  const value = error as {
    name?: unknown;
    $metadata?: { httpStatusCode?: unknown };
  };
  return {
    name: typeof value.name === "string" ? value.name : "S3Error",
    statusCode:
      typeof value.$metadata?.httpStatusCode === "number"
        ? value.$metadata.httpStatusCode
        : null,
  };
}

export function isMissingS3ObjectError(error: unknown) {
  if (typeof error !== "object" || error === null) return false;
  const name = (error as { name?: unknown }).name;
  return name === "NoSuchKey" || name === "NotFound";
}

export function isInvalidS3RangeError(error: unknown) {
  if (typeof error !== "object" || error === null) return false;
  const value = error as {
    name?: unknown;
    $metadata?: { httpStatusCode?: unknown };
  };
  return value.name === "InvalidRange" || value.$metadata?.httpStatusCode === 416;
}
