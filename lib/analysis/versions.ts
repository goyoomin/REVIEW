/** Application policy IDs introduced with tracing. These are NOT provider model versions.
 * Bump the affected ID when its implementation changes; never backfill older records.
 */
export const ANALYSIS_VERSIONS = {
  sttRequest: "stt-request-v1",
  whisperPrompt: "whisper-context-v1",
  verbatimPrompt: "verbatim-instructions-v1",
  sttQuality: "stt-quality-filter-v1",
  transcriptNormalization: "transcript-normalization-v1",
  contentScoring: "content-rules-v1",
  questionAssociation: "question-segment-overlap-v1",
  scorePolicy: "available-domain-renormalization-v1",
  speakingSpeed: "stt-segment-speech-units-v1",
  filler: "contextual-filler-rules-v1",
  silence: "stt-segment-gaps-v1",
  feedbackPrompt: "interview-narrative-prompt-v2",
  feedbackValidation: "narrative-validation-v1",
  sampling: "duration-adaptive-seek-v1",
  nonverbalNormalization: "nonverbal-normalization-v1",
} as const;

export type StageTrace = Record<string, unknown> & { status: string };
export type TraceObserver = (trace: StageTrace) => void;
export const unknownTrace = (): StageTrace => ({ status: "UNKNOWN" });

/** Observability must never turn a successful analysis into a failure. */
export function observeTrace(observer: TraceObserver | undefined, trace: StageTrace) {
  try { observer?.(trace); } catch { /* Keep the existing analysis contract. */ }
}
