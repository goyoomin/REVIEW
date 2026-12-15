import { ANALYSIS_VERSIONS, type StageTrace } from "./versions";
import { SPEAKING_SPEED_CONFIG, SILENCE_ANALYSIS_CONFIG } from "@/lib/config/analysis";

export const object = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const count = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;

export function initialProvenance(nonverbalStatus: string, mock = false) {
  return {
    schemaVersion: 1,
    stt: { status: mock ? "MOCK" : "PENDING", executionObserved: false },
    association: { status: "UNKNOWN" }, voice: { status: "UNKNOWN" },
    content: { status: "UNKNOWN" }, aggregation: { status: "UNKNOWN" },
    feedback: { status: "UNKNOWN" },
    nonverbal: { status: nonverbalStatus, execution: { status: "UNKNOWN" } },
  };
}

export function voiceProvenance(speed: unknown, segmentCount: number, mock = false): StageTrace {
  return {
    status: mock ? "MOCK" : "COMPLETED", completedAt: new Date().toISOString(),
    versions: { speakingSpeed: ANALYSIS_VERSIONS.speakingSpeed, filler: ANALYSIS_VERSIONS.filler, silence: ANALYSIS_VERSIONS.silence },
    settings: { speakingSpeed: SPEAKING_SPEED_CONFIG, silence: SILENCE_ANALYSIS_CONFIG },
    durationSource: object(speed).durationSource ?? "unknown",
    silenceSource: segmentCount > 0 ? "stt_segment_gaps" : "no_segment_measurement",
  };
}

export function scoringProvenance(
  scores: { contentScore: number | null; voiceScore: number | null; nonverbalScore: number | null; overallScore: number | null },
  weights: { content: number; voice: number; nonverbal: number },
  nonverbalConfidenceThreshold: number,
) {
  const included = { content: scores.contentScore !== null, voice: scores.voiceScore !== null, nonverbal: scores.nonverbalScore !== null };
  const total = Object.entries(weights).reduce((sum, [key, weight]) => sum + (included[key as keyof typeof included] ? weight : 0), 0);
  return {
    content: { status: scores.contentScore === null ? "UNAVAILABLE" : "COMPLETED", rulesVersion: ANALYSIS_VERSIONS.contentScoring, completedAt: new Date().toISOString() },
    aggregation: {
      status: scores.overallScore === null ? "UNAVAILABLE" : "COMPLETED", policyVersion: ANALYSIS_VERSIONS.scorePolicy,
      completedAt: new Date().toISOString(), baseWeights: { ...weights }, nonverbalConfidenceThreshold,
      scoreSnapshot: { ...scores, includedDomains: Object.keys(included).filter(key => included[key as keyof typeof included]),
        appliedWeights: Object.fromEntries(Object.entries(weights).map(([key, weight]) => [key, total && included[key as keyof typeof included] ? weight / total : 0])) },
    },
  };
}

// Persist only an allowlist from the browser, never arbitrary diagnostic payloads/URLs.
const id = (value: unknown) => typeof value === "string" && /^[a-zA-Z0-9._+-]{1,100}$/.test(value) ? value : "unknown";
const digest = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/i.test(value) ? value.toLowerCase() : "unknown";
const samplingNumbers = (value: unknown, keys: string[]) => Object.fromEntries(keys.map(key => [key, count(object(value)[key])]));
export function sanitizeNonverbalExecution(value: unknown) {
  const source = object(value);
  if (!Object.keys(source).length) return { status: "UNKNOWN" };
  const assets = object(source.assets);
  return {
    status: "REPORTED", trust: "client_reported_not_server_verified",
    codeVersion: id(source.codeVersion), tasksVersion: id(source.tasksVersion),
    tasksVersionSource: "configured_wasm_tasks_version", javascriptPackageVersion: "unknown",
    resultAnalysisVersion: id(source.resultAnalysisVersion),
    samplingVersion: id(source.samplingVersion), configSha256: digest(source.configSha256),
    samplingPolicy: samplingNumbers(source.samplingPolicy, ["shortMaxSeconds", "mediumMaxSeconds", "shortFps", "mediumFps", "longMaxFps"]),
    samplingConfig: samplingNumbers(source.samplingConfig, ["targetFrames", "longVideoMaxFrames", "minIntervalSeconds", "maxIntervalSeconds", "playbackRate", "segmentSeconds", "yieldEveryFrames", "trimSeconds", "baselineWindowSeconds"]),
    delegate: source.delegate === "CPU" || source.delegate === "GPU" ? source.delegate : "unknown",
    runningMode: source.runningMode === "VIDEO" ? "VIDEO" : "unknown",
    liveCoachApplied: typeof source.liveCoachApplied === "boolean" ? source.liveCoachApplied : null,
    assets: Object.fromEntries(["face", "pose", "gesture", "wasm"].map(key => {
      const asset = object(assets[key]);
      return [key, { location: asset.location === "local" || asset.location === "remote" ? asset.location : "unknown", locatorSha256: digest(asset.locatorSha256), binaryVersion: "unknown" }];
    })),
  };
}

export function nonverbalOutcomeTrace(
  previous: unknown, attemptId: string, status: "COMPLETED" | "FAILED", execution: unknown, analysis: unknown, retained: boolean,
) {
  const prior = object(previous), summary = status === "COMPLETED" && !retained ? object(analysis) : {};
  return {
    status, attemptId, startedAt: prior.attemptId === attemptId ? prior.startedAt ?? null : null,
    completedAt: new Date().toISOString(), execution: sanitizeNonverbalExecution(execution),
    normalizationVersion: ANALYSIS_VERSIONS.nonverbalNormalization,
    resultSource: retained ? "retained_previous" : status === "COMPLETED" ? "current_attempt" : "unavailable",
    resultExecution: retained ? { status: "UNKNOWN" } : sanitizeNonverbalExecution(execution),
    diagnostics: Object.fromEntries(["sampledFrames", "processedFrames", "analyzedFrames", "failedFrames", "faceDetectedFrames", "poseDetectedFrames", "handDetectedFrames", "samplingFps", "overallConfidence"].map(key => [key, count(summary[key])])),
  };
}

/** No defaults from the current deployment are applied to historical records. */
export function readAnalysisDiagnostics(record: Record<string, unknown>) {
  const diagnostics = object(record.diagnostics);
  const provenance = object(record.analysisProvenance ?? diagnostics.analysisProvenance);
  const fingerprint = object(record.inputFingerprint ?? diagnostics.inputFingerprint);
  return {
    inputFingerprint: Object.keys(fingerprint).length ? fingerprint : { status: "UNKNOWN", sha256: null },
    analysisProvenance: Object.fromEntries(["stt", "association", "voice", "content", "aggregation", "nonverbal", "feedback"].map(key => [key, Object.keys(object(provenance[key])).length ? object(provenance[key]) : { status: "UNKNOWN" }])),
  };
}
