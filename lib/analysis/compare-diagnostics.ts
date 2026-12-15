import { object, readAnalysisDiagnostics } from "./provenance";

type Equality = "SAME" | "DIFFERENT" | "UNKNOWN";
const keys = ["content", "voice", "nonverbal"] as const;
const score = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(object(value)[key])}`).join(",")}}`;
  return JSON.stringify(value) ?? "undefined";
}
const equal = (a: unknown, b: unknown): Equality => a === undefined || b === undefined ? "UNKNOWN" : stable(a) === stable(b) ? "SAME" : "DIFFERENT";
const known = (value: unknown): boolean => value !== undefined && value !== null && value !== "unknown" && value !== "UNKNOWN" &&
  (Array.isArray(value) ? value.every(known) : typeof value !== "object" || Object.values(object(value)).every(known));
const configEqual = (a: unknown, b: unknown): Equality => known(a) && known(b) ? equal(a, b) : "UNKNOWN";

function settings(stage: string, value: unknown): unknown {
  const trace = object(value);
  if (trace.status === "UNKNOWN" || !trace.status) return undefined;
  switch (stage) {
    case "stt": return { model: trace.requestedModel, versions: trace.versions, settings: trace.settings };
    case "feedback": return { model: trace.requestedModel, versions: trace.versions, explicit: trace.explicitGenerationSettings, unspecified: trace.unspecifiedGenerationSettings, transport: trace.transportSettings };
    case "voice": return { versions: trace.versions, settings: trace.settings };
    case "association": return trace.rulesVersion;
    case "content": return trace.rulesVersion;
    case "aggregation": return { policy: trace.policyVersion, weights: trace.baseWeights, threshold: trace.nonverbalConfidenceThreshold };
    case "nonverbal": {
      if (trace.status === "SKIPPED") return { mode: "SKIPPED" };
      const execution = object(trace.resultSource === "retained_previous" ? trace.resultExecution : trace.execution);
      if (execution.status !== "REPORTED") return undefined;
      return { code: execution.codeVersion, tasks: execution.tasksVersion, sampling: execution.samplingVersion,
        config: execution.configSha256, delegate: execution.delegate, runningMode: execution.runningMode, liveCoachApplied: execution.liveCoachApplied,
        mergedVersion: execution.liveCoachApplied === true ? execution.resultAnalysisVersion : "not_applied",
        assets: Object.fromEntries(Object.entries(object(execution.assets)).map(([key, value]) => [key, object(value).locatorSha256])) };
    }
  }
}

function scoreSnapshot(record: Record<string, unknown>) {
  const aggregation = object(readAnalysisDiagnostics(record).analysisProvenance.aggregation);
  const snapshot = object(aggregation.scoreSnapshot);
  const overall = score(object(record.resultAnalysis).overallScore ?? object(object(record.feedback).scoreBreakdown).overallScore);
  const confirmed = overall !== null && score(snapshot.overallScore) === overall;
  return {
    storedOverall: overall, basis: confirmed ? "stored_execution_snapshot" : "overall_only",
    domains: confirmed ? { content: score(snapshot.contentScore), voice: score(snapshot.voiceScore), nonverbal: score(snapshot.nonverbalScore) } : null,
    includedDomains: confirmed && Array.isArray(snapshot.includedDomains) ? snapshot.includedDomains.filter(key => keys.includes(key)) : null,
    appliedWeights: confirmed ? snapshot.appliedWeights ?? null : null,
  };
}

/** For already-authorized snapshots only. No DB queries, cross-user hash search,
 * writes, transcript output, or current-version defaults for historical records.
 */
export function compareInterviewDiagnostics(a: Record<string, unknown>, b: Record<string, unknown>) {
  const left = readAnalysisDiagnostics(a), right = readAnalysisDiagnostics(b);
  const validFingerprint = (value: Record<string, unknown>) => value.status === "VERIFIED" && value.verification === "server_bytes" && value.algorithm === "SHA-256" &&
    typeof value.sha256 === "string" && /^[a-f0-9]{64}$/i.test(value.sha256) && typeof value.byteSize === "number" && Number.isSafeInteger(value.byteSize) && value.byteSize >= 0;
  const fingerprints = [left.inputFingerprint, right.inputFingerprint];
  const input: Equality = fingerprints.every(validFingerprint)
    ? fingerprints[0].sha256 !== fingerprints[1].sha256 ? "DIFFERENT" : fingerprints[0].byteSize === fingerprints[1].byteSize ? "SAME" : "UNKNOWN"
    : "UNKNOWN";
  const stages = Object.keys(left.analysisProvenance);
  const configurationByStage = { ...Object.fromEntries(stages.map(stage => [stage, configEqual(settings(stage, left.analysisProvenance[stage]), settings(stage, right.analysisProvenance[stage]))])), mediaMime: equal(fingerprints[0].mimeType, fingerprints[1].mimeType) };
  const configuration: Equality = Object.values(configurationByStage).includes("DIFFERENT") ? "DIFFERENT" : Object.values(configurationByStage).every(value => value === "SAME") ? "SAME" : "UNKNOWN";
  const scores = [scoreSnapshot(a), scoreSnapshot(b)];
  const stageStatuses = [left, right].map(item => Object.fromEntries(stages.map(stage => [stage, object(item.analysisProvenance[stage]).status ?? "UNKNOWN"])));
  const questionContext = (record: Record<string, unknown>) => Array.isArray(record.qaPairs)
    ? record.qaPairs.map(value => { const pair = object(value); return [pair.questionIndex, pair.questionText, pair.answerText, pair.answerStartTime, pair.answerEndTime]; }) : record.question;
  const profileContext = (value: unknown) => value == null ? undefined : Object.fromEntries(
    ["job", "jobDetail", "level", "concerns", "targetCompany", "educationLevel", "graduationStatus", "major"].map(key => [key, object(value)[key]])
  );
  const overallChanged = scores[0].storedOverall === null || scores[1].storedOverall === null ? null : scores[0].storedOverall !== scores[1].storedOverall;
  return {
    input, size: equal(fingerprints[0].byteSize, fingerprints[1].byteSize), mime: equal(fingerprints[0].mimeType, fingerprints[1].mimeType),
    configuration, configurationByStage, stageStatuses,
    nonverbalOutcomeChanged: stageStatuses.some(status => status.nonverbal === "UNKNOWN") ? null : stageStatuses[0].nonverbal !== stageStatuses[1].nonverbal,
    context: { sttTranscript: equal(a.rawTranscript ?? a.transcriptText, b.rawTranscript ?? b.transcriptText), transcript: equal(a.normalizedTranscript ?? a.transcriptText, b.normalizedTranscript ?? b.transcriptText), questionsAndAnswers: equal(questionContext(a), questionContext(b)), profile: equal(profileContext(a.profileSnapshot), profileContext(b.profileSnapshot)) },
    scores: { left: scores[0], right: scores[1], overallChanged,
      changedDomains: scores.every(item => item.domains) ? keys.filter(key => scores[0].domains![key] !== scores[1].domains![key]) : null,
      includedDomains: equal(scores[0].includedDomains ?? undefined, scores[1].includedDomains ?? undefined),
    },
    classification: input === "UNKNOWN" ? "입력 동일 여부 확인 불가" : input === "DIFFERENT" ? "입력 다름"
      : configuration === "DIFFERENT" ? "입력 동일 / 기록된 분석 설정 다름"
      : configuration === "UNKNOWN" ? "입력 동일 / 분석 설정 일부 미확인"
      : overallChanged ? "입력 동일 / 기록된 분석 설정 동일 / 결과 다름" : "입력 동일 / 기록된 분석 설정 동일",
    configurationScope: "recorded_request_and_application_settings",
    limitations: ["제공자의 내부 모델 버전은 확인되지 않았습니다.", "비언어 실행 설정은 클라이언트 보고값이며 모델 파일 바이너리 동일성은 확인되지 않았습니다."],
  };
}
