import connectDB from "@/lib/mongodb";
import CollectedJobPosting from "@/models/CollectedJobPosting";

export async function expireCompanyJobs(options: { now?: Date } = {}) {
  await connectDB();

  const now = options.now ?? new Date();
  const deadlineCutoff = new Date(now);
  deadlineCutoff.setUTCHours(0, 0, 0, 0);
  const result = await CollectedJobPosting.collection.updateMany(
    {
      provider: { $ne: "PUBLIC_DATA_API" },
      status: { $ne: "EXPIRED" },
      deadline: { $type: "date", $lt: deadlineCutoff },
    },
    {
      $set: {
        status: "EXPIRED",
        lastCheckedAt: now,
      },
    }
  );

  return { expiredCount: result.modifiedCount };
}
