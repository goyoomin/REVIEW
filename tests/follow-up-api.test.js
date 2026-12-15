const test = require("node:test")
const assert = require("node:assert/strict")
const Module = require("node:module")
require("./helpers/ts-support")()

let transcript = "음, 저는 프로젝트에서 성능을 크게 개선했고 팀과 함께 성공적으로 마무리했습니다."
let transcribeError = false
let receivedAudio = null
let modelOutput = null
let modelCalls = []
const originalLoad = Module._load
Module._load = function (name, ...args) {
  if (name === "@/lib/api/record-access") return {
    requireRecordOwner: async () => ({ ok: true, owner: { userId: "test-owner" } }),
    rateLimitedResponse: () => new Response(null, { status: 429 }),
  }
  if (name === "@/lib/api/rate-limit") return { checkApiRateLimit: async () => ({ ok: true }) }
  if (name === "@/lib/config/openai") return { getOpenAIApiKey: () => "test-key", OPENAI_MODELS: { stt: "whisper-1", feedback: "test" } }
  if (name === "openai") return class {
    responses = { create: async (input, options) => {
      modelCalls.push({ input, options })
      if (modelOutput === null) throw new Error("Model unavailable")
      return { output_text: typeof modelOutput === "string" ? modelOutput : JSON.stringify(modelOutput) }
    } }
  }
  if (name === "@/lib/transcribe-interview") return { transcribeInterview: async (_client, file) => {
    receivedAudio = file
    if (transcribeError) throw new Error("STT unavailable")
    return { transcript }
  } }
  return originalLoad.call(this, name, ...args)
}
const { POST } = require("../app/api/interview/follow-up/route.ts")
Module._load = originalLoad

function request(fields = {}) {
  const form = new FormData()
  form.set("question", "프로젝트 성과를 설명해 주세요.")
  form.set("answer", "") // Browser speech recognition unavailable.
  form.set("mode", "practice")
  form.set("count", "0")
  form.set("usedQuestions", "[]")
  form.set("file", new Blob(["audio-fixture"], { type: "audio/webm" }), "answer.webm")
  for (const [key, value] of Object.entries(fields)) form.set(key, typeof value === "string" ? value : JSON.stringify(value))
  return new Request("http://localhost/api/interview/follow-up", { method: "POST", body: form })
}

test("recorded audio produces a follow-up even without browser speech recognition", async () => {
  const response = await POST(request())
  const result = await response.json()
  assert.equal(response.status, 200)
  assert.equal(result.answer, transcript)
  assert.equal(result.data.shouldAskFollowUp, true)
  assert.equal(receivedAudio.name, "answer.webm")
})

test("the model evaluates answers that the keyword heuristic misses", async () => {
  const previous = transcript
  transcript = "저는 동료들과 정기적으로 회의하며 사용자에게 도움이 되는 서비스를 만들었습니다."
  modelCalls = []
  modelOutput = { shouldAskFollowUp: true, reason: "unclear_role", question: "사용자에게 도움이 되는 서비스를 만들 때 본인이 직접 수행한 작업은 무엇인가요?" }
  try {
    const response = await POST(request())
    const result = await response.json()
    assert.equal(result.data.question, modelOutput.question)
    assert.equal(modelCalls.length, 1)
    const context = JSON.parse(modelCalls[0].input.input[1].content)
    assert.equal(context.answer, transcript)
    assert.equal(context.originalAnswer, transcript)
    assert.equal(modelCalls[0].input.text.format.strict, true)
    assert.ok(modelCalls[0].options.signal instanceof AbortSignal)
  } finally { transcript = previous; modelOutput = null }
})

test("a complete answer can be accepted even when the heuristic suggests clarification", async () => {
  modelOutput = { shouldAskFollowUp: false, reason: "none", question: null }
  try {
    const result = await (await POST(request())).json()
    assert.deepEqual(result.data, modelOutput)
  } finally { modelOutput = null }
})

test("second pressure question receives the original answer and current follow-up context", async () => {
  const previous = transcript
  transcript = "동일한 부하에서 변경 전후를 비교했고 오류율도 함께 확인했습니다."
  const first = "캐싱으로 응답 시간이 줄었다는 근거를 설명해 주세요."
  const originalAnswer = "제가 Redis 캐싱을 도입해 응답 시간을 2초에서 1초로 단축했습니다."
  modelCalls = []
  modelOutput = { shouldAskFollowUp: true, reason: "needs_deeper_validation", question: "동일 부하 비교에서 캐시 적중률이 낮아지는 경우에도 같은 결론을 유지할 근거가 있나요?" }
  try {
    const result = await (await POST(request({ mode: "pressure", count: "1", usedQuestions: [first], currentQuestion: first, originalAnswer }))).json()
    assert.equal(result.data.question, modelOutput.question)
    const context = JSON.parse(modelCalls[0].input.input[1].content)
    assert.equal(context.originalAnswer, originalAnswer)
    assert.equal(context.currentQuestion, first)
    assert.equal(context.answer, transcript)
    assert.deepEqual(context.usedQuestions, [first])
    assert.match(modelCalls[0].input.input[0].content, /가장 강한 검증/)
    assert.match(modelCalls[0].input.input[0].content, /반례/)
  } finally { transcript = previous; modelOutput = null }
})

test("basic and exhausted modes never call the generator but keep the transcribed answer", async () => {
  modelCalls = []
  for (const fields of [
    { mode: "basic" },
    { mode: "practice", count: "1" },
    { mode: "deep", count: "2" },
    { mode: "pressure", count: "2" },
    { mode: "practice", count: "0", usedQuestions: ["첫 번째 추가 질문"] },
    { mode: "deep", count: "0", history: [{ question: "첫 번째 질문", answer: "답변" }, { question: "두 번째 질문", answer: "답변" }] },
  ]) {
    const result = await (await POST(request(fields))).json()
    assert.equal(result.answer, transcript)
    assert.equal(result.data.shouldAskFollowUp, false)
  }
  assert.equal(modelCalls.length, 0)
})

test("repeated model questions and malformed model output use a grounded fallback", async () => {
  const used = "그 결과를 확인한 구체적 근거는 무엇인가요?"
  try {
    for (const output of [
      { shouldAskFollowUp: true, reason: "needs_deeper_validation", question: used },
      "not json", "null",
    ]) {
      modelOutput = output
      const result = await (await POST(request({ mode: "pressure", count: "1", usedQuestions: [used] }))).json()
      assert.equal(result.data.shouldAskFollowUp, true)
      assert.notEqual(result.data.question, used)
      const excerpt = /^“([^”]+)”라고 말씀하셨습니다/.exec(result.data.question)?.[1]
      assert.ok(excerpt && transcript.includes(excerpt))
      assert.match(excerpt, /성능을 크게 개선/)
      assert.match(result.data.question, /판단|근거/)
    }
  } finally { modelOutput = null }
})

test("transcription failures are retryable errors, not successful no-follow-up decisions", async () => {
  transcribeError = true
  try {
    const response = await POST(request())
    assert.equal(response.status, 502)
    assert.equal((await response.json()).ok, false)
  } finally { transcribeError = false }
})

test("empty recognition is reported to the user instead of silently ending the interview", async () => {
  const previous = transcript
  transcript = ""
  try {
    const response = await POST(request())
    assert.equal(response.status, 422)
    assert.equal((await response.json()).ok, false)
  } finally { transcript = previous }
})
