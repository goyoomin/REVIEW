import { loadEnvConfig } from "@next/env";
import mongoose from "mongoose";
import { setTimeout as sleep } from "node:timers/promises";

loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");

async function main() {
  const { claimUploadAnalysis, advanceUploadAnalysis, renewUploadAnalysisLease } = await import("@/lib/upload-analysis-queue");
  const { runUploadAnalysisStage } = await import("@/lib/run-upload-analysis-stage");
  let stop = false;
  process.once("SIGINT", () => { stop = true; });
  process.once("SIGTERM", () => { stop = true; });

  console.info("Upload analysis worker ready.");
  while (!stop) {
    try {
      const job = await claimUploadAnalysis();
      if (!job) {
        await sleep(3000);
        continue;
      }

      const cancellation = new AbortController();
      const timeout = setTimeout(() => cancellation.abort(), 20 * 60_000);
      const heartbeat = setInterval(() => {
        void renewUploadAnalysisLease(job._id, job.leaseToken ?? "")
          .then(ok => { if (!ok) cancellation.abort(); })
          .catch(() => cancellation.abort());
      }, 30_000);
      try {
        const groups = await runUploadAnalysisStage(job, cancellation.signal);
        cancellation.signal.throwIfAborted();
        await advanceUploadAnalysis(job, "success", new Date(), groups);
      } catch (error) {
        console.error(`Upload analysis ${job.stage} failed:`, error instanceof Error ? error.name : "UnknownError");
        await advanceUploadAnalysis(job, "retry");
      } finally {
        clearInterval(heartbeat);
        clearTimeout(timeout);
      }
    } catch (error) {
      console.error("Upload analysis queue unavailable:", error instanceof Error ? error.name : "UnknownError");
      await sleep(5000);
    }
  }
}

main().catch(error => {
  console.error("Upload analysis worker stopped:", error instanceof Error ? error.name : "UnknownError");
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());
