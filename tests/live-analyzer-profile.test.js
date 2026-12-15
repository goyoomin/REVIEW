const test = require("node:test")
const assert = require("node:assert/strict")
const Module = require("node:module")
require("./helpers/ts-support")()

let created = []
let failPose = () => false
let emitNativeLog = false
const factory = (name) => ({ async createFromOptions(_vision, options) {
  if (name === "pose" && failPose(options.baseOptions.delegate)) throw new Error("delegate unavailable")
  // Match Emscripten: cache stderr at creation and use it later during close().
  const stderr = console.error.bind(console)
  const task = { name, options, closed: false, close() {
    if (emitNativeLog) stderr("INFO: Created TensorFlow Lite XNNPACK delegate for CPU.")
    this.closed = true
  } }
  created.push(task)
  return task
} })
const vision = {
  FilesetResolver: { forVisionTasks: async () => ({}) },
  FaceLandmarker: factory("face"), PoseLandmarker: factory("pose"), GestureRecognizer: factory("gesture"),
}
const originalLoad = Module._load
let createLiveAnalyzers, createAnalyzers, suppressKnownMediapipeLogs
try {
  Module._load = function (request, ...args) {
    return request === "@mediapipe/tasks-vision" ? vision : originalLoad.call(this, request, ...args)
  }
  ;({ createLiveAnalyzers, createAnalyzers, suppressKnownMediapipeLogs } = require("../lib/nonverbal/browser-analyzer.ts"))
} finally {
  Module._load = originalLoad
}

function setup(t) {
  created = []; failPose = () => false; emitNativeLog = false
  t.mock.method(globalThis, "fetch", async () => ({ ok: true, headers: new Headers({ "content-length": "1000" }) }))
}

test("live inference uses GPU with facial observations while omitting unused transform matrices", async (t) => {
  setup(t)
  const bundle = await createLiveAnalyzers()
  assert.equal(created.length, 3)
  for (const task of created) assert.equal(task.options.baseOptions.delegate, "GPU")
  assert.equal(bundle.face.options.outputFaceBlendshapes, true)
  assert.equal(bundle.face.options.outputFacialTransformationMatrixes, false)
  bundle.close()
  assert.ok(created.every((task) => task.closed))
})

test("GPU failure releases partial tasks before CPU fallback", async (t) => {
  setup(t)
  failPose = (delegate) => delegate === "GPU"
  const bundle = await createLiveAnalyzers()
  assert.equal(created[0].options.baseOptions.delegate, "GPU")
  assert.equal(created[0].closed, true)
  assert.equal(created.length, 4)
  for (const task of created.slice(1)) assert.equal(task.options.baseOptions.delegate, "CPU")
  bundle.close()
  assert.ok(created.every((task) => task.closed))
})

test("failure of both delegates releases tasks and surfaces the engine error", async (t) => {
  setup(t)
  failPose = () => true
  await assert.rejects(createLiveAnalyzers(), /PoseLandmarker/)
  assert.equal(created.length, 2)
  assert.ok(created.every((task) => task.closed))
})

test("stored-video analysis retains expression outputs and its existing delegate", async (t) => {
  setup(t)
  const bundle = await createAnalyzers()
  assert.equal(bundle.face.options.outputFaceBlendshapes, true)
  assert.equal(bundle.face.options.baseOptions.delegate, "CPU")
  bundle.close()
})

test("WASM-captured stderr filters INFO during disposal after initialization scope ends", async (t) => {
  setup(t)
  const error = t.mock.method(console, "error", () => {})
  emitNativeLog = true
  const bundle = await createAnalyzers()
  assert.equal(console.error, error)
  bundle.close()
  bundle.close()
  assert.equal(error.mock.callCount(), 0)
  assert.ok(created.every((task) => task.closed))
  console.error("actual inference failure")
  assert.equal(error.mock.callCount(), 1)
})

test("overlapping scopes restore in either order without swallowing real errors", (t) => {
  const error = t.mock.method(console, "error", () => {})
  const first = suppressKnownMediapipeLogs()
  const second = suppressKnownMediapipeLogs()
  const captured = console.error.bind(console)
  first()
  first()
  assert.notEqual(console.error, error)
  console.error("INFO: Created TensorFlow Lite XNNPACK delegate for CPU.")
  console.error("Created TensorFlow Lite XNNPACK delegate for CPU.")
  assert.equal(error.mock.callCount(), 0)
  console.error("model load failed", new Error("network failure"))
  console.error("INFO: Created TensorFlow Lite XNNPACK delegate for CPU.\nERROR: native failure")
  assert.equal(error.mock.callCount(), 2)
  second()
  assert.equal(console.error, error)
  captured("INFO: Created TensorFlow Lite XNNPACK delegate for CPU.")
  captured("actual native failure")
  assert.equal(error.mock.callCount(), 3)
})

test("failed initialization filters cached stderr while releasing partial tasks", async (t) => {
  setup(t)
  const error = t.mock.method(console, "error", () => {})
  emitNativeLog = true
  failPose = () => true
  await assert.rejects(createAnalyzers(), /PoseLandmarker/)
  assert.ok(created.every((task) => task.closed))
  assert.equal(error.mock.callCount(), 0)
  assert.equal(console.error, error)
})
