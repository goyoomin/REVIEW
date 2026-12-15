const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const Module = require("node:module")
const ts = require("typescript")

function loadTsModule(relativePath) {
  const filename = path.join(process.cwd(), relativePath)
  const source = fs.readFileSync(filename, "utf8")
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: filename,
  }).outputText
  const mod = new Module(filename, module)
  mod.filename = filename
  mod.paths = Module._nodeModulePaths(path.dirname(filename))
  mod._compile(output, filename)
  return mod.exports
}

const { associateTranscriptSegments, normalizeQuestionAnswerPairs } = loadTsModule(
  "lib/question-answer-association.ts"
)
const uploadStep2Source = fs.readFileSync(
  path.join(process.cwd(), "app/record/upload/step2/page.tsx"),
  "utf8"
)

function pair(index, overrides = {}) {
  return {
    questionId: `question-${index + 1}`,
    answerId: `answer-${index + 1}`,
    questionIndex: index,
    questionText: `question ${index + 1}`,
    answerStartTime: index * 10,
    answerEndTime: index * 10 + 10,
    ...overrides,
  }
}

test("single question associates the complete transcript without segment boundaries", () => {
  const result = associateTranscriptSegments([pair(0, { answerStartTime: null, answerEndTime: null })], [], "entire answer")
  assert.equal(result[0].answerText, "entire answer")
  assert.equal(result[0].associationStatus, "single_question")
})

test("multi-question segments use the largest positive time overlap", () => {
  const result = associateTranscriptSegments(
    [pair(0), pair(1)],
    [{ start: 1, end: 9, text: "first" }, { start: 11, end: 19, text: "second" }],
    "first second"
  )
  assert.deepEqual(result.map((item) => item.answerText), ["first", "second"])
  assert.deepEqual(result.map((item) => item.associationStatus), ["matched", "matched"])
})

test("a boundary segment uses a deterministic earlier-range tie break", () => {
  const result = associateTranscriptSegments(
    [pair(0), pair(1)],
    [{ start: 8, end: 12, text: "boundary" }],
    "boundary"
  )
  assert.equal(result[0].answerText, "boundary")
  assert.equal(result[1].answerText, "")
})

test("multi-question records without time boundaries do not split the transcript", () => {
  const result = associateTranscriptSegments(
    [pair(0, { answerStartTime: null, answerEndTime: null }), pair(1, { answerStartTime: null, answerEndTime: null })],
    [],
    "unaltered full transcript"
  )
  assert.deepEqual(result.map((item) => item.answerText), ["", ""])
  assert.deepEqual(result.map((item) => item.associationStatus), ["insufficient_timing", "insufficient_timing"])
})

test("STT completion order cannot affect chronological segment association", () => {
  const result = associateTranscriptSegments(
    [pair(0), pair(1)],
    [{ start: 15, end: 18, text: "second" }, { start: 2, end: 5, text: "first" }],
    "first second"
  )
  assert.deepEqual(result.map((item) => item.answerText), ["first", "second"])
})

test("retry normalization preserves question and answer IDs", () => {
  const first = normalizeQuestionAnswerPairs([pair(0), pair(1)])
  const retry = normalizeQuestionAnswerPairs(first)
  assert.deepEqual(retry.map((item) => item.questionId), ["question-1", "question-2"])
  assert.deepEqual(retry.map((item) => item.answerId), ["answer-1", "answer-2"])
})

test("a question with no transcript remains distinct from answered questions", () => {
  const result = associateTranscriptSegments([pair(0), pair(1)], [{ start: 2, end: 8, text: "only first" }], "only first")
  assert.equal(result[0].answerText, "only first")
  assert.equal(result[1].answerText, "")
  assert.equal(result[1].associationStatus, "insufficient_timing")
})

test("empty answers are not filled from another question transcript", () => {
  const result = associateTranscriptSegments([pair(0), pair(1)], [], "full transcript")
  assert.deepEqual(result.map((item) => item.answerText), ["", ""])
})

test("question ordering changes do not change ID-based associations", () => {
  const result = associateTranscriptSegments(
    [pair(1, { questionId: "q-b", answerId: "a-b" }), pair(0, { questionId: "q-a", answerId: "a-a" })],
    [{ start: 2, end: 8, text: "a" }, { start: 12, end: 18, text: "b" }],
    "a b"
  )
  assert.deepEqual(result.map((item) => item.questionId), ["q-a", "q-b"])
  assert.deepEqual(result.map((item) => item.answerText), ["a", "b"])
})

test("the input transcript is preserved when association evidence is unavailable", () => {
  const transcript = "do not divide this transcript"
  const result = associateTranscriptSegments(
    [pair(0, { answerStartTime: null, answerEndTime: null }), pair(1, { answerStartTime: null, answerEndTime: null })],
    [],
    transcript
  )
  assert.equal(transcript, "do not divide this transcript")
  assert.equal(result.every((item) => item.answerText === ""), true)
})

test("user-confirmed multi-question answers survive normalization without invented timing", () => {
  const confirmed = [
    pair(0, { answerStartTime: null, answerEndTime: null, answerText: "confirmed first", associationStatus: "user_confirmed" }),
    pair(1, { answerStartTime: null, answerEndTime: null, answerText: "confirmed second", associationStatus: "user_confirmed" }),
  ]
  const result = associateTranscriptSegments(confirmed, [], "confirmed first confirmed second")
  assert.deepEqual(result.map((item) => item.answerText), ["confirmed first", "confirmed second"])
  assert.deepEqual(result.map((item) => item.associationStatus), ["user_confirmed", "user_confirmed"])
  assert.equal(result.every((item) => item.answerStartTime === null && item.answerEndTime === null), true)
})

test("server transcription retains fillers instead of the browser's cleaned answer", () => {
  const result = associateTranscriptSegments([pair(0, { answerText: "저는 개발자입니다." })],
    [{ start: 0, end: 5, text: "음, 어, 저는 개발자입니다." }], "음, 어, 저는 개발자입니다.")
  assert.equal(result[0].answerText, "음, 어, 저는 개발자입니다.")
})

test("single-question follow-up speech is not mixed into the base answer", () => {
  const result = associateTranscriptSegments([pair(0, { followUps: [{ answer: "추가 답변", answerStartTime: 10, answerEndTime: 20 }] })],
    [{ start: 0, end: 9, text: "음, 원 답변" }, { start: 11, end: 19, text: "어, 추가 답변" }], "음, 원 답변 어, 추가 답변")
  assert.equal(result[0].answerText, "음, 원 답변")
})

test("manual question confirmation overrides an ambiguous automatic recommendation", () => {
  assert.match(uploadStep2Source, /segment\.matchedQuestionIndex === index && segment\.transcript\.trim\(\)/)
  assert.match(uploadStep2Source, /userConfirmed: nextIndex >= 0/)
  assert.match(uploadStep2Source, />\s*현재 연결 확정\s*</)
})
