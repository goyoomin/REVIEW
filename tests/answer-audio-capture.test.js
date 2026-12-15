const test = require("node:test")
const assert = require("node:assert/strict")
require("./helpers/ts-support")()
const { captureAnswerAudio } = require("../lib/client/answer-audio-capture.ts")

test("each answer records a separate audio container and retry reuses the completed blob", async (t) => {
  const instances = []
  const track = { stop() { throw new Error("Must not stop the interview microphone") } }
  t.mock.method(globalThis, "setTimeout", setTimeout)
  const previousStream = globalThis.MediaStream
  const previousRecorder = globalThis.MediaRecorder
  globalThis.MediaStream = class { constructor(tracks) { this.tracks = tracks } }
  globalThis.MediaRecorder = class {
    static isTypeSupported(type) { return type === "audio/webm" }
    constructor(stream, options) {
      assert.deepEqual(stream.tracks, [track])
      this.mimeType = options.mimeType
      this.state = "inactive"
      this.stopCount = 0
      instances.push(this)
    }
    start() { this.state = "recording" }
    stop() {
      this.stopCount++
      this.state = "inactive"
      queueMicrotask(() => {
        this.ondataavailable({ data: new Blob(["header-and-answer"], { type: this.mimeType }) })
        this.onstop()
      })
    }
  }
  try {
    const first = captureAnswerAudio({ getAudioTracks: () => [track] })
    const audio = await first.stop()
    assert.equal(await audio.text(), "header-and-answer")
    assert.equal(await first.stop(), audio)
    assert.equal(instances[0].stopCount, 1)
    const second = captureAnswerAudio({ getAudioTracks: () => [track] })
    assert.equal(instances.length, 2)
    await second.stop()
  } finally {
    globalThis.MediaStream = previousStream
    globalThis.MediaRecorder = previousRecorder
  }
})
