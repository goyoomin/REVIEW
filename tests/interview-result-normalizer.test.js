const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const Module = require("node:module")
const ts = require("typescript")
require("./helpers/ts-support")()

function loadTsModule(relativePath, overrides = {}) {
  const filename = path.join(process.cwd(), relativePath)
  const source = fs.readFileSync(filename, "utf8")
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: filename,
  }).outputText

  const mod = new Module(filename, module)
  mod.filename = filename
  mod.paths = Module._nodeModulePaths(path.dirname(filename))
  mod.require = (request) => {
    if (request === "@/lib/feedback") {
      return overrides.feedback
    }
    return Module.createRequire(filename)(request)
  }
  mod._compile(transpiled, filename)
  return mod.exports
}

const feedbackStub = {
  buildDerivedInterviewAnalysis(input) {
    const transcript = String(input?.transcript ?? "").trim()
    const hasTranscript = transcript.length > 0
    return {
      metricScores: {
        relevance: hasTranscript ? 71 : null,
        structure: hasTranscript ? 80 : null,
        specificity: hasTranscript ? 69 : null,
        keyDelivery: hasTranscript ? 72 : null,
        fluency: hasTranscript ? 91 : null,
        speakingPace: hasTranscript ? 94 : null,
      },
      scoreBreakdown: {
        overallScore: hasTranscript ? 79.5 : null,
      },
      overallScore: hasTranscript ? 79.5 : null,
    }
  },
}

const {
  buildNormalizedInterviewResult,
  parseScore,
  validateAnalysisConsistency,
} = loadTsModule("lib/interview-result-normalizer.ts", { feedback: feedbackStub })

function buildBaseOptions(overrides = {}) {
  return {
    storedResult: overrides.storedResult,
    storedFeedback: overrides.storedFeedback,
    analysisStatus: overrides.analysisStatus ?? "COMPLETED",
    analysisVersion: overrides.analysisVersion ?? 2,
    analyzedAt: overrides.analyzedAt ?? "2026-07-26T10:00:00.000Z",
    input: overrides.input ?? { transcript: "저는 백엔드 프로젝트에서 API와 DB를 담당했습니다." },
    questionEntries:
      overrides.questionEntries ??
      [
        {
          questionId: "q1",
          questionIndex: 0,
          questionText: "자기소개를 해주세요.",
          transcript: "저는 백엔드 프로젝트에서 API와 DB를 담당했습니다.",
        },
      ],
  }
}

test("parseScore handles number, string, null, undefined", () => {
  assert.equal(parseScore(0), 0)
  assert.equal(parseScore("81"), 81)
  assert.equal(parseScore(null), null)
  assert.equal(parseScore(undefined), null)
  assert.equal(parseScore(""), null)
})

test("normal score data stays completed", () => {
  const result = buildNormalizedInterviewResult(
    buildBaseOptions({
      storedResult: {
        overallScore: 80,
        competencyScores: {
          relevance: 71,
          structure: 80,
          specificity: 69,
          delivery: 72,
          fluency: 91,
          speakingPace: 94,
        },
        questionResults: [{ questionId: "q1", questionIndex: 0, score: 81, transcript: "답변" }],
        summary: "요약",
        strengths: ["강점"],
        improvements: ["개선"],
        nextActions: ["행동"],
      },
    })
  )

  assert.equal(result.analysisStatus, "COMPLETED")
  assert.equal(result.overallScore, 80)
  assert.equal(result.competencyScores.fluency, 91)
  assert.equal(result.questionResults[0].score, 81)
})

test("actual zero score in new stored result is preserved", () => {
  const result = buildNormalizedInterviewResult(
    buildBaseOptions({
      storedResult: {
        overallScore: 0,
        competencyScores: {
          relevance: 0,
          structure: 0,
          specificity: 0,
          delivery: 0,
          fluency: 0,
          speakingPace: 0,
        },
        questionResults: [{ questionId: "q1", questionIndex: 0, score: 0, transcript: "답변" }],
        summary: "요약",
        strengths: ["강점"],
        improvements: ["개선"],
        nextActions: ["행동"],
      },
    })
  )

  assert.equal(result.analysisStatus, "COMPLETED")
  assert.equal(result.overallScore, 0)
  assert.equal(result.competencyScores.relevance, 0)
  assert.equal(result.questionResults[0].score, 0)
})

test("partial results retain every available competency without an overall score", () => {
  const result = buildNormalizedInterviewResult(
    buildBaseOptions({
      analysisStatus: "PARTIAL",
      storedResult: {
        overallScore: null,
        competencyScores: {
          relevance: 82,
          structure: 74,
          specificity: 61,
          keyDelivery: 77,
          fluency: null,
          speakingPace: null,
        },
      },
    })
  )
  assert.equal(result.analysisStatus, "PARTIAL")
  assert.equal(result.overallScore, null)
  assert.equal(result.competencyScores.relevance, 82)
  assert.equal(result.competencyScores.specificity, 61)
})

test("a single valid competency remains available in a partial result", () => {
  const result = buildNormalizedInterviewResult(
    buildBaseOptions({
      analysisStatus: "PARTIAL",
      storedResult: {
        overallScore: null,
        competencyScores: {
          relevance: 0,
          structure: null,
          specificity: null,
          keyDelivery: null,
          fluency: null,
          speakingPace: null,
        },
      },
    })
  )
  assert.equal(result.analysisStatus, "PARTIAL")
  assert.equal(result.competencyScores.relevance, 0)
})

test("null score fields are recalculated from transcript when derivation is possible", () => {
  const result = buildNormalizedInterviewResult(
    buildBaseOptions({
      storedResult: {
        overallScore: null,
        competencyScores: {
          relevance: null,
          structure: null,
          specificity: null,
          delivery: null,
          fluency: null,
          speakingPace: null,
        },
        questionResults: [{ questionId: "q1", questionIndex: 0, score: null, transcript: "답변" }],
        summary: "요약",
        strengths: ["강점"],
        improvements: ["개선"],
      },
    })
  )

  assert.equal(result.analysisStatus, "COMPLETED")
  assert.equal(result.overallScore, 79.5)
  assert.equal(result.competencyScores.structure, 80)
})

test("undefined score fields derive from transcript analysis", () => {
  const result = buildNormalizedInterviewResult(buildBaseOptions({ storedResult: undefined }))

  assert.equal(result.analysisStatus, "COMPLETED")
  assert.equal(result.overallScore, 79.5)
  assert.equal(result.competencyScores.structure, 80)
})

test("feedback without score data becomes partial", () => {
  const result = buildNormalizedInterviewResult(
    buildBaseOptions({
      analysisStatus: "PARTIAL",
      storedFeedback: {
        summary: "좋은 답변입니다.",
        strengths: ["질문 의도 파악이 좋았습니다."],
        improvements: ["역할을 더 구체적으로 말하세요."],
        metricScores: {
          relevance: null,
          structure: null,
          specificity: null,
          keyDelivery: null,
          fluency: null,
          speakingPace: null,
        },
        scoreBreakdown: {
          overallScore: 0,
        },
      },
      input: { transcript: "" },
    })
  )

  assert.equal(result.analysisStatus, "PARTIAL")
  assert.equal(result.overallScore, null)
})

test("question scores only with no overall score stays partial", () => {
  const result = buildNormalizedInterviewResult(
    buildBaseOptions({
      analysisStatus: "PARTIAL",
      storedResult: {
        overallScore: null,
        competencyScores: {
          relevance: null,
          structure: null,
          specificity: null,
          delivery: null,
          fluency: null,
          speakingPace: null,
        },
        questionResults: [{ questionId: "q1", questionIndex: 0, score: 81, transcript: "답변" }],
        summary: "요약",
        strengths: ["강점"],
        improvements: ["개선"],
      },
    })
  )

  assert.equal(result.analysisStatus, "PARTIAL")
  assert.equal(result.questionResults[0].score, 81)
  assert.equal(result.overallScore, 79.5)
})

test("stored overall score is preserved while missing competencies are derived", () => {
  const result = buildNormalizedInterviewResult(
    buildBaseOptions({
      storedResult: {
        overallScore: 74.2,
        competencyScores: {
          relevance: null,
          structure: null,
          specificity: null,
          delivery: null,
          fluency: null,
          speakingPace: null,
        },
      },
    })
  )

  assert.equal(result.analysisStatus, "COMPLETED")
  assert.equal(result.overallScore, 74.2)
  assert.equal(result.competencyScores.relevance, 71)
  assert.equal(result.competencyScores.speakingPace, 94)
})

test("legacy stored overall score is preserved while missing competencies are derived", () => {
  const result = buildNormalizedInterviewResult(
    buildBaseOptions({
      analysisStatus: undefined,
      storedFeedback: {
        scoreBreakdown: { overallScore: 61.5 },
      },
    })
  )

  assert.equal(result.analysisStatus, "COMPLETED")
  assert.equal(result.overallScore, 61.5)
  assert.equal(result.competencyScores.structure, 80)
})

test("all equal competency scores do not imply strongest metric", () => {
  const result = buildNormalizedInterviewResult(
    buildBaseOptions({
      storedResult: {
        overallScore: 70,
        competencyScores: {
          relevance: 70,
          structure: 70,
          specificity: 70,
          delivery: 70,
          fluency: 70,
          speakingPace: 70,
        },
        questionResults: [{ questionId: "q1", questionIndex: 0, score: 70, transcript: "답변" }],
        summary: "요약",
        strengths: ["강점"],
        improvements: ["개선"],
      },
    })
  )

  assert.equal(result.competencyScores.delivery, 70)
  const consistency = validateAnalysisConsistency(result)
  assert.equal(consistency.valid, true)
})

test("string scores are parsed safely", () => {
  const result = buildNormalizedInterviewResult(
    buildBaseOptions({
      storedResult: {
        overallScore: "82",
        competencyScores: {
          relevance: "71",
          structure: "80",
          specificity: "69",
          delivery: "72",
          fluency: "91",
          speakingPace: "94",
        },
        questionResults: [{ questionId: "q1", questionIndex: "0", score: "81", transcript: "답변" }],
        summary: "요약",
        strengths: ["강점"],
        improvements: ["개선"],
      },
    })
  )

  assert.equal(result.overallScore, 82)
  assert.equal(result.questionResults[0].score, 81)
})

test("missing some competency scores becomes partial", () => {
  const result = buildNormalizedInterviewResult(
    buildBaseOptions({
      analysisStatus: "PARTIAL",
      storedResult: {
        overallScore: null,
        competencyScores: {
          relevance: 71,
          structure: 80,
          specificity: null,
          delivery: 72,
          fluency: 91,
          speakingPace: 94,
        },
        questionResults: [{ questionId: "q1", questionIndex: 0, score: 81, transcript: "답변" }],
        summary: "요약",
        strengths: ["강점"],
        improvements: ["개선"],
      },
    })
  )

  assert.equal(result.analysisStatus, "PARTIAL")
  assert.equal(result.competencyScores.specificity, null)
})

test("reanalyze flow can populate complete data from transcript", () => {
  const initial = buildNormalizedInterviewResult(
    buildBaseOptions({
      analysisStatus: "PARTIAL",
      storedFeedback: {
        summary: "좋은 답변입니다.",
        strengths: ["강점"],
        improvements: ["개선"],
        scoreBreakdown: { overallScore: 0 },
      },
      input: { transcript: "" },
    })
  )
  assert.equal(initial.analysisStatus, "PARTIAL")

  const afterReanalyze = buildNormalizedInterviewResult(
    buildBaseOptions({
      analysisStatus: "COMPLETED",
      storedResult: undefined,
      storedFeedback: undefined,
      input: { transcript: "저는 백엔드 프로젝트에서 API와 DB를 담당했습니다." },
    })
  )

  assert.equal(afterReanalyze.analysisStatus, "COMPLETED")
  assert.equal(afterReanalyze.overallScore, 79.5)
})
