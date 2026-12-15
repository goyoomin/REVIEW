const test = require("node:test")
const assert = require("node:assert/strict")
require("./helpers/ts-support")()

const { analyzeFollowUpNeed, evaluateFollowUpAnswer } = require("../lib/follow-up-interview.ts")

test("basic interview never generates a follow-up", () => {
  assert.deepEqual(analyzeFollowUpNeed({ question: "프로젝트 성과를 설명해 주세요.", answer: "성능을 크게 개선했습니다.", mode: "basic" }), { shouldAskFollowUp: false, reason: "none", question: null })
})

test("a short meaningful answer invites clarification instead of silently ending practice", () => {
  const result = analyzeFollowUpNeed({ question: "자기소개를 해주세요.", answer: "저는 개발자입니다.", mode: "practice" })
  assert.equal(result.shouldAskFollowUp, true)
  assert.equal(result.reason, "too_abstract")
  assert.equal(analyzeFollowUpNeed({ question: "자기소개", answer: "음 어 흠", mode: "practice" }).shouldAskFollowUp, false)
})

test("deep mode also follows up on introductions and asks a distinct second question", () => {
  const input = { question: "자기소개를 해주세요.", answer: "저는 사용자의 불편함을 해결하는 서비스를 만드는 것을 좋아하는 개발자입니다.", mode: "deep" }
  const first = analyzeFollowUpNeed(input)
  const second = analyzeFollowUpNeed({ ...input, count: 1, usedQuestions: [first.question] })
  assert.equal(first.shouldAskFollowUp, true)
  assert.equal(second.shouldAskFollowUp, true)
  assert.notEqual(second.question, first.question)
})

test("practice mode asks once for an abstract performance claim", () => {
  const result = analyzeFollowUpNeed({ question: "프로젝트 성과를 설명해 주세요.", answer: "서비스 성능을 크게 개선했고 성공적으로 마무리했습니다.", mode: "practice" })
  assert.equal(result.shouldAskFollowUp, true)
  assert.equal(result.reason, "missing_metric")
  assert.match(result.question, /수치|결과/)
  assert.equal(analyzeFollowUpNeed({ question: "프로젝트 성과를 설명해 주세요.", answer: "서비스 성능을 크게 개선했습니다.", mode: "practice", count: 1 }).shouldAskFollowUp, false)
})

test("specific answer and duplicate question do not create repeated metric follow-ups", () => {
  const answer = "제가 API 캐싱을 구현해 응답 시간을 2.4초에서 1.1초로 줄였습니다."
  assert.equal(analyzeFollowUpNeed({ question: "프로젝트 성과를 설명해 주세요.", answer, mode: "practice" }).shouldAskFollowUp, false)
})

test("follow-up evaluation is separate and insufficient answers do not become zero", () => {
  const insufficient = evaluateFollowUpAnswer({ originalAnswer: "성능을 개선했습니다.", followUpQuestion: "수치는 무엇인가요?", answer: "잘 됐습니다." })
  assert.equal(insufficient.status, "insufficient")
  assert.equal(insufficient.overallScore, null)
  const evaluated = evaluateFollowUpAnswer({ originalAnswer: "성능을 개선했습니다.", followUpQuestion: "수치는 무엇인가요?", answer: "제가 캐싱을 구현해 응답 시간을 2.4초에서 1.1초로 줄였습니다. 기존 방식보다 빠른 이유도 검증했습니다." })
  assert.equal(evaluated.status, "evaluated")
  assert.ok(evaluated.overallScore >= 0)
})

test("deep interview can request a second distinct validation but not a third", () => {
  const input = { question: "프로젝트 경험을 설명해 주세요.", answer: "프로젝트에서 예상하지 못한 문제를 발견하고 팀과 함께 해결했습니다.", mode: "deep" }
  assert.equal(analyzeFollowUpNeed(input).shouldAskFollowUp, true)
  assert.equal(analyzeFollowUpNeed({ ...input, count: 1 }).shouldAskFollowUp, true)
  assert.equal(analyzeFollowUpNeed({ ...input, count: 2 }).shouldAskFollowUp, false)
})

test("improvement words alone are not quantitative evidence", () => {
  const result = analyzeFollowUpNeed({ question: "프로젝트 성과를 설명해 주세요.", answer: "제가 캐싱을 구현해서 응답 시간이 감소했고 전환율도 향상되었습니다.", mode: "practice" })
  assert.equal(result.reason, "missing_metric")
  assert.match(result.question, /캐싱/)
})

test("pressure validates evidence even for short answers and enforces two follow-ups", () => {
  const input = { question: "해결 경험을 말해주세요.", answer: "Redis를 도입했습니다.", mode: "pressure" }
  const first = analyzeFollowUpNeed(input)
  const second = analyzeFollowUpNeed({ ...input, count: 1, usedQuestions: [first.question] })
  assert.match(first.question, /Redis/)
  assert.match(first.question, /근거/)
  assert.match(second.question, /판단을 바꿀 기준/)
  assert.notEqual(first.question, second.question)
  assert.equal(analyzeFollowUpNeed({ ...input, usedQuestions: [first.question, second.question] }).shouldAskFollowUp, false)
})

test("future goals ask about the plans in the answer rather than past difficulties", () => {
  const question = "5년 후 자신의 모습을 어떻게 그리고 있나요?"
  const mentoring = analyzeFollowUpNeed({ question, mode: "deep", answer: "시니어 개발자로 성장해 후배 개발자들을 도와주는 멘토가 되고 싶습니다." })
  const stability = analyzeFollowUpNeed({ question, mode: "deep", answer: "백엔드 개발자로 성장해서 서비스 안정성을 책임지는 역할을 하고 싶습니다." })
  assert.match(mentoring.question, /어떻게 파악하고 도와/)
  assert.match(stability.question, /어떤 시스템이나 운영 흐름/)
  assert.doesNotMatch(mentoring.question + stability.question, /어려웠던/)
  assert.notEqual(mentoring.question, stability.question)
})

test("a follow-up quotes the later statement that triggered the question", () => {
  const result = analyzeFollowUpNeed({
    question: "5년 후 자신의 모습을 어떻게 그리고 있나요?",
    answer: "저는 백엔드 개발자로 성장하고 싶습니다. 후배가 어려워하는 코드를 직접 함께 검토해 주고 싶습니다.",
    mode: "deep",
  })
  assert.match(result.question, /^“후배가 어려워하는 코드를 직접 함께 검토해 주고 싶습니다”라고 말씀하셨습니다/)
  assert.doesNotMatch(result.question, /^“저는 백엔드/)
})
