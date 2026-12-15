import { getServerSession } from "next-auth";

import { authOptions } from "@/lib/auth/options";
import { ANONYMOUS_RECORD_USER_ID } from "@/lib/constants/status";

export { ANONYMOUS_RECORD_USER_ID };

export type RecordOwnerContext = {
  userId: string;
  email: string;
  recordUserIds: string[];
  includeAnonymous: boolean;
};

function normalizeText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

export function shouldIncludeAnonymousRecords() {
  // Anonymous legacy records have no authenticated owner. Never expose them
  // through an authenticated user's record list or detail pages.
  return false;
}

export async function getCurrentRecordOwner(): Promise<RecordOwnerContext | null> {
  const session = await getServerSession(authOptions);
  const sessionUser = session?.user as
    | {
        id?: unknown;
        email?: unknown;
      }
    | undefined;

  const userId = normalizeText(sessionUser?.id);
  const email = normalizeText(sessionUser?.email);
  const normalizedEmail = email.toLowerCase();

  if (!userId || !email) {
    return null;
  }

  const includeAnonymous = shouldIncludeAnonymousRecords();
  const recordUserIds = Array.from(
    new Set(
      [
        userId,
        email,
        normalizedEmail,
        includeAnonymous ? ANONYMOUS_RECORD_USER_ID : "",
      ].filter(Boolean)
    )
  );

  return {
    userId,
    email: normalizedEmail || email,
    recordUserIds,
    includeAnonymous,
  };
}

export function getRecordOwnerFilter(owner: RecordOwnerContext) {
  return {
    userId: {
      $in: owner.recordUserIds,
    },
  };
}
