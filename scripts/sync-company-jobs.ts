import { loadEnvConfig } from "@next/env";
import mongoose from "mongoose";

loadEnvConfig(process.cwd());

async function main() {
  if (!process.env.MONGODB_URI?.trim()) {
    throw new Error(
      "MONGODB_URI is required. Set the GitHub Actions repository secret or local .env.local."
    );
  }

  const { syncAllCompanyJobs } = await import("@/lib/jobs/sync/syncAllCompanies");
  const limit = Number(process.env.JOB_SYNC_COMPANY_LIMIT);
  const summary = await syncAllCompanyJobs({
    limit: Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : undefined,
  });

  console.log(JSON.stringify(summary, null, 2));

  if (summary.status === "FAILED") {
    process.exitCode = 1;
  }
}

main()
  .catch((error) => {
    console.error(
      JSON.stringify(
        {
          status: "FAILED",
          error: error instanceof Error ? error.message : "company job sync failed",
        },
        null,
        2
      )
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect().catch(() => undefined);
  });
