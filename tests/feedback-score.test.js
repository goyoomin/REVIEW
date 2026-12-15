const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const Module = require("node:module")
const ts = require("typescript")
require("./helpers/ts-support")()

function loadFeedbackModule() {
  const filename = path.join(process.cwd(), "lib/feedback.ts")
  const source = fs.readFileSync(filename, "utf8")
  const transpiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    fileName: filename,
  }).outputText
  const mod = new Module(filename, module)
  mod.filename = filename
  mod.paths = Module._nodeModulePaths(path.dirname(filename))
  mod.require = (request) => {
    if (request === "openai") return class OpenAI {}
    if (request === "@/lib/config/analysis") return { SPEAKING_SPEED_CONFIG: { defaultKoreanSpm: 300 } }
    if (request === "@/lib/config/openai") return { getOpenAIApiKey: () => "test", OPENAI_MODELS: {} }
    if (request === "@/lib/question-answer-match") return { getQuestionMatchScore: () => 10 }
    if (request === "@/lib/stt-transcript-quality") {
      return {
        hasMeaningfulInterviewAnswer: (value) =>
          typeof value === "string" && Boolean(value.trim()) && !/^음[.…]*$/.test(value.trim()),
      }
    }
    return Module.createRequire(filename)(request)
  }
  mod._compile(transpiled, filename)
  return mod.exports
}

const { buildDerivedInterviewAnalysis, normalizeFeedback } = loadFeedbackModule()

const transcript = "프로젝트에서 API 지연 문제를 분석하고 캐시 구조를 개선했습니다. 그 결과 응답 시간을 줄이고 오류율을 낮췄습니다."

test("skipping optional follow-ups does not change the base interview score", () => {
  const pair = { questionIndex: 0, questionText: "프로젝트 경험을 설명해 주세요.", answerText: transcript, answerStartTime: 0, answerEndTime: 30 }
  const base = buildDerivedInterviewAnalysis({ transcript, qaPairs: [pair] })
  const skipped = buildDerivedInterviewAnalysis({ transcript, qaPairs: [{ ...pair, followUps: [
    { question: "그 판단의 근거는 무엇인가요?", answer: "", skipped: true, evaluation: null },
  ] }] })
  assert.deepEqual(skipped.scoreBreakdown, base.scoreBreakdown)
  assert.equal(skipped.overallScore, base.overallScore)
})

test("score is null when no analyzable dimension exists", () => {
  const result = buildDerivedInterviewAnalysis({ transcript: "" })
  assert.equal(result.overallScore, null)
  assert.equal(result.scoreBreakdown.contentScore, null)
  assert.equal(result.scoreBreakdown.voiceScore, null)
})

test("filler-only speech cannot create content scores or strengths", () => {
  const input = {
    transcript: "음...",
    qaPairs: [{ questionIndex: 0, questionText: "자기소개를 해주세요.", answerText: "음..." }],
    fillerWord: { count: 1, status: "analyzed" },
  }
  const result = buildDerivedInterviewAnalysis(input)
  const feedback = normalizeFeedback(
    {
      strength: "핵심 전달력이 좋습니다.",
      strengths: ["핵심 전달력이 좋습니다."],
    },
    input
  )

  assert.equal(result.scoreBreakdown.contentScore, null)
  assert.equal(feedback.strength, "")
  assert.deepEqual(feedback.strengths, [])
})

test("missing dimensions are excluded and remaining weights are normalized", () => {
  const result = buildDerivedInterviewAnalysis({ transcript })
  assert.equal(result.scoreBreakdown.overallScore, result.scoreBreakdown.contentScore)
  assert.equal(result.scoreBreakdown.voiceScore, null)
  assert.equal(result.scoreBreakdown.nonverbalScore, null)
})

test("nonverbal confidence gates inclusion but does not rescale canonical weights", () => {
  const result = buildDerivedInterviewAnalysis({
    transcript,
    nonverbal: { overallScore: 80, overallConfidence: 0.8 },
  })
  const content = result.scoreBreakdown.contentScore
  assert.equal(typeof content, "number")
  assert.equal(result.scoreBreakdown.nonverbalScore, 80)
  const expected = Math.round(((content * 0.5 + 80 * 0.25) / (0.5 + 0.25)) * 10) / 10
  assert.equal(result.overallScore, expected)
})

test("low-confidence nonverbal data is excluded from the canonical score", () => {
  const contentOnly = buildDerivedInterviewAnalysis({ transcript })
  const withLowConfidenceNonverbal = buildDerivedInterviewAnalysis({
    transcript,
    nonverbal: { overallScore: 80, overallConfidence: 0.2 },
  })

  assert.equal(
    withLowConfidenceNonverbal.scoreBreakdown.nonverbalScore,
    null
  )
  assert.equal(
    withLowConfidenceNonverbal.overallScore,
    contentOnly.overallScore
  )
})

test("content and voice are re-normalized using their canonical weights", () => {
  const result = buildDerivedInterviewAnalysis({
    transcript,
    speakingSpeed: { spm: 300, speechDurationSeconds: 30 },
  })
  const { contentScore, voiceScore, overallScore } = result.scoreBreakdown
  assert.equal(typeof contentScore, "number")
  assert.equal(typeof voiceScore, "number")
  assert.equal(overallScore, Math.round(((contentScore * 0.5 + voiceScore * 0.25) / 0.75) * 10) / 10)
})

test("all three available areas use 50:25:25 without confidence reweighting", () => {
  const result = buildDerivedInterviewAnalysis({
    transcript,
    speakingSpeed: { spm: 300, speechDurationSeconds: 30 },
    nonverbal: { overallScore: 80, overallConfidence: 0.8 },
  })
  const { contentScore, voiceScore, nonverbalScore, overallScore } = result.scoreBreakdown
  assert.equal(
    overallScore,
    Math.round((contentScore * 0.5 + voiceScore * 0.25 + nonverbalScore * 0.25) * 10) / 10
  )
})

test("LLM-provided overall scores cannot replace the canonical score", () => {
  const canonical = buildDerivedInterviewAnalysis({ transcript }).overallScore
  const feedback = normalizeFeedback(
    { score: 99, scoreBreakdown: { overallScore: 99, contentScore: 99 } },
    { transcript }
  )
  assert.equal(feedback.scoreBreakdown.overallScore, canonical)
  assert.equal(feedback.score, canonical)
})
