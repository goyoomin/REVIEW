const test = require("node:test")
const assert = require("node:assert/strict")
require("./helpers/ts-support")()
const { uploadResumeWithFallback } = require("@/lib/client/resume-upload")

const originalFetch = global.fetch
test.afterEach(() => { global.fetch = originalFetch })
const file = new File(["%PDF-1.7 test"], "resume.pdf", { type: "application/pdf" })
const input = { file, uploadUrl: "https://storage.example/upload", headers: { "Content-Type": file.type }, serverUploadMaxFileSizeBytes: 100 }

test("successful direct upload leaves completion to the caller", async () => {
  const calls = []
  global.fetch = async (...args) => { calls.push(args); return new Response(null, { status: 200 }) }
  assert.equal(await uploadResumeWithFallback(input), null)
  assert.equal(calls.length, 1)
  assert.equal(calls[0][1].body, file)
})

test("CORS network failure retries the same file through the authenticated server API", async () => {
  const calls = []
  const response = Response.json({ ok: true, resumes: [{ id: "saved" }] })
  let notified = false
  global.fetch = async (...args) => {
    calls.push(args)
    if (calls.length === 1) throw new TypeError("Failed to fetch")
    return response
  }
  assert.equal(await uploadResumeWithFallback({ ...input, onServerUpload: () => { notified = true } }), response)
  assert.equal(notified, true)
  assert.equal(calls[1][0], "/api/users/resume")
  assert.equal(calls[1][1].method, "POST")
  const uploaded = calls[1][1].body.get("file")
  assert.equal(uploaded.name, file.name)
  assert.equal(await uploaded.text(), await file.text())
  assert.equal(calls[1][1].headers, undefined)
})

test("large files and missing limits do not retry through a limited server", async () => {
  let count = 0
  global.fetch = async () => { count++; throw new TypeError("Failed to fetch") }
  for (const limit of [undefined, file.size - 1]) {
    await assert.rejects(uploadResumeWithFallback({ ...input, serverUploadMaxFileSizeBytes: limit }), /파일 저장소에 연결하지 못했습니다/)
  }
  assert.equal(count, 2)
})

test("explicit storage rejection does not retry with server credentials", async () => {
  let count = 0
  global.fetch = async () => { count++; return new Response(null, { status: 403 }) }
  await assert.rejects(uploadResumeWithFallback(input), /저장소 업로드에 실패/)
  assert.equal(count, 1)
})

test("server rejection is returned for the caller to handle without completing the direct upload", async () => {
  let count = 0
  global.fetch = async () => {
    if (++count === 1) throw new TypeError("Failed to fetch")
    return Response.json({ ok: false, error: "이미 업로드된 이력서입니다." }, { status: 409 })
  }
  const response = await uploadResumeWithFallback(input)
  assert.equal(response.status, 409)
  assert.equal(count, 2)
})

test("server network failure shows a readable error", async () => {
  global.fetch = async () => { throw new TypeError("Failed to fetch") }
  await assert.rejects(uploadResumeWithFallback(input), /서버에 연결하지 못했습니다/)
})
