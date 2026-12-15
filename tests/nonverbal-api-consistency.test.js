const test = require("node:test")
const assert = require("node:assert/strict")
const Module = require("node:module")
require("./helpers/ts-support")()

let record
let collection
const query = (value) => ({ select() { return this }, sort() { return this }, async lean() { return value } })
const mocks = {
  "next/server": { NextResponse: { json: (body) => body } },
  "@/lib/api/record-access": {
    requireRecordOwner: async () => ({ ok: true, owner: { userId: "owner" } }),
    isValidObjectId: () => true,
    notFoundResponse: () => ({ ok: false }),
  },
  "@/lib/mongodb": { __esModule: true, default: async () => {} },
  "@/lib/models/NonverbalAnalysis": { __esModule: true, default: { findOne: () => query(collection) } },
  "@/models/Transcript": { __esModule: true, default: { findOne: () => query(record) } },
  "@/lib/record-ownership": { getRecordOwnerFilter: () => ({ userId: "owner" }) },
  "@/lib/interview-result-persistence": {},
  "@/lib/interview-result-normalizer": {},
}
const originalLoad = Module._load
let GET
try {
  Module._load = function (request, ...args) {
    return Object.hasOwn(mocks, request) ? mocks[request] : originalLoad.call(this, request, ...args)
  }
  GET = require("../app/api/nonverbal/route.ts").GET
} finally {
  Module._load = originalLoad
}
const request = { nextUrl: new URL("http://localhost/api/nonverbal?recordId=record") }
const analysis = {
  sampledFrames: 40, processedFrames: 40, analyzedFrames: 40,
  poseDetectedFrames: 40, poseDetectionRatio: 1, postureStatus: "available",
  postureStability: 100, shoulderBalanceScore: 100, livePostureScore: 63,
  analysisVersion: "browser-mediapipe-v4+live-coach-v1",
}

test("nonverbal endpoint reads the same committed source as the result page", async () => {
  record = { fileName: "interview.webm", analysis: { nonverbal: analysis } }
  collection = { _id: "saved", analysis: { ...analysis, livePostureScore: null } }
  const result = await GET(request)
  assert.equal(result.data.analysis.postureScore, 63)
  assert.equal(result.data.id, "saved")
})

test("collection remains a fallback for records without committed analysis", async () => {
  record = { fileName: "interview.webm" }
  collection = { _id: "saved", analysis }
  assert.equal((await GET(request)).data.analysis.postureScore, 63)
})

test("missing observations stay pending instead of returning a fabricated score", async () => {
  record = { fileName: "interview.webm", nonverbalStatus: "PENDING" }
  collection = null
  const result = await GET(request)
  assert.equal(result.data.analysis, null)
  assert.equal(result.data.status, "PENDING")
})
