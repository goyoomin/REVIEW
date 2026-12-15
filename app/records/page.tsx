import { redirect } from "next/navigation";

export default function LegacyRecordsRedirectPage() {
  redirect("/interview-results");
}
