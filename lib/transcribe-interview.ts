import type OpenAI from "openai";
import type { Uploadable } from "openai/uploads";
import { STT_VERBATIM_PROMPT, STT_WHISPER_PROMPT } from "./config/analysis";
import { sanitizeSttTranscript } from "./stt-transcript-quality";

import { ANALYSIS_VERSIONS, observeTrace, type TraceObserver } from "./analysis/versions";

export async function transcribeInterview(
  client: OpenAI,
  file: Uploadable,
  model: string,
  signal?: AbortSignal,
  observer?: TraceObserver,
) {
  const whisper = model === "whisper-1";
  const startedAt = new Date().toISOString();
  const metadata = {
    requestedModel: model, providerInternalVersion: "unknown", startedAt,
    executionObserved: true,
    versions: { request: ANALYSIS_VERSIONS.sttRequest, prompt: whisper ? ANALYSIS_VERSIONS.whisperPrompt : ANALYSIS_VERSIONS.verbatimPrompt, qualityFilter: ANALYSIS_VERSIONS.sttQuality, normalization: ANALYSIS_VERSIONS.transcriptNormalization },
    settings: { language: "ko", temperature: 0, responseFormat: whisper ? "verbose_json" : "json", timestampGranularities: whisper ? ["segment"] : [], transport: { timeoutMs: 60_000, maxRetries: 0 } },
  };
  observeTrace(observer, { ...metadata, status: "PROCESSING" });
  try {
    if (whisper) {
      const result = await client.audio.transcriptions.create({
        file, model, language: "ko", response_format: "verbose_json",
        timestamp_granularities: ["segment"], prompt: STT_WHISPER_PROMPT, temperature: 0,
      }, { signal, timeout: 60_000, maxRetries: 0 });
      const checked = sanitizeSttTranscript(result.text, result.segments ?? []);
      observeTrace(observer, { ...metadata, status: "COMPLETED", completedAt: new Date().toISOString(), rejectedSegmentCount: checked.rejectedSegmentCount, usedQualityMetadata: checked.usedQualityMetadata });
      return checked;
    }
    // GPT-4o transcription models support JSON, not Whisper's verbose JSON.
    const result = await client.audio.transcriptions.create({
      file, model, language: "ko", response_format: "json",
      prompt: STT_VERBATIM_PROMPT, temperature: 0,
    }, { signal, timeout: 60_000, maxRetries: 0 });
    const checked = sanitizeSttTranscript(result.text, []);
    observeTrace(observer, { ...metadata, status: "COMPLETED", completedAt: new Date().toISOString(), rejectedSegmentCount: checked.rejectedSegmentCount, usedQualityMetadata: checked.usedQualityMetadata });
    return checked;
  } catch (error) {
    observeTrace(observer, { ...metadata, status: "FAILED", completedAt: new Date().toISOString(), failureCode: "STT_REQUEST_FAILED" });
    throw error;
  }
}
