import { loadEnvConfig } from "@next/env";
import mongoose from "mongoose";

loadEnvConfig(process.cwd());

async function main() {
  const { discoverCompaniesFromOpenDart } = await import(
    "@/lib/jobs/discovery/companyDiscovery"
  );
  const result = await discoverCompaniesFromOpenDart();
  console.log(
    JSON.stringify(
      {
        ok: true,
        discoveredCompanyCount: result.companies.length,
        metrics: result.metrics,
        companies: result.companies,
      },
      null,
      2
    )
  );
}

main()
  .catch((error) => {
    console.error(
      JSON.stringify(
        {
          ok: false,
          error: error instanceof Error ? error.message : "company discovery failed",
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
