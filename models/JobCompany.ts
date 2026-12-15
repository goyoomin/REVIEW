import { Schema, model, models } from "mongoose";

import { ATS_TYPES } from "@/lib/jobs/types";

const JobCompanySchema = new Schema(
  {
    opendartCorpCode: { type: String, default: "", trim: true },
    companyName: { type: String, required: true, trim: true, index: true },
    stockCode: { type: String, default: "", trim: true, index: true },
    industryCode: { type: String, default: "", trim: true, index: true },
    priorityScore: { type: Number, default: 0, index: true },
    officialHomepageUrl: { type: String, default: "", trim: true },
    normalizedDomain: { type: String, default: "", trim: true, lowercase: true },
    careerPageUrl: { type: String, default: "", trim: true },
    atsType: { type: String, enum: ATS_TYPES, default: "UNKNOWN", index: true },
    atsIdentifier: { type: String, default: "", trim: true },
    atsUrl: { type: String, default: "", trim: true },
    active: { type: Boolean, default: false, index: true },
    discoveryStatus: {
      type: String,
      enum: [
        "PENDING",
        "DISCOVERED",
        "CAREER_PAGE_FOUND",
        "COLLECTION_SUCCESS",
        "NO_ACTIVE_POSTING",
        "CAREER_PAGE_NOT_FOUND",
        "TEMPORARY_FAILURE",
        "DNS_ERROR",
        "HOMEPAGE_FETCH_FAILED",
        "TIMEOUT",
        "REDIRECT_LIMIT",
        "UNSUPPORTED_SITE",
        "UNSUPPORTED_PLATFORM",
        "ROBOTS_BLOCKED",
        "TERMS_REVIEW_REQUIRED",
        "LOGIN_REQUIRED",
        "CAPTCHA_REQUIRED",
        "FAILED",
        "UNSUPPORTED",
        "DISABLED",
      ],
      default: "PENDING",
      index: true,
    },
    discoveryAttempts: { type: Number, default: 0, min: 0 },
    collectionAttempts: { type: Number, default: 0, min: 0 },
    lastDiscoveryAt: { type: Date, default: null },
    lastCollectionAt: { type: Date, default: null },
    nextRetryAt: { type: Date, default: null, index: true },
    lastDiscoveredAt: { type: Date, default: null },
    lastSuccessfulSyncAt: { type: Date, default: null },
    lastSuccessfulAt: { type: Date, default: null },
    lastCheckedAt: { type: Date, default: null },
    consecutiveFailureCount: { type: Number, default: 0, min: 0 },
    lastErrorCode: { type: String, default: "", trim: true },
    lastErrorMessage: { type: String, default: "", trim: true },
    discoveredCareerUrls: { type: [String], default: [] },
    successfulCollector: { type: String, default: "", trim: true },
    activePostingCount: { type: Number, default: 0, min: 0 },
  },
  {
    timestamps: true,
    collection: "job_companies",
  }
);

JobCompanySchema.index(
  { opendartCorpCode: 1 },
  {
    unique: true,
    partialFilterExpression: {
      opendartCorpCode: { $type: "string", $gt: "" },
    },
  }
);
JobCompanySchema.index(
  { normalizedDomain: 1 },
  {
    unique: true,
    partialFilterExpression: {
      normalizedDomain: { $type: "string", $gt: "" },
    },
  }
);
JobCompanySchema.index({ active: 1, atsType: 1 });
JobCompanySchema.index({ active: -1, priorityScore: -1 });

const JobCompany = models.JobCompany || model("JobCompany", JobCompanySchema);

export default JobCompany;
