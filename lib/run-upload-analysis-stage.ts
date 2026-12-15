import OpenAI from "openai";
import { prepareInterviewTranscriptionFile } from "@/lib/prepare-interview-transcription-file";
import { getOriginalMediaFromBlob } from "@/lib/blob-media";
import { getOpenAIApiKey, OPENAI_MODELS } from "@/lib/config/openai";
import { transcribeInterview } from "@/lib/transcribe-interview";
import { normalizeTimedTranscriptSegments } from "@/lib/question-answer-association";
import { normalizeTranscriptForDisplay } from "@/lib/transcript-utils";
import { analyzeSpeakingSpeed } from "@/lib/speaking-speed";
import { analyzeSilence, getSilenceStatus } from "@/lib/silence-analysis";
import { analyzeFillerWords } from "@/lib/filler-words";
import { initialProvenance, voiceProvenance } from "@/lib/analysis/provenance";
import type { StageTrace } from "@/lib/analysis/versions";
import { analyzeUploadAnswers } from "@/lib/analyze-upload-answers";
import { analyzeUploadVideo } from "@/lib/analyze-upload-video";
import { analyzeRecordFeedback } from "@/lib/analyze-record-feedback";
import type { UploadAnalysisJob } from "@/lib/upload-analysis-queue";
import Transcript from "@/models/Transcript";

export async function runUploadAnalysisStage(job: UploadAnalysisJob, signal: AbortSignal) {
  const filter = { _id: job._id, userId: job.userId, interviewMode: "UPLOAD" };
  const record = await Transcript.findOne(filter).lean();
  if (!record) throw new Error("Upload record not found.");

  const readMedia = async () => {
    if (!record.blobPathname || record.blobAccess !== "private") throw new Error("Upload media not found.");
    const media = await getOriginalMediaFromBlob({ locator: record.blobPathname, access: "private" });
    if (!media || media.statusCode !== 200 || !media.stream) throw new Error("Upload media unavailable.");
    const bytes = Buffer.from(await new Response(media.stream).arrayBuffer());
    if (bytes.length !== record.blobSize) throw new Error("Unexpected upload media size.");
    signal.throwIfAborted();
    return bytes;
  };

  if (job.stage === "transcription") {
    if (record.normalizedTranscript) return;
    const file = await prepareInterviewTranscriptionFile(await readMedia(), record.fileName, record.blobContentType, signal);
    const client = new OpenAI({ apiKey: getOpenAIApiKey() });
    let trace: StageTrace | undefined;
    const result = await transcribeInterview(client, file, OPENAI_MODELS.stt, signal, value => { trace = value; });
    const transcript = result.transcript;
    if (!transcript.trim()) throw new Error("No usable speech in upload.");
    const normalizedTranscript = normalizeTranscriptForDisplay(transcript);
    const segments = normalizeTimedTranscriptSegments(result.segments);
    const speakingSpeed = analyzeSpeakingSpeed(transcript, segments);
    const silenceAnalysis = analyzeSilence(segments);
    const fillerWord = analyzeFillerWords(transcript, { segments });
    signal.throwIfAborted();
    await Transcript.updateOne(filter, { $set: {
      transcriptText: transcript, rawTranscript: transcript, analysisTranscript: transcript,
      normalizedTranscript, editedText: normalizedTranscript, transcriptSegments: segments,
      "analysis.speakingSpeed": speakingSpeed, "analysis.silenceAnalysis": silenceAnalysis,
      "analysis.silenceTime": { totalSeconds: silenceAnalysis.silenceStats.totalSilenceTime, status: getSilenceStatus(silenceAnalysis) },
      "analysis.fillerWord": fillerWord,
      analysisProvenance: {
        ...initialProvenance(record.nonverbalStatus === "SKIPPED" ? "SKIPPED" : "PENDING"),
        stt: trace, voice: voiceProvenance(speakingSpeed, segments.length),
      },
    } });
    return;
  }

  if (job.stage === "matching") {
    const transcript = record.normalizedTranscript || record.transcriptText;
    if (!transcript || !job.questions?.length) throw new Error("Matching input unavailable.");
    return analyzeUploadAnswers(transcript, job.questions.map(question => question.text), signal);
  }

  if (job.stage === "nonverbal") {
    if (record.nonverbalStatus === "COMPLETED") return;
    const analysis = record.analysis;
    const summary = await analyzeUploadVideo(await readMedia(), record.blobContentType, {
      speakingRate: Number(analysis?.speakingSpeed?.averageSpeechRate ?? 0),
      pauseRatio: 0,
      fillerWordCount: Number(analysis?.fillerWord?.totalCount ?? 0),
    }, signal);
    signal.throwIfAborted();
    if (!summary.sampledFrames) throw new Error("Video did not contain usable frames.");
    await Transcript.updateOne(filter, { $set: {
      "analysis.nonverbal": summary, nonverbalStatus: "COMPLETED", nonverbalUpdatedAt: new Date(),
    } });
    return;
  }

  const response = await analyzeRecordFeedback(new Request("http://localhost/api/feedback", {
    method: "POST", body: JSON.stringify({ recordId: String(job._id) }), signal,
  }), { userId: job.userId, email: "", recordUserIds: [job.userId], includeAnonymous: false }, { applyRateLimit: false });
  if (!response.ok || response.status === 202) throw new Error("Feedback did not complete.");
}
