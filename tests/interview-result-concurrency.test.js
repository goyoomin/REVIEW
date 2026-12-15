const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const Module = require("node:module")
const ts = require("typescript")

function loadPersistenceModule() {
  const filename = path.join(process.cwd(), "lib/interview-result-persistence.ts")
  const source = fs.readFileSync(filename, "utf8")
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: filename,
  }).outputText
  const mod = new Module(filename, module)
  mod.filename = filename
  mod.paths = Module._nodeModulePaths(path.dirname(filename))
  mod.require = (request) => {
    if (request === "@/lib/interview-result-recompute") {
      return { recomputeStoredInterviewResult: recompute }
    }
    return Module.createRequire(filename)(request)
  }
  mod._compile(output, filename)
  return mod.exports
}

function clone(value) {
  return structuredClone(value)
}

function recompute(record) {
  const content = record.feedback?.scoreBreakdown?.contentScore ?? null
  const voice = record.analysis?.speakingSpeed?.score ?? null
  const nonverbal = record.analysis?.nonverbal?.overallScore ?? null
  const scores = [content, voice, nonverbal].filter(Number.isFinite)
  return {
    analysisStatus: scores.length === 3 ? "COMPLETED" : scores.length > 0 ? "PARTIAL" : "PENDING",
    scoreBreakdown: { contentScore: content, voiceScore: voice, nonverbalScore: nonverbal },
    resultAnalysis: {
      ...record.resultAnalysis,
      overallScore: scores.length ? scores.reduce((sum, score) => sum + score, 0) / scores.length : null,
      competencyScores: { ...record.feedback?.metricScores },
      summary: record.feedback?.summary ?? record.resultAnalysis?.summary ?? "",
    },
  }
}

const { persistSourceAndRecompute } = loadPersistenceModule()

function createStore() {
  let state = {
    analysisRevision: 0,
    analysis: { speakingSpeed: { score: 70 }, silenceTime: { totalSeconds: 2 } },
    feedback: null,
    resultAnalysis: { summary: "existing detail", strengths: ["retained"] },
    analysisStatus: "PENDING",
  }

  const read = async () => clone(state)
  const sourceUpdate = (patch) => async () => {
    state = { ...state, ...patch(state), analysisRevision: state.analysisRevision + 1 }
    return clone(state)
  }
  const writeDerived = (beforeWrite) => async (revision, result) => {
    if (beforeWrite) await beforeWrite()
    if (state.analysisRevision !== revision) return null
    state = { ...state, resultAnalysis: result.resultAnalysis, analysisStatus: result.analysisStatus }
    return clone(state)
  }
  return { read, sourceUpdate, writeDerived, get: () => clone(state) }
}

const feedbackPatch = () => ({
  feedback: {
    summary: "content detail",
    metricScores: { relevance: 81, structure: 76 },
    scoreBreakdown: { contentScore: 80 },
  },
})
const nonverbalPatch = (score = 60) => (state) => ({
  analysis: { ...state.analysis, nonverbal: { overallScore: score, confidence: 0.9 } },
})

async function persist(store, patch, beforeWrite) {
  return persistSourceAndRecompute({
    updateSource: store.sourceUpdate(patch),
    readLatest: store.read,
    writeDerived: store.writeDerived(beforeWrite),
  })
}

function assertCompleteState(state, nonverbalScore = 60) {
  assert.equal(state.feedback.scoreBreakdown.contentScore, 80)
  assert.equal(state.analysis.speakingSpeed.score, 70)
  assert.equal(state.analysis.nonverbal.overallScore, nonverbalScore)
  assert.deepEqual(state.resultAnalysis.competencyScores, { relevance: 81, structure: 76 })
  assert.equal(state.resultAnalysis.summary, "content detail")
  assert.deepEqual(state.resultAnalysis.strengths, ["retained"])
  assert.equal(state.resultAnalysis.overallScore, (80 + 70 + nonverbalScore) / 3)
  assert.equal(state.analysisStatus, "COMPLETED")
}

test("feedback completion followed by nonverbal retains every result domain", async () => {
  const store = createStore()
  await persist(store, feedbackPatch)
  await persist(store, nonverbalPatch())
  assertCompleteState(store.get())
})

test("nonverbal completion followed by feedback retains every result domain", async () => {
  const store = createStore()
  await persist(store, nonverbalPatch())
  await persist(store, feedbackPatch)
  assertCompleteState(store.get())
})

test("simultaneous feedback and nonverbal completion converges on the latest revision", async () => {
  const store = createStore()
  await Promise.all([persist(store, feedbackPatch), persist(store, nonverbalPatch())])
  assertCompleteState(store.get())
})

test("a stale derived write is rejected after another source saves first", async () => {
  const store = createStore()
  let releaseFeedback
  const feedbackBlocked = new Promise((resolve) => { releaseFeedback = resolve })
  let feedbackReachedWrite
  const feedbackAtWrite = new Promise((resolve) => { feedbackReachedWrite = resolve })

  const feedbackRequest = persist(store, feedbackPatch, async () => {
    feedbackReachedWrite()
    await feedbackBlocked
  })
  await feedbackAtWrite
  await persist(store, nonverbalPatch())
  releaseFeedback()
  await feedbackRequest
  assertCompleteState(store.get())
})

test("a failed source attempt followed by retry does not erase a successful domain", async () => {
  const store = createStore()
  await persist(store, nonverbalPatch(65))
  await assert.rejects(async () => {
    await persistSourceAndRecompute({
      updateSource: async () => { throw new Error("feedback failed") },
      readLatest: store.read,
      writeDerived: store.writeDerived(),
    })
  })
  assert.equal(store.get().analysis.nonverbal.overallScore, 65)
  await persist(store, feedbackPatch)
  assertCompleteState(store.get(), 65)
})

test("API routes use revisioned source writes instead of stale whole-result writes", () => {
  const feedbackRoute = fs.readFileSync(path.join(process.cwd(), "lib/analyze-record-feedback.ts"), "utf8")
  const nonverbalRoute = fs.readFileSync(path.join(process.cwd(), "app/api/nonverbal/route.ts"), "utf8")
  assert.match(feedbackRoute, /\$inc:\s*\{ analysisRevision: 1 \}/)
  assert.match(nonverbalRoute, /\$inc:\s*\{ analysisRevision: 1 \}/)
  assert.match(feedbackRoute, /revisionFilter\(revision\)/)
  assert.match(nonverbalRoute, /analysisRevision: revision/)
})
