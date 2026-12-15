import { recomputeStoredInterviewResult } from "@/lib/interview-result-recompute";

type StoredRecord = Record<string, unknown>;

type RecomputeResult = ReturnType<typeof recomputeStoredInterviewResult>;

type PersistOptions<TRecord extends StoredRecord> = {
  updateSource: () => Promise<TRecord | null>;
  readLatest: () => Promise<TRecord | null>;
  writeDerived: (
    revision: number,
    result: RecomputeResult
  ) => Promise<TRecord | null>;
  maxAttempts?: number;
};

function getRevision(record: StoredRecord) {
  const revision = Number(record.analysisRevision);
  return Number.isSafeInteger(revision) && revision >= 0 ? revision : 0;
}

/**
 * Persists one source domain first, then derives scores from a revision-stable
 * snapshot. A concurrent source write invalidates the conditional derived write.
 */
export async function persistSourceAndRecompute<TRecord extends StoredRecord>({
  updateSource,
  readLatest,
  writeDerived,
  maxAttempts = 4,
}: PersistOptions<TRecord>) {
  let record = await updateSource();

  for (let attempt = 0; record && attempt < maxAttempts; attempt += 1) {
    const revision = getRevision(record);
    const recomputed = recomputeStoredInterviewResult(record);
    const updated = await writeDerived(revision, recomputed);
    if (updated) return { record: updated, recomputed };
    record = await readLatest();
  }

  return null;
}

/** Commit a fenced source and its derived result in ONE document update.
 * A revision conflict retries from a fresh snapshot; a lost attempt stops immediately.
 * The existing two-phase helper remains available to the other analysis domains.
 */
export async function persistConditionalSourceAndRecompute<TRecord extends StoredRecord>({
  readLatest,
  isCurrent,
  prepareSource,
  commit,
  maxAttempts = 4,
}: {
  readLatest: () => Promise<TRecord | null>;
  isCurrent: (record: TRecord) => boolean;
  prepareSource: (record: TRecord) => TRecord;
  commit: (snapshot: TRecord, revision: number, source: TRecord, result: RecomputeResult) => Promise<TRecord | null>;
  maxAttempts?: number;
}) {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const snapshot = await readLatest();
    if (!snapshot || !isCurrent(snapshot)) return null;
    const revision = getRevision(snapshot);
    const source = prepareSource(snapshot);
    const result = recomputeStoredInterviewResult(source);
    const saved = await commit(snapshot, revision, source, result);
    if (saved) return saved;
  }
  return null;
}
