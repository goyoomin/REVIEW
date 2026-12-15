const test = require("node:test")
const assert = require("node:assert/strict")
require("./helpers/ts-support")()

const {
  getMetricEvidenceFallback,
  getMetricEvidenceText,
} = require("../lib/interview-evidence.ts")

test("relevance evidence selects the sentence linked to its question, not the first answer sentence", () => {
  const evidence = getMetricEvidenceText("relevance", [
    {
      question: "가장 어려웠던 프로젝트 경험과 해결 과정을 말해 주세요.",
      transcript:
        "저는 맡은 일을 성실하게 수행하는 편입니다. 결제 프로젝트에서 장애 원인을 분석하고 배포 순서를 바꿔 문제를 해결했습니다.",
    },
  ])

  assert.match(evidence, /결제 프로젝트/)
  assert.doesNotMatch(evidence, /성실하게/)
})

test("specificity evidence requires concrete role, action, result or numbers", () => {
  const evidence = getMetricEvidenceText("specificity", [
    {
      question: "프로젝트에서 맡은 역할과 성과를 설명해 주세요.",
      transcript:
        "협업이 중요하다고 생각합니다. 저는 이탈률을 분석해 온보딩 화면을 개선했고 18% 감소라는 결과를 만들었습니다.",
    },
  ])

  assert.match(evidence, /18%/)
  assert.doesNotMatch(evidence, /협업이 중요/)
})

test("audio metrics never cite arbitrary transcript text as evidence", () => {
  const sections = [{ question: "자기소개를 해 주세요.", transcript: "저는 제품 개선 경험이 있습니다." }]
  assert.equal(getMetricEvidenceText("fluency", sections), "")
  assert.equal(getMetricEvidenceText("speakingPace", sections), "")
  assert.match(getMetricEvidenceFallback("fluency"), /음성 측정값/)
})
