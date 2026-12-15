import type { JobCollector, JobSource, NormalizedJobPosting } from "@/lib/jobs/types";
import { JobCollectionError } from "@/lib/jobs/security/urlSafety";

export const workableCollector: JobCollector = {
  name: "WORKABLE",
  supports(source: JobSource) {
    return source.atsType === "WORKABLE" && Boolean(source.atsIdentifier);
  },
  async collect(): Promise<NormalizedJobPosting[]> {
    throw new JobCollectionError(
      "UNSUPPORTED_ATS",
      "Workable official REST API requires customer API credentials; generic public collection is disabled."
    );
  },
};
