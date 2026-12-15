import type { NonverbalAnalysisSummary } from "@/lib/nonverbal/metrics";

export class NonverbalAttemptConflictError extends Error {
  constructor(message = "현재 비언어 분석 시도가 변경되었습니다. 최신 결과를 확인합니다.") {
    super(message);
    this.name = "NonverbalAttemptConflictError";
  }
}

export async function saveNonverbalAnalysis(
  fileName: string,
  summary: NonverbalAnalysisSummary,
  recordId: string,
  attemptId: string,
  signal?: AbortSignal,
  provenance?: unknown,
): Promise<{ id: string | null; analysis: NonverbalAnalysisSummary | null }> {
  const response = await fetch("/api/nonverbal", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fileName, recordId, attemptId, analysis: summary, provenance }),
    signal,
  });
  const payload = await response.json().catch(() => ({}));
  if (response.status === 409) throw new NonverbalAttemptConflictError(payload.message);
  if (!response.ok || !payload.ok) throw new Error(payload.message || "비언어 분석 결과를 저장하지 못했습니다.");
  return { id: payload.id ?? null, analysis: payload.data?.analysis ?? null };
}
