const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const installTsSupport = require("./helpers/ts-support")

installTsSupport()

const {
  getUploadAnalysisAction,
  normalizeNonverbalStageStatus,
} = require("../lib/upload-analysis-orchestration.ts")

const base = {
  hasRecord: true,
  transcriptReady: true,
  mediaReady: true,
  feedbackStatus: "PENDING",
}

test("video runs MediaPipe before feedback", () => {
  assert.equal(
    getUploadAnalysisAction({
      ...base,
      mediaKind: "video",
      nonverbalStatus: "PENDING",
    }),
    "RUN_NONVERBAL"
  )
  assert.equal(
    getUploadAnalysisAction({
      ...base,
      mediaKind: "video",
      nonverbalStatus: "COMPLETED",
    }),
    "RUN_FEEDBACK"
  )
})

test("audio skips MediaPipe and continues to feedback", () => {
  const status = normalizeNonverbalStageStatus(undefined, {
    mediaKind: "audio",
    hasStoredResult: false,
  })
  assert.equal(status, "SKIPPED")
  assert.equal(
    getUploadAnalysisAction({
      ...base,
      mediaKind: "audio",
      nonverbalStatus: status,
    }),
    "RUN_FEEDBACK"
  )
})

test("stored results and terminal feedback prevent duplicate analysis", () => {
  assert.equal(
    normalizeNonverbalStageStatus("PROCESSING", {
      mediaKind: "video",
      hasStoredResult: true,
    }),
    "COMPLETED"
  )
  assert.equal(
    getUploadAnalysisAction({
      ...base,
      mediaKind: "video",
      nonverbalStatus: "COMPLETED",
      feedbackStatus: "COMPLETED",
    }),
    "COMPLETE"
  )
})

test("MediaPipe failure preserves earlier analysis and continues with partial feedback", () => {
  assert.equal(
    getUploadAnalysisAction({
      ...base,
      mediaKind: "video",
      nonverbalStatus: "FAILED",
    }),
    "RUN_FEEDBACK"
  )

  const feedbackRoute = fs.readFileSync(
    path.join(process.cwd(), "lib/analyze-record-feedback.ts"),
    "utf8"
  )
  assert.match(feedbackRoute, /getCanonicalAnalysisStatus\(feedbackInput/)
  assert.match(feedbackRoute, /analysisStatus: canonical\.analysisStatus/)
})

test("feedback endpoint atomically claims one GPT generation and reuses terminal output", () => {
  const feedbackRoute = fs.readFileSync(
    path.join(process.cwd(), "lib/analyze-record-feedback.ts"),
    "utf8"
  )
  assert.match(feedbackRoute, /isTerminalFeedbackStatus\(record\.analysisStatus\)/)
  assert.match(feedbackRoute, /analysisStatus: \{ \$nin: \["PROCESSING", "COMPLETED", "PARTIAL"\] \}/)
  assert.match(feedbackRoute, /feedbackStartedAt: feedbackClaimedAt/)
  assert.match(feedbackRoute, /processing: true/)
})

test("Step3 automatically orchestrates authenticated media without manual analysis buttons", () => {
  const step3 = fs.readFileSync(
    path.join(process.cwd(), "app/record/upload/step3/page.tsx"),
    "utf8"
  )
  assert.match(step3, /getUploadAnalysisAction\(/)
  assert.match(step3, /updateNonverbalStage\("start"/)
  assert.match(step3, /void requestFeedback\(\)/)
  assert.doesNotMatch(step3, />비언어 분석 시작</)
  assert.doesNotMatch(step3, />AI 피드백 생성</)
  assert.doesNotMatch(step3, /BLOB_READ_WRITE_TOKEN/)
})

test("nonverbal execution is atomically claimed per record and attempt", () => {
  const route = fs.readFileSync(
    path.join(process.cwd(), "app/api/nonverbal/route.ts"),
    "utf8"
  )
  assert.match(route, /nonverbalStatus: \{ \$nin: \["PROCESSING", "COMPLETED"\] \}/)
  assert.match(route, /nonverbalAttemptId: attemptId/)
  assert.match(route, /if \(!claimed\)/)
})
