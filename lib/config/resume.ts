export const RESUME_UPLOAD_CONFIG = {
  maxFileSizeBytes: 10 * 1024 * 1024,
  maxFileSizeLabel: "10MB",
  allowedExtensions: [".pdf", ".docx", ".doc"],
  allowedMimeTypes: [
    "application/pdf",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ],
} as const;
