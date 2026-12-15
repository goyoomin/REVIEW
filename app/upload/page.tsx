import { redirect } from "next/navigation";

export default function LegacyUploadRedirectPage() {
  redirect("/record/upload/step1");
}