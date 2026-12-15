import { redirect } from "next/navigation";

import connectDB from "@/lib/mongodb";
import { getCurrentRecordOwner, getRecordOwnerFilter } from "@/lib/record-ownership";
import Transcript from "@/models/Transcript";

type BatchRecordDoc = {
  _id: { toString(): string } | string;
};

export default async function BatchInterviewResultsPage({
  params,
}: {
  params: Promise<{ batchId: string }>;
}) {
  const owner = await getCurrentRecordOwner();
  if (!owner) {
    redirect("/login?callbackUrl=/interview-results");
  }

  await connectDB();
  const { batchId } = await params;
  const ownerFilter = getRecordOwnerFilter(owner);

  let firstRecord = (await Transcript.findOne({ batchId, ...ownerFilter })
    .sort({ createdAt: 1 })
    .select("_id")
    .lean()) as BatchRecordDoc | null;

  if (!firstRecord) {
    try {
      firstRecord = (await Transcript.findOne({ _id: batchId, ...ownerFilter })
        .select("_id")
        .lean()) as BatchRecordDoc | null;
    } catch {
      firstRecord = null;
    }
  }

  if (firstRecord?._id) {
    redirect(`/interview-results/${encodeURIComponent(String(firstRecord._id))}`);
  }

  redirect("/interview-results");
}
