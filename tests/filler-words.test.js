const test = require("node:test")
const assert = require("node:assert/strict")
const installTsSupport = require("./helpers/ts-support")

installTsSupport()

const { analyzeFillerWords, getFillerTokenMatches, tokenizeForFillerAnalysis } = require("@/lib/filler-words")

function count(text) {
  return analyzeFillerWords(text).count
}

test("counts independent strong Korean filler utterances", () => {
  assert.equal(count("음, 저는 개발 경험이 있습니다."), 1)
  assert.equal(count("어... 어떤 문제인지 확인했습니다."), 1)
  assert.equal(count("음 음, 다시 말씀드리겠습니다."), 2)
  assert.equal(count("으음 음음 어어 아"), 4)
})

test("does not match ordinary words containing filler syllables", () => {
  assert.equal(count("음악 관련 업무를 했습니다."), 0)
  assert.equal(count("저는 저희 팀의 저장 기능을 개발했습니다."), 0)
  assert.equal(count("그것을 확인하고 수정했습니다."), 0)
  assert.equal(count("사실관계를 확인했습니다."), 0)
})

test("uses the complete Korean filler analysis with candidate categories", () => {
  const result = analyzeFillerWords(
    "음, 저는 이 프로젝트에서 어... 백엔드 기능을 담당했습니다. 그러니까 가장 어려웠던 점은, 음, 데이터 연결 과정이었습니다."
  )

  assert.equal(result.count, 4)
  assert.deepEqual(Object.fromEntries(result.items.map((item) => [item.word, [item.count, item.kind]])), {
    음: [2, "strong"],
    어: [1, "strong"],
    그러니까: [1, "context"],
  })
})

test("detects context candidates only as independent utterances", () => {
  assert.equal(count("뭐랄까, 약간, 이제, 사실, 저기, 다시 설명하겠습니다."), 5)
  assert.equal(count("저기, 다시 설명하겠습니다."), 1)
  assert.equal(count("저기압의 영향을 확인했습니다."), 0)
  assert.equal(count("사실 관계를 확인했습니다."), 0)
})

test("falls back to transcript text when segments are absent", () => {
  const result = analyzeFillerWords("음, 다시 설명하겠습니다.", { segments: [] })
  assert.equal(result.count, 1)
  assert.equal(result.source, "text")
  assert.equal(result.status, "text_only")
})

test("uses segment text when the transcript is absent", () => {
  const result = analyzeFillerWords("", {
    segments: [{ start: 0, end: 1, text: "음, 다시 설명하겠습니다." }],
  })
  assert.equal(result.count, 1)
  assert.equal(result.source, "segment")
  assert.equal(result.status, "analyzed")
})

test("empty transcripts remain unavailable instead of becoming a zero-count analysis", () => {
  const result = analyzeFillerWords("")
  assert.equal(result.count, 0)
  assert.equal(result.status, "not_available")
  assert.equal(result.confidence, "unavailable")
})

test("detects punctuation-separated fillers even without spaces", () => {
  const text = "음,어…흠...저는 개발했습니다."
  const result = analyzeFillerWords(text)
  assert.equal(result.count, 3)
  assert.deepEqual(getFillerTokenMatches(text), [true, true, true, false, false])
  assert.equal(tokenizeForFillerAnalysis(text).join(""), "음,어…흠...저는개발했습니다.")
})

test("long hesitations count as one utterance while separated repetitions count individually", () => {
  assert.equal(count("으으음 어어어 흠흠 엄 으 에"), 6)
  assert.equal(count("음,음,음"), 3)
  assert.equal(count("음음음"), 1)
  assert.equal(count("어음 발행과 음악 서비스를 설명했습니다."), 0)
})

test("tokenization preserves technical terms and numbers in the displayed transcript", () => {
  assert.deepEqual(tokenizeForFillerAnalysis("Node.js 1.5배 https://example.com CI-CD"),
    ["Node.js", "1.5배", "https://example.com", "CI-CD"])
})

test("does not penalize demonstratives, pronouns, acknowledgements or quantities", () => {
  assert.equal(count("그 프로젝트에서 저 사람과 네 가지 기능을 개발했습니다."), 0)
  assert.equal(count("네, 답변하겠습니다. 그 결과를 확인했습니다."), 0)
  assert.equal(count("사실 관계를, 이제 확인했습니다. 일단 테스트합니다."), 0)
  assert.equal(count("그런 것 같습니다."), 0)
})

test("repeated context words and explicitly interrupted context words are detected", () => {
  assert.equal(count("이제 이제 설명하겠습니다."), 2)
  assert.equal(count("그… 저, 뭐랄까, 설명하겠습니다."), 3)
  assert.equal(count("그 음 저 어 다시 설명하겠습니다."), 4)
})

test("segment boundaries preserve grammatical context", () => {
  const result = analyzeFillerWords("", { segments: [
    { start: 0, end: 1, text: "그" },
    { start: 1, end: 3, text: "프로젝트를 진행했습니다." },
  ] })
  assert.equal(result.count, 0)
})

test("a measured pause after a context candidate supplies hesitation evidence", () => {
  const result = analyzeFillerWords("", { segments: [
    { start: 0, end: 0.5, text: "그" },
    { start: 1, end: 3, text: "프로젝트를 진행했습니다." },
  ] })
  assert.equal(result.count, 1)
  assert.deepEqual(result.items[0].timestamps, [0])
})

test("untimed and invalid segments are not silently discarded when other segments are timed", () => {
  const result = analyzeFillerWords("", { segments: [
    { start: 0, end: 1, text: "음" },
    { start: NaN, end: NaN, text: "어" },
    { start: 3, end: 2, text: "흠" },
  ] })
  assert.equal(result.count, 3)
  assert.deepEqual(result.items.find((item) => item.word === "어").timestamps, [])
  assert.deepEqual(result.items.find((item) => item.word === "흠").timestamps, [])
})

test("all occurrence times are retained and identified as approximate", () => {
  const result = analyzeFillerWords("", { segments: Array.from({ length: 20 }, (_, index) => ({
    start: index, end: index + 0.5, text: "음",
  })) })
  assert.equal(result.count, 20)
  assert.equal(result.items[0].timestamps.length, 20)
  assert.equal(result.confidence, "medium")
  assert.match(result.message, /추정/)
})
