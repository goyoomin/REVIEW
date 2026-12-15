const test = require("node:test")
const assert = require("node:assert/strict")
const installTsSupport = require("./helpers/ts-support")

installTsSupport()

const {
  prioritizeComparisonRecords,
  toInterviewRecord,
} = require("../app/interview-results/_lib/record-insights.ts")

function record(id, question, job, createdAt, overallScore) {
  return toInterviewRecord({
    _id: id,
    fileName: id,
    question,
    profileSnapshot: { job },
    transcriptText: "답변입니다.",
    resultAnalysis: { overallScore },
    createdAt,
  })
}

test("comparison records prefer same question, then same profile job", () => {
  const current = record("current", "프로젝트를 설명해 주세요.", "backend", "2026-08-26", 80)
  const recentOther = record("recent", "자기소개를 해주세요.", "design", "2026-08-25", 90)
  const sameJob = record("job", "지원 동기는 무엇인가요?", "backend", "2026-08-20", 70)
  const sameQuestion = record("question", "  프로젝트를 설명해 주세요. ", "frontend", "2026-08-10", 75)

  const result = prioritizeComparisonRecords(current, [recentOther, sameJob, sameQuestion])
  assert.deepEqual(result.map((item) => item.id), ["question", "job", "recent"])
})

test("stored overall score is read without creating a heuristic score", () => {
  const withScore = record("scored", "질문", "backend", "2026-08-20", 82)
  const withoutScore = toInterviewRecord({
    _id: "unscored",
    fileName: "unscored",
    transcriptText: "아주 긴 답변이어도 저장된 분석 점수는 없습니다.",
    createdAt: "2026-08-19",
  })

  assert.equal(withScore.overallScore, 82)
  assert.equal(withoutScore.overallScore, null)
})
