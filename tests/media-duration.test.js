const test = require("node:test")
const assert = require("node:assert/strict")
require("./helpers/ts-support")()
const { finiteMediaDuration, resolveMediaDuration } = require("../lib/client/media-duration.ts")

class Media extends EventTarget {
  duration = Infinity
  readyState = 1
  time = 0
  seeks = []
  get currentTime() { return this.time }
  set currentTime(value) {
    this.seeks.push(value)
    this.time = value
    if (value > 1e10) queueMicrotask(() => {
      this.duration = 27.35
      this.time = 27.35
      this.dispatchEvent(new Event("durationchange"))
      this.dispatchEvent(new Event("seeked"))
    })
  }
}

test("finite durations are used directly without moving playback", async () => {
  const media = new Media()
  media.duration = 15
  assert.equal(await resolveMediaDuration(media), 15)
  assert.deepEqual(media.seeks, [])
})

test("WebM Infinity is resolved to the entire recording and playback returns to its original position", async () => {
  const media = new Media()
  media.time = 3
  assert.equal(finiteMediaDuration(media), 0)
  assert.equal(await resolveMediaDuration(media), 27.35)
  assert.equal(media.currentTime, 3)
  assert.deepEqual(media.seeks, [1e101, 3])
})

test("metadata can arrive after the resolver starts", async () => {
  const media = new Media()
  media.readyState = 0
  media.duration = NaN
  const result = resolveMediaDuration(media)
  assert.deepEqual(media.seeks, [])
  media.readyState = 1
  media.dispatchEvent(new Event("loadedmetadata"))
  assert.equal(await result, 27.35)
  assert.equal(media.currentTime, 0)
})

test("changing records aborts the old metadata request without seeking the new source", async () => {
  const media = new Media()
  media.readyState = 0
  const controller = new AbortController()
  const result = resolveMediaDuration(media, controller.signal)
  controller.abort()
  await assert.rejects(result, { name: "AbortError" })
  media.readyState = 1
  media.dispatchEvent(new Event("loadedmetadata"))
  assert.deepEqual(media.seeks, [])
})
