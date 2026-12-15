import { redirect } from "next/navigation";

export default async function RecordDetail({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  redirect(`/interview-results/${encodeURIComponent(id)}`);
}
