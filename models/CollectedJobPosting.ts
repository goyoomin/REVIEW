import { Schema, model, models } from "mongoose";

import {
  JOB_POSTING_STATUSES,
  JOB_SOURCE_TYPES,
} from "@/lib/jobs/types";

const MAX_DESCRIPTION_LENGTH = 12000;

const CollectedJobPostingSchema = new Schema(
  {
    provider: {
      type: String,
      enum: JOB_SOURCE_TYPES,
      required: true,
      index: true,
    },
    sourceName: { type: String, required: true, trim: true },
    sourceUrl: { type: String, required: true, trim: true },
    normalizedSourceUrl: { type: String, required: true, trim: true },
    externalId: { type: String, default: "", trim: true, index: true },
    companyName: { type: String, required: true, trim: true, index: true },
    companyDomain: { type: String, default: "", trim: true, lowercase: true, index: true },
    title: { type: String, required: true, trim: true, index: true },
    jobCategory: { type: String, default: "", trim: true },
    employmentType: { type: String, default: "", trim: true },
    experienceLevel: { type: String, default: "", trim: true },
    recruitmentType: { type: String, default: "", trim: true },
    location: { type: String, default: "", trim: true },
    responsibilities: { type: [String], default: [] },
    requirements: { type: [String], default: [] },
    preferredQualifications: { type: [String], default: [] },
    skills: { type: [String], default: [] },
    descriptionText: {
      type: String,
      default: "",
      trim: true,
      maxlength: MAX_DESCRIPTION_LENGTH,
    },
    postedAt: { type: Date, default: null },
    deadline: { type: Date, default: null, index: true },
    status: {
      type: String,
      enum: JOB_POSTING_STATUSES,
      default: "UNKNOWN",
      index: true,
    },
    contentHash: { type: String, required: true, trim: true, index: true },
    applicationUrl: { type: String, default: "", trim: true },
    remoteType: { type: String, default: "", trim: true },
    salaryText: { type: String, default: "", trim: true },
    rawSourceUpdatedAt: { type: Date, default: null },
    locale: { type: String, default: "", trim: true },
    country: { type: String, default: "", trim: true },
    firstCollectedAt: { type: Date, required: true },
    lastCollectedAt: { type: Date, required: true },
    lastSeenAt: { type: Date, required: true, index: true },
    lastCheckedAt: { type: Date, required: true },
    consecutiveFailureCount: { type: Number, default: 0, min: 0 },
    collectionErrorCode: { type: String, default: "", trim: true },
    collectionErrorMessage: { type: String, default: "", trim: true },
  },
  {
    timestamps: true,
    collection: "collected_job_postings",
  }
);

CollectedJobPostingSchema.index(
  { provider: 1, externalId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      externalId: { $type: "string", $gt: "" },
    },
  }
);
CollectedJobPostingSchema.index(
  { normalizedSourceUrl: 1 },
  { unique: true }
);
CollectedJobPostingSchema.index({ status: 1, deadline: 1 });
CollectedJobPostingSchema.index({
  companyName: "text",
  title: "text",
  jobCategory: "text",
  location: "text",
});

const CollectedJobPosting =
  models.CollectedJobPosting ||
  model("CollectedJobPosting", CollectedJobPostingSchema);

export default CollectedJobPosting;
