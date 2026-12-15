import { loadEnvConfig } from "@next/env";
import mongoose from "mongoose";
loadEnvConfig(process.cwd());
async function main() {
  const { retryPendingDeletions } = await import("@/lib/deletion-outbox");
  const result = await retryPendingDeletions();
  console.log(JSON.stringify(result));
  if (result.pending > 0) process.exitCode = 1;
}
main().catch(error => {
  console.error("[deletion-outbox] Worker failed", { errorType: error instanceof Error ? error.name : "UnknownError" });
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());
