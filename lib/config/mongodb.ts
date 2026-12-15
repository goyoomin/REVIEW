export function resolveMongoDatabaseName(uri: string, override?: string) {
  const explicitName = override?.trim();
  if (explicitName) return explicitName;

  // Connections without a database path previously used REVIEW. Keep existing
  // accounts there instead of silently switching to MongoDB's "test" database.
  const databasePath = /^mongodb(?:\+srv)?:\/\/[^/?]+(?:\/([^?]*))?/.exec(uri)?.[1];
  return databasePath ? decodeURIComponent(databasePath) : "REVIEW";
}
