import { createHash } from "node:crypto";

export const FINGERPRINT_CHUNK_BYTES = 1024 * 1024;

/** Hash the already-loaded STT bytes, not the name, URL, or a client claim.
 * subarray creates views: hashing adds bounded working memory, not a second file copy.
 */
export function fingerprintInput(
  bytes: Uint8Array,
  mimeType: string,
  mimeSource: "blob_metadata" | "multipart_header",
  hashFactory = createHash,
) {
  const base = {
    algorithm: "SHA-256", byteSize: bytes.byteLength,
    mimeType: mimeType.trim().toLowerCase() || "application/octet-stream",
    mimeSource, computedAt: new Date().toISOString(),
    verification: "server_bytes",
  };
  try {
    const hash = hashFactory("sha256");
    for (let offset = 0; offset < bytes.byteLength; offset += FINGERPRINT_CHUNK_BYTES) {
      hash.update(bytes.subarray(offset, Math.min(bytes.byteLength, offset + FINGERPRINT_CHUNK_BYTES)));
    }
    return { ...base, status: "VERIFIED", sha256: hash.digest("hex"), failureCode: null };
  } catch {
    return { ...base, status: "FAILED", verification: "unverified", sha256: null, failureCode: "HASH_COMPUTATION_FAILED" };
  }
}
