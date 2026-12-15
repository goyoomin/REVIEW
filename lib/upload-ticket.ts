import "server-only";

import { createHmac, timingSafeEqual } from "crypto";

const TICKET_VERSION = 1;

export type UploadTicketPayload = {
  version: typeof TICKET_VERSION;
  kind: "resume" | "interview-media";
  userId: string;
  pathname: string;
  fileName: string;
  contentType: string;
  size: number;
  expiresAt: number;
  resumeId?: string;
  checksumHex?: string;
  checksumBase64?: string;
};

function getTicketSecret() {
  const secret = process.env.UPLOAD_TICKET_SECRET?.trim() || process.env.NEXTAUTH_SECRET?.trim();
  if (!secret) throw new Error("Upload ticket signing secret is not configured.");
  return secret;
}

function signPayload(payloadPart: string) {
  return createHmac("sha256", getTicketSecret()).update(payloadPart).digest("base64url");
}

export function createUploadTicket(
  payload: Omit<UploadTicketPayload, "version" | "expiresAt">,
  ttlSeconds: number
) {
  const value: UploadTicketPayload = {
    ...payload,
    version: TICKET_VERSION,
    expiresAt: Date.now() + ttlSeconds * 1000,
  };
  const payloadPart = Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
  return `${payloadPart}.${signPayload(payloadPart)}`;
}

export function verifyUploadTicket(ticket: string, expectedKind: UploadTicketPayload["kind"]) {
  const [payloadPart, signature, extra] = ticket.trim().split(".");
  if (!payloadPart || !signature || extra) throw new Error("Invalid upload ticket.");

  const expectedSignature = signPayload(payloadPart);
  const receivedBuffer = Buffer.from(signature, "utf8");
  const expectedBuffer = Buffer.from(expectedSignature, "utf8");
  if (
    receivedBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(receivedBuffer, expectedBuffer)
  ) {
    throw new Error("Invalid upload ticket.");
  }

  let payload: UploadTicketPayload;
  try {
    payload = JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8"));
  } catch {
    throw new Error("Invalid upload ticket.");
  }

  if (
    payload.version !== TICKET_VERSION ||
    payload.kind !== expectedKind ||
    !payload.userId ||
    !payload.pathname ||
    !payload.fileName ||
    !payload.contentType ||
    !Number.isFinite(payload.size) ||
    payload.size <= 0 ||
    !Number.isFinite(payload.expiresAt) ||
    payload.expiresAt <= Date.now()
  ) {
    throw new Error("Invalid or expired upload ticket.");
  }

  return payload;
}
