const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const installTsSupport = require("./helpers/ts-support")

installTsSupport()

const { getMediaKind } = require("../lib/config/media.ts")
const {
  canStartStoredNonverbalAnalysis,
} = require("../lib/nonverbal/media-readiness.ts")

test("stored MP4 video enables nonverbal analysis only after authenticated media is ready", () => {
  const mediaKind = getMediaKind({
    fileName: "interview.mp4",
    fileUrl: "/api/records/507f1f77bcf86cd799439011/media",
    contentType: "video/mp4",
  })

  assert.equal(mediaKind, "video")
  assert.equal(
    canStartStoredNonverbalAnalysis({
      recordId: "507f1f77bcf86cd799439011",
      mediaUrl: "/api/records/507f1f77bcf86cd799439011/media",
      mediaKind,
      availability: "ready",
    }),
    true
  )
  assert.equal(
    canStartStoredNonverbalAnalysis({
      recordId: "507f1f77bcf86cd799439011",
      mediaUrl: "/api/records/507f1f77bcf86cd799439011/media",
      mediaKind,
      availability: "checking",
    }),
    false
  )
})

test("stored MP3 and WAV audio never enable nonverbal analysis", () => {
  for (const input of [
    { fileName: "answer.mp3", contentType: "audio/mpeg" },
    { fileName: "answer.wav", contentType: "audio/wav" },
  ]) {
    const mediaKind = getMediaKind(input)
    assert.equal(mediaKind, "audio")
    assert.equal(
      canStartStoredNonverbalAnalysis({
        recordId: "507f1f77bcf86cd799439011",
        mediaUrl: "/api/records/507f1f77bcf86cd799439011/media",
        mediaKind,
        availability: "ready",
      }),
      false
    )
  }
})

test("private Blob locators are not required by the browser readiness check", () => {
  assert.equal(
    canStartStoredNonverbalAnalysis({
      recordId: "507f1f77bcf86cd799439011",
      mediaUrl: "/api/records/507f1f77bcf86cd799439011/media",
      mediaKind: "video",
      availability: "ready",
    }),
    true
  )
})

test("Step3 verifies record-owned media through the authenticated media route", () => {
  const step3Source = fs.readFileSync(
    path.join(process.cwd(), "app/record/upload/step3/page.tsx"),
    "utf8"
  )
  const mediaRouteSource = fs.readFileSync(
    path.join(process.cwd(), "app/api/records/[id]/media/route.ts"),
    "utf8"
  )

  assert.match(step3Source, /\/api\/records\/\$\{encodeURIComponent\([\s\S]*?\)\}\/media/)
  assert.match(step3Source, /method:\s*"HEAD"/)
  assert.doesNotMatch(step3Source, /getAudioBlobForRecord/)
  assert.match(mediaRouteSource, /getRecordOwnerFilter\(owner\)/)
  assert.match(mediaRouteSource, /headOriginalMediaFromBlob/)
  assert.doesNotMatch(step3Source, /BLOB_READ_WRITE_TOKEN/)
})

test("storage-aware upload hands its record id to the record-first Step3 flow", () => {
  const step2Source = fs.readFileSync(
    path.join(process.cwd(), "app/record/upload/step2/page.tsx"),
    "utf8"
  )
  const sttSource = fs.readFileSync(
    path.join(process.cwd(), "app/api/stt/route.ts"),
    "utf8"
  )

  assert.match(step2Source, /uploadInterviewMediaForStt\(/)
  assert.match(step2Source, /step3\?recordId=/)
  assert.doesNotMatch(step2Source, /saveAudioBlobForRecord/)
  assert.match(sttSource, /blobPathname:\s*blobMedia\.pathname/)
  assert.match(sttSource, /recordId:\s*String\(updatedRecord\._id\)/)
})

test("missing Blob configuration falls back to authenticated server STT upload", () => {
  const uploadClientSource = fs.readFileSync(
    path.join(process.cwd(), "lib/client/interview-media-upload.ts"),
    "utf8"
  )
  const ticketRouteSource = fs.readFileSync(
    path.join(process.cwd(), "app/api/records/media/upload-ticket/route.ts"),
    "utf8"
  )

  assert.match(ticketRouteSource, /MEDIA_STORAGE_NOT_CONFIGURED/)
  assert.match(uploadClientSource, /error instanceof MediaStorageNotConfiguredError/)
  assert.match(uploadClientSource, /form\.set\("file", file\)/)
  assert.match(uploadClientSource, /form\.set\("interviewMode", fields\.interviewMode\)/)
  assert.match(uploadClientSource, /abortSignal:\s*signal/)
  assert.match(uploadClientSource, /fetch\("\/api\/stt"/)
})

test("MediaPipe output is saved to the owned record and read by final results", () => {
  const analyzerSource = fs.readFileSync(
    path.join(process.cwd(), "app/record/upload/step3/_hooks/useNonverbalAnalyzer.ts"),
    "utf8"
  )
  const nonverbalApiSource = fs.readFileSync(
    path.join(process.cwd(), "app/api/nonverbal/route.ts"),
    "utf8"
  )
  const resultPageSource = fs.readFileSync(
    path.join(process.cwd(), "app/interview-results/[id]/page.tsx"),
    "utf8"
  )

  assert.match(analyzerSource, /analyzeNonverbalSignals\(/)
  assert.match(analyzerSource, /saveNonverbalAnalysis\(/)
  assert.match(nonverbalApiSource, /getRecordOwnerFilter\(owner\)/)
  assert.match(nonverbalApiSource, /"analysis\.nonverbal":\s*toObject\(source\.analysis\)\.nonverbal/)
  assert.match(resultPageSource, /nonverbal:\s*analysisSource\.nonverbal/)
})

test("WebM metadata can advance to duration recovery before a decoded frame is ready", () => {
  const analyzerSource = fs.readFileSync(
    path.join(process.cwd(), "lib/nonverbal/browser-analyzer.ts"),
    "utf8"
  )

  assert.match(
    analyzerSource,
    /ensureVideoReady[\s\S]*?isVideoMetadataReady\(video\)/
  )
  assert.match(
    analyzerSource,
    /function isVideoMetadataReady[\s\S]*?readyState >= 1/
  )
  assert.match(
    analyzerSource,
    /waitForVideoFrameReady[\s\S]*?isVideoFrameReady\(video\)/
  )
  assert.match(
    analyzerSource,
    /function isVideoFrameReady[\s\S]*?readyState >= 2/
  )
})
