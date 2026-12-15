export const ACCOUNT_MARKER_KEY = "review:active-account";

export function clearAccountDrafts(session: Storage, local: Storage) {
  for (const storage of [session, local]) {
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index));
    for (const key of keys) {
      if (key?.startsWith("record:") || key === "review:interview-goal") {
        storage.removeItem(key);
      }
    }
  }
}
