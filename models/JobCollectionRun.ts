import { Schema, model, models } from "mongoose";

const JobCollectionRunSchema = new Schema(
  {
    status: {
      type: String,
      enum: ["SUCCESS", "PARTIAL_SUCCESS", "FAILED"],
      required: true,
      index: true,
    },
    startedAt: { type: Date, required: true },
    finishedAt: { type: Date, required: true },
    targetActiveCompanyCount: { type: Number, default: null, min: 0 },
    selectedCompanyCount: { type: Number, default: 0, min: 0 },
    skippedAfterTargetCount: { type: Number, default: 0, min: 0 },
    activeCompanyCount: { type: Number, default: 0, min: 0 },
    activePostingCount: { type: Number, default: 0, min: 0 },
    companyCount: { type: Number, default: 0, min: 0 },
    successCount: { type: Number, default: 0, min: 0 },
    partialSuccessCount: { type: Number, default: 0, min: 0 },
    failedCount: { type: Number, default: 0, min: 0 },
    discoveredCount: { type: Number, default: 0, min: 0 },
    insertedCount: { type: Number, default: 0, min: 0 },
    updatedCount: { type: Number, default: 0, min: 0 },
    unchangedCount: { type: Number, default: 0, min: 0 },
    invalidCount: { type: Number, default: 0, min: 0 },
    expiredCandidateCount: { type: Number, default: 0, min: 0 },
    metrics: {
      openDartListedCompanyCount: { type: Number, default: 0, min: 0 },
      openDartCompanyCheckedCount: { type: Number, default: 0, min: 0 },
      jobCompanyUpsertedCount: { type: Number, default: 0, min: 0 },
      officialHomepageFoundCount: { type: Number, default: 0, min: 0 },
      officialHomepageRequestSuccessCount: { type: Number, default: 0, min: 0 },
      robotsAllowedCount: { type: Number, default: 0, min: 0 },
      careerCandidateCount: { type: Number, default: 0, min: 0 },
      atsDetectionCount: { type: Number, default: 0, min: 0 },
      jsonLdJobPostingCount: { type: Number, default: 0, min: 0 },
      htmlCandidateCount: { type: Number, default: 0, min: 0 },
      playwrightJobPostingCount: { type: Number, default: 0, min: 0 },
      validationFailureCount: { type: Number, default: 0, min: 0 },
      mongoUpsertSuccessCount: { type: Number, default: 0, min: 0 },
    },
    errors: {
      type: [
        {
          code: { type: String, default: "" },
          message: { type: String, default: "" },
          url: { type: String, default: "" },
          statusCode: { type: Number, default: null },
        },
      ],
      default: [],
    },
    results: { type: [Schema.Types.Mixed], default: [] },
  },
  {
    timestamps: true,
    collection: "job_collection_runs",
    suppressReservedKeysWarning: true,
  }
);

JobCollectionRunSchema.index({ startedAt: -1 });

const JobCollectionRun =
  models.JobCollectionRun || model("JobCollectionRun", JobCollectionRunSchema);

export default JobCollectionRun;
