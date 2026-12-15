# Analysis provenance (P3)

This metadata observes existing analysis. It does not select models, change scores,
deduplicate uploads, regenerate feedback, or backfill historical records.

## Storage and trust

`Transcript.inputFingerprint` and `Transcript.analysisProvenance` are optional
Mixed fields with no default value. Old records remain unchanged. Read helpers
report missing stages as `UNKNOWN`, never as the current deployment's version.

The STT route hashes the original media buffer it already fetched for transcription.
Both authenticated private Blob uploads and multipart fallback use these actual
bytes. SHA-256 updates use at most 1 MiB subarray views without an extra file copy.
The existing STT path still buffers the complete file; this change does not make
that path streaming. Existing upload limits remain in force (25 MiB by default).
Hash computation adds no Blob fetch/upload and ignores client hash claims.

`VERIFIED` / `server_bytes` means the digest was independently computed on the
server's STT input. MIME is the declared Blob metadata or multipart Content-Type,
not byte-level format detection. Hash-only errors are recorded as `FAILED` with a
safe code; transcription continues. Hashes never substitute for authentication.

## Stage fields

| Stage | Recorded information |
| --- | --- |
| stt | Requested model, request/prompt/quality/normalization IDs, language, temperature 0, response format, timestamp granularities, explicit timeout/retry options, observed outcome and times |
| association | Executed question/segment association policy ID and completion time |
| voice | Speed/filler/silence policy IDs, actual shared configuration, duration source, segment-based silence availability |
| content | Executed application scoring policy ID and time |
| aggregation | Actual base weights, confidence threshold, policy ID, computed score snapshot and effective included weights saved with the result |
| nonverbal | Server stage and attempt ID, execution report, normalized frame counts/confidence, sampling FPS and result source |
| feedback | Requested model, provider-reported model if available, prompt ID, explicit generation settings, unspecified settings, observed outcome/fallback and times |

STT and GPT record the model requested by the application. Provider internal model
versions are `unknown`; a response model label is not an internal-version guarantee.
GPT does not specify temperature/top_p/seed/max_output_tokens. Metadata stores an
empty explicit-settings object and lists those unspecified settings; it does not
invent provider defaults. Prompts, transcripts, API keys and signed URLs are not
stored in provenance.

Browser MediaPipe reports are explicitly **client reported, not server verified**.
They identify the configured WASM tasks version, application code/sampling IDs,
shared sampling parameters and configuration hash. They do not assert the loaded
JavaScript package or model binary version. Asset locator hashes omit query strings,
fragments and credentials; model binaries are not fetched again for hashing.
Small configuration hashes use WebCrypto; unsupported/unavailable hashing yields
`unknown` and does not block video analysis. Secure-context support was tested on
local Chromium, not all browsers. No browser video-file hashing is introduced.

Existing quality-retention policy is preserved: if an unusable current result is
replaced by a previous usable measurement, `resultSource` is `retained_previous`
and its prior execution conditions are marked unknown rather than attributed to
the current browser. Failed attempts do not claim old frame counts as new samples.

## Atomicity

Nonverbal metadata is in the same owner/attempt/PROCESSING/revision conditional
update as source and final scores. Stale/duplicate requests cannot alter it.
Other stage metadata uses dotted updates, preserving concurrent stages. Feedback
metadata/source writes are fenced by the existing `feedbackStartedAt` lease; a
superseded generator cannot overwrite a newer trace or clear its lease.
Derived scoring provenance uses the same revision condition as derived scores.

## Version maintenance

`lib/analysis/versions.ts` introduces application IDs for the current implementation,
not guessed provider versions. Bump the relevant ID when changing:

- STT request settings/prompts or `stt-transcript-quality.ts` / transcript normalization;
- `feedback.ts` numeric rules, `question-answer-association.ts`, normalization/weight policy;
- `speaking-speed.ts`, `filler-words.ts`, `silence-analysis.ts`;
- feedback prompt templates/context formatting;
- MediaPipe sampling logic or normalization. Existing nonverbal code IDs remain intact.

Do not assign these IDs to older missing metadata or when merely displaying a record.

## Safe comparison

After obtaining two records through existing owned `GET /api/records/:id` responses,
call `compareInterviewDiagnostics(a, b)` from `lib/analysis/compare-diagnostics.ts`.
The utility also accepts internal already-authorized transcript snapshots.
It performs no database queries, cross-user lookup, external calls or writes.

The result compares verified bytes, MIME/size, recorded request/application settings,
stage outcomes, persisted score snapshots and included domains. It returns context
equality flags without printing questions, answers, profile content or identifiers.
Absent or client-claimed hashes never establish identical input. Unknown settings
remain unknown. "Recorded settings same" does not guarantee identical provider
internals/model binary/browser execution, and context equality must also be inspected.

For a real repeatability experiment, obtain approval for paid calls, upload the same
original bytes twice under one test account, keep questions/profile/text edits fixed,
complete both analyses, and compare owned snapshots. Never regenerate old records
just to populate metadata.

## P3 changed files

These are P3 additions/edits; pre-existing uncommitted P1/P2 changes elsewhere are
not additional P3 work.

| Purpose | Files |
| --- | --- |
| Fingerprint, version IDs, trace helpers and safe comparison | `lib/analysis/input-fingerprint.ts`, `lib/analysis/versions.ts`, `lib/analysis/provenance.ts`, `lib/analysis/compare-diagnostics.ts` |
| Optional MongoDB fields | `models/Transcript.ts` |
| STT byte fingerprint and execution trace | `app/api/stt/route.ts`, `lib/transcribe-interview.ts` |
| Feedback execution trace, lease fence and score snapshot | `app/api/feedback/route.ts`, `lib/feedback.ts`, `lib/interview-result-recompute.ts` |
| Browser report and unchanged shared sampling/delegate constants | `lib/nonverbal/provenance.ts`, `lib/nonverbal/constants.ts`, `lib/nonverbal/browser-analyzer.ts` |
| Nonverbal transport and atomic metadata persistence | `lib/client/nonverbal-analysis.ts`, `app/api/nonverbal/route.ts`, `app/record/upload/step3/_hooks/useNonverbalAnalyzer.ts`, `app/record/upload/step3/page.tsx` |
| Existing owned detail response, opt-in diagnostics | `lib/api/serialize-record.ts`, `app/api/records/[id]/route.ts` |
| Tests | `tests/analysis-provenance.test.js`, `tests/stt-provenance-api.test.js`, `tests/nonverbal-attempt-race.test.js`, `tests/feedback-recovery.test.js`, `tests/record-owner-integration.test.js`, `tests/feedback-score.test.js` |
| Browser fixture and documentation | `scripts/check-analysis-provenance.mjs`, `docs/analysis-provenance.md` |

The feedback-score test now installs the existing shared TypeScript loader so it
can resolve the new version module. Its scoring assertions remain unchanged.

## Validation performed

- `node --test --test-reporter=spec tests/*.test.js`: **461 passed, 0 failed, 0 skipped** (baseline 439; 22 added cases).
- `node node_modules/typescript/bin/tsc --noEmit`: passed.
- ESLint on all P3 changed TypeScript/JavaScript files: passed.
- `node node_modules/next/dist/bin/next build`: passed (Next.js 16.3.3).
- `node scripts/check-analysis-provenance.mjs`: Chromium 151.0.7922.34,
  secure localhost WebCrypto, config/asset digests, attempt/provenance transport,
  real zero preserved; no external requests. This is a local API contract fixture,
  not production authentication/database/model execution.
- `node scripts/check-nonverbal-media-loading.mjs`: local generated WebM,
  direct loading success, unchanged 15-second timeout followed by fallback success,
  and direct/fallback failure handling passed. This existing P1 script was rerun
  without modifications.
- API tests execute actual route handlers with isolated auth/DB/Blob/OpenAI mocks.
  They verify direct-upload and multipart bytes, no additional media fetch/upload,
  hashing failure without aborting STT, ownership, CAS/revision, stale/duplicate
  metadata rejection, superseded feedback lease protection and legacy reads.
- Score/PDF report-data equality with and without metadata is asserted. PDF layout
  was not modified; no new visual PDF review was performed for P3.

Logs are under ignored `artifacts/pdf-qa/p3-*.log`; browser evidence is
`artifacts/pdf-qa/p3/browser-provenance.json` and
`artifacts/pdf-qa/analysis-stability/browser-loading.json`.

No external Blob/OpenAI calls, paid repeat analysis, production DB writes, or
historical-record migration were performed. Real MediaPipe binary execution,
Vercel resource use, and Safari/Firefox behavior remain deployment checks.
