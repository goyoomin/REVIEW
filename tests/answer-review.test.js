const test = require("node:test")
const assert = require("node:assert/strict")
require("./helpers/ts-support")()
const { buildAnswerReviewItems } = require("../lib/answer-review.ts")
const { serializeTranscriptRecord } = require("../lib/api/serialize-record.ts")

test("record reload preserves base and follow-up answers in playback order", () => {
  const qaPairs = [{
    questionIndex: 0, questionText: "자기소개를 해주세요.", answerText: "대학교 재학생입니다.", answerStartTime: 0, answerEndTime: 5,
    followUps: [{ question: "성격은 어떤가요?", answer: "저는 꼼꼼한 성격입니다.", answerStartTime: 5, answerEndTime: 12, skipped: false }],
  }]
  const record = serializeTranscriptRecord({ _id: "test-record", qaPairs })
  const items = buildAnswerReviewItems(record.qaPairs)
  assert.equal(items.length, 2)
  assert.equal(items[0].answerText, "대학교 재학생입니다.")
  assert.equal(items[1].label, "질문 1 · 꼬리질문 1")
  assert.equal(items[1].question, "성격은 어떤가요?")
  assert.equal(items[1].answerText, "저는 꼼꼼한 성격입니다.")
  assert.equal(items[1].answerStartTime, 5)
  assert.equal(items[1].answerEndTime, 12)
})

test("two follow-ups remain under their original question and skipped turns have no playback target", () => {
  const items = buildAnswerReviewItems([
    { questionIndex: 1, questionText: "다음 질문", answerText: "다음 답변" },
    { questionIndex: 0, questionText: "원 질문", answerText: "원 답변", followUps: [
      { question: "추가 질문 1", answer: "추가 답변 1", answerStartTime: 4, answerEndTime: 8 },
      { question: "추가 질문 2", answer: "stale", skipped: true, answerStartTime: 8 },
    ] },
  ])
  assert.deepEqual(items.map(item => item.label), ["질문 1", "질문 1 · 꼬리질문 1", "질문 1 · 꼬리질문 2", "질문 2"])
  assert.equal(items[2].hasAnswer, false)
  assert.equal(items[2].answerText, "")
  assert.equal(items[2].answerStartTime, null)
  assert.equal(items[2].skipped, true)
  assert.equal(new Set(items.map(item => item.id)).size, 4)
})

test("legacy records and missing timestamps do not invent follow-up content or seek times", () => {
  assert.deepEqual(buildAnswerReviewItems(undefined), [])
  const items = buildAnswerReviewItems([{ questionIndex: 0, questionText: "질문", followUps: [null, {}, { question: "추가", answerStartTime: Infinity }] }])
  assert.equal(items.length, 2)
  assert.equal(items[1].answerStartTime, null)
  assert.equal(items[1].hasAnswer, false)
})
