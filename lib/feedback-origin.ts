export type NarrativeOrigin = { source: "OPENAI" | "RULES" | "UNKNOWN"; validation: "ACCEPTED" | "EMPTY_ALLOWED" | "PARTIAL" | "FALLBACK" | "REJECTED" | "UNKNOWN"; reasons: string[]; derivedFrom?: string };
export type NarrativeProvenance = {
  schemaVersion: 1; version: string; mode: "OPENAI" | "MIXED" | "RULES";
  fields: Record<string, NarrativeOrigin>;
  questions: Array<{ questionIndex: number; feedback: NarrativeOrigin; improvement: NarrativeOrigin; evidence: "MATCHED" | "ABSENT" | "REJECTED"; association: "VERIFIED" | "UNVERIFIED" }>;
};
const object = (v: unknown): Record<string, unknown> => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
/** Existing metadata only. Never infer individual origins from legacy openai/rules flags. */
export function feedbackGenerationInfo(record: Record<string, unknown>, reused = false) {
  const trace = object(object(record.analysisProvenance ?? object(record.diagnostics).analysisProvenance).feedback);
  const narrative = object(trace.narrative);
  const known = narrative.schemaVersion === 1 && ["OPENAI", "MIXED", "RULES"].includes(String(narrative.mode));
  return { mode: known ? narrative.mode as NarrativeProvenance["mode"] : "UNKNOWN" as const,
    delivery: reused ? "REUSED" as const : "STORED" as const,
    fields: known ? object(narrative.fields) : {}, questions: known && Array.isArray(narrative.questions) ? narrative.questions : [],
  };
}
