const test = require("node:test")
const assert = require("node:assert/strict")
const installTsSupport = require("./helpers/ts-support")

installTsSupport()

const {
  hasMeaningfulInterviewAnswer,
  isHesitationOnlyTranscript,
  sanitizeSttTranscript,
} = require("@/lib/stt-transcript-quality")

test("recognizes filler-only Korean utterances", () => {
  assert.equal(isHesitationOnlyTranscript("어... 음, 흠 으음"), true)
  assert.equal(isHesitationOnlyTranscript("어 저는 개발자입니다"), false)
  assert.equal(hasMeaningfulInterviewAnswer("음..."), false)
  assert.equal(hasMeaningfulInterviewAnswer("저는 개발자입니다."), true)
})

test("new hesitation variants remain fillers throughout transcript quality filtering", () => {
  const text = "에…엠,으흠 어어어"
  assert.equal(isHesitationOnlyTranscript(text), true)
  assert.equal(hasMeaningfulInterviewAnswer(text), false)
  assert.equal(isHesitationOnlyTranscript("어음"), false)
  const result = sanitizeSttTranscript(text, [{
    start: 0, end: 2, text, avg_logprob: -1.2,
  }])
  assert.equal(result.transcript, text)
})

test("preserves low-confidence filler segments", () => {
  const result = sanitizeSttTranscript("어 음 흠", [
    {
      start: 0,
      end: 1,
      text: "어 음 흠",
      avg_logprob: -1.4,
      no_speech_prob: 0.7,
      compression_ratio: 1,
    },
  ])

  assert.equal(result.transcript, "어 음 흠")
  assert.equal(result.rejectedSegmentCount, 0)
})

test("rejects invented prose from low-evidence audio", () => {
  const result = sanitizeSttTranscript("저는 팀 프로젝트에서 문제를 해결했습니다.", [
    {
      start: 0,
      end: 2,
      text: "저는 팀 프로젝트에서 문제를 해결했습니다.",
      avg_logprob: -1.2,
      no_speech_prob: 0.72,
      compression_ratio: 1.1,
    },
  ])

  assert.equal(result.transcript, "")
  assert.equal(result.rejectedSegmentCount, 1)
})

test("keeps ordinary speech when segment evidence is usable", () => {
  const result = sanitizeSttTranscript("저는 API를 개선했습니다.", [
    {
      start: 0,
      end: 3,
      text: "저는 API를 개선했습니다.",
      avg_logprob: -0.2,
      no_speech_prob: 0.05,
      compression_ratio: 1.1,
    },
  ])

  assert.equal(result.transcript, "저는 API를 개선했습니다.")
})
