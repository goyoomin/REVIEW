const test = require("node:test")
const assert = require("node:assert/strict")
const installTsSupport = require("./helpers/ts-support")

process.env.OPENAI_API_KEY = process.env.OPENAI_API_KEY || "test-only-key"
installTsSupport()

const {
  buildFallbackFeedback,
  normalizeFeedback,
} = require("../lib/feedback.ts")

const input = {
  transcript: "저는 프로젝트에서 API를 구현했고 테스트를 추가해 오류를 줄였습니다.",
}

test("rule fallback is explicitly marked as rules", () => {
  const feedback = buildFallbackFeedback(input)
  assert.equal(feedback.generationSource, "rules")
  assert.match(feedback.generationMessage, /원문 기반 기본 안내/)
})

test("parsed partial model feedback keeps the legacy flag and records mixed field origins", () => {
  const feedback = normalizeFeedback(
    {
      summary: "프로젝트 경험과 본인의 행동이 비교적 명확하게 드러나는 답변입니다.",
      strength: "구현 행동을 구체적으로 설명했습니다.",
      improvement: "결과를 수치로 제시하면 더 설득력이 높아집니다.",
      example: "오류율이 얼마나 감소했는지 결과 수치를 덧붙여 보세요.",
    },
    input
  )
  assert.equal(feedback.generationSource, "openai")
  assert.match(feedback.generationMessage, /일부 AI/)
  assert.equal(feedback.narrativeProvenance.mode, "MIXED")
  assert.equal(feedback.narrativeProvenance.fields.summary.source, "OPENAI")
  assert.equal(feedback.narrativeProvenance.fields.strengths.source, "RULES")
})
