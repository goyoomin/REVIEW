const test = require("node:test")
const assert = require("node:assert/strict")
require("./helpers/ts-support")()
const { transcribeInterview } = require("../lib/transcribe-interview.ts")
const { analyzeFillerWords } = require("../lib/filler-words.ts")

test("Whisper receives transcript-style context and preserves recognized fillers through analysis", async () => {
  let request
  const text = "음, 어, 저는 프로젝트를 진행했습니다."
  const client = { audio: { transcriptions: { create: async (input) => {
    request = input
    return { text, segments: [{ start: 0, end: 4, text, avg_logprob: -0.2, no_speech_prob: 0.01 }] }
  } } } }
  const result = await transcribeInterview(client, {}, "whisper-1")
  assert.equal(request.response_format, "verbose_json")
  assert.deepEqual(request.timestamp_granularities, ["segment"])
  assert.ok(request.prompt.length < 200)
  assert.match(request.prompt, /음, 어/)
  assert.equal(result.transcript, text)
  assert.equal(analyzeFillerWords(result.transcript).count, 2)
})

test("JSON-only transcription models do not receive incompatible timestamp parameters", async () => {
  let request
  const client = { audio: { transcriptions: { create: async (input) => {
    request = input
    return { text: "어, 저는 개발자입니다." }
  } } } }
  const result = await transcribeInterview(client, {}, "gpt-4o-transcribe")
  assert.equal(request.response_format, "json")
  assert.equal(request.timestamp_granularities, undefined)
  assert.equal(result.transcript, "어, 저는 개발자입니다.")
  assert.deepEqual(result.segments, [])
})

test("silent audio never gets the prompt example inserted as a transcript", async () => {
  const client = { audio: { transcriptions: { create: async () => ({ text: "", segments: [] }) } } }
  assert.equal((await transcribeInterview(client, {}, "whisper-1")).transcript, "")
})
