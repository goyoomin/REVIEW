const test = require("node:test")
const assert = require("node:assert/strict")
require("./helpers/ts-support")()

const { matchAnswerGroupsToQuestions } = require("../lib/question-answer-match.ts")

test("answer groups match selected questions even when the answer order is different", () => {
  const questions = [
    "지원 동기를 설명해 주세요.",
    "프로젝트 경험과 성과를 말해 주세요.",
    "갈등을 해결한 경험을 말해 주세요.",
  ]
  const answers = [
    "결제 프로젝트에서 오류 원인을 분석하고 개선해 전환율을 올렸습니다.",
    "팀 갈등이 생겼을 때 요구사항을 조율해서 해결했습니다.",
    "지원 동기는 서비스 방향성과 제가 기여할 수 있는 경험이 잘 맞기 때문입니다.",
  ]

  assert.deepEqual(matchAnswerGroupsToQuestions(questions, answers), [1, 2, 0])
})

test("an answer group is never duplicated across multiple questions", () => {
  const questions = ["프로젝트 경험을 말해 주세요.", "갈등 해결 경험을 말해 주세요."]
  const answers = ["프로젝트에서 문제를 분석하고 개선했습니다."]

  const matches = matchAnswerGroupsToQuestions(questions, answers)
  assert.equal(matches.filter((item) => item >= 0).length, 1)
})

test("adding an unanswered question leaves both uploaded answers intact", () => {
  const { groupUploadAnswers } = require("../lib/question-answer-match.ts")
  const questions = ["지원 동기를 말해주세요.", "프로젝트 경험을 말해주세요."]
  const first = "지원 동기는 회사에 기여하고 싶기 때문입니다."
  const continuation = "지난해 같은 분야에서 일했습니다."
  const second = "결제 프로젝트에서 직접 개발과 구현을 담당했습니다."
  const transcript = [first, continuation, first, second].join(" ")
  const expected = [
    { text: [first, continuation, first].join(" "), questionIndex: 0 },
    { text: second, questionIndex: 1 },
  ]
  assert.deepEqual(groupUploadAnswers(questions, transcript), expected)
  assert.deepEqual(groupUploadAnswers([...questions, "5년 후 목표는 무엇인가요?"], transcript), expected)
})

test("single-sentence uploads are not split to fill unrelated questions", () => {
  const { groupUploadAnswers } = require("../lib/question-answer-match.ts")
  const text = "지원 동기는 회사에 기여하고 싶기 때문입니다"
  assert.deepEqual(groupUploadAnswers(["지원 동기를 말해주세요", "갈등 해결 경험", "5년 후 목표"], text), [{ text, questionIndex: 0 }])
})

test("neutral opening, transitions, and closing stay with two contiguous answers", () => {
  const { groupUploadAnswers } = require("../lib/question-answer-match.ts")
  const questions = ["지원 동기를 말해주세요.", "프로젝트 경험을 말해주세요.", "5년 후 목표는 무엇인가요?"]
  const first = "먼저 말씀드리겠습니다. 지원 동기는 회사에 관심이 있고 기여하고 싶기 때문입니다. 관련 분야에서 꾸준히 일했습니다."
  const second = "결제 프로젝트에서 개발과 구현을 직접 담당했습니다. 그 결과 처리 시간이 줄었습니다."
  assert.deepEqual(groupUploadAnswers(questions, first + " " + second), [
    { text: first, questionIndex: 0 },
    { text: second, questionIndex: 1 },
  ])
})
