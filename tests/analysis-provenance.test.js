const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { createHash } = require('node:crypto');
require('./helpers/ts-support')();
let feedbackRequest, feedbackReply, feedbackFailure;
const originalLoad = Module._load;
Module._load = function(request, ...args) {
  if (request === 'openai') return class {
    responses = { create: async request => { feedbackRequest = request; if (feedbackFailure) throw new Error('fixture credential must not enter trace'); return feedbackReply; } };
  };
  return originalLoad.call(this, request, ...args);
};
const { generateFeedbackWithGPT } = require('../lib/feedback.ts');
const { recomputeStoredInterviewResult } = require('../lib/interview-result-recompute.ts');
Module._load = originalLoad;
const { fingerprintInput, FINGERPRINT_CHUNK_BYTES } = require('../lib/analysis/input-fingerprint.ts');
const { transcribeInterview } = require('../lib/transcribe-interview.ts');
const { readAnalysisDiagnostics, voiceProvenance, sanitizeNonverbalExecution } = require('../lib/analysis/provenance.ts');
const { ANALYSIS_VERSIONS } = require('../lib/analysis/versions.ts');
const { compareInterviewDiagnostics } = require('../lib/analysis/compare-diagnostics.ts');
const { nonverbalClientProvenance } = require('../lib/nonverbal/provenance.ts');
const Transcript = require('../models/Transcript.ts').default;
const { reportFixture } = require('./helpers/pdf-fixtures');
const { buildInterviewReport } = require('../lib/pdf/interview-report-data.ts');
test.beforeEach(() => { feedbackFailure = false; feedbackRequest = null; feedbackReply = { model: 'fixture-provider-model', output_text: JSON.stringify({ summary: 'fixture summary', strengths: ['fixture strength'], improvements: ['fixture improvement'], nextPracticeTips: ['fixture practice'] }) }; });

test('server byte hashes match for identical buffers and change with bytes, independent of MIME/name', () => {
  const bytes = Buffer.from([0, 1, 255, 18]);
  const a = fingerprintInput(bytes, 'video/mp4', 'blob_metadata');
  const b = fingerprintInput(Buffer.from(bytes), 'audio/mp4', 'multipart_header');
  assert.equal(a.sha256, createHash('sha256').update(bytes).digest('hex'));
  assert.equal(a.sha256, b.sha256);
  assert.notEqual(a.sha256, fingerprintInput(Buffer.from([0, 1, 254, 18]), 'video/mp4', 'blob_metadata').sha256);
  assert.equal(a.byteSize, 4); assert.equal(a.mimeType, 'video/mp4');
  assert.equal(a.verification, 'server_bytes'); assert.equal(a.status, 'VERIFIED');
});
test('hash failure records a safe failure without throwing or retaining secret error messages', () => {
  const trace = fingerprintInput(Buffer.from('fixture'), ' VIDEO/MP4 ', 'blob_metadata', () => { throw new Error('SECRET_SIGNED_URL'); });
  assert.equal(trace.status, 'FAILED'); assert.equal(trace.sha256, null); assert.equal(trace.byteSize, 7);
  assert.equal(trace.mimeType, 'video/mp4'); assert(!JSON.stringify(trace).includes('SECRET'));
});
test('large already-loaded buffers are hashed through bounded views without another file allocation', () => {
  const bytes = Buffer.alloc(9 * FINGERPRINT_CHUNK_BYTES + 13, 7); let calls = 0;
  const trace = fingerprintInput(bytes, 'video/mp4', 'blob_metadata', algorithm => {
    const hash = createHash(algorithm);
    return { update(view) { calls++; assert(view.byteLength <= FINGERPRINT_CHUNK_BYTES); assert.equal(view.buffer, bytes.buffer); hash.update(view); }, digest: format => hash.digest(format) };
  });
  assert.equal(calls, 10); assert.equal(trace.sha256, createHash('sha256').update(bytes).digest('hex'));
});
test('STT metadata describes the exact Whisper/JSON requests, transport and observed quality filter', async () => {
  for (const model of ['whisper-1', 'fixture-json-transcribe']) {
    let request, transport, trace;
    const client = { audio: { transcriptions: { create: async (body, options) => { request = body; transport = options; return { text: 'fixture answer', segments: [{ start: 0, end: 2, text: 'fixture answer' }] }; } } } };
    await transcribeInterview(client, {}, model, undefined, value => { trace = value; });
    assert.equal(trace.status, 'COMPLETED'); assert.equal(trace.requestedModel, request.model);
    assert.equal(trace.settings.temperature, request.temperature); assert.equal(trace.settings.language, request.language);
    assert.equal(trace.settings.responseFormat, request.response_format);
    assert.deepEqual(trace.settings.timestampGranularities, request.timestamp_granularities ?? []);
    assert.equal(trace.settings.transport.timeoutMs, transport.timeout); assert.equal(trace.settings.transport.maxRetries, transport.maxRetries);
    assert.equal(trace.versions.qualityFilter, ANALYSIS_VERSIONS.sttQuality);
    assert.equal(trace.providerInternalVersion, 'unknown'); assert(!JSON.stringify(trace).includes(request.prompt));
  }
});
test('STT failure is observable and trace-observer failures do not change recognition behavior', async () => {
  let trace;
  await assert.rejects(transcribeInterview({ audio: { transcriptions: { create: async () => { throw new Error('private'); } } } }, {}, 'whisper-1', undefined, value => { trace = value; }));
  assert.equal(trace.status, 'FAILED'); assert(!JSON.stringify(trace).includes('private'));
  const result = await transcribeInterview({ audio: { transcriptions: { create: async () => ({ text: 'fixture answer', segments: [] }) } } }, {}, 'whisper-1', undefined, () => { throw new Error('observer only'); });
  assert.equal(result.transcript, 'fixture answer');
});
test('GPT metadata separates requested and provider-reported model and never invents generation defaults', async () => {
  let trace;
  const result = await generateFeedbackWithGPT({ transcript: '저는 프로젝트에서 API 응답을 개선했습니다. 구체적인 근거를 비교해 응답 시간을 30% 줄였습니다.' }, value => { trace = value; });
  assert.equal(trace.status, 'COMPLETED'); assert.equal(result.generationSource, 'openai');
  assert.equal(trace.requestedModel, feedbackRequest.model); assert.equal(trace.providerReportedModel, 'fixture-provider-model');
  assert.equal(trace.providerInternalVersion, 'unknown'); assert.equal(trace.versions.prompt, ANALYSIS_VERSIONS.feedbackPrompt);
  assert.deepEqual(trace.explicitGenerationSettings, {});
  for (const key of ['temperature', 'seed', 'top_p', 'max_output_tokens']) { assert(!Object.hasOwn(feedbackRequest, key)); assert(trace.unspecifiedGenerationSettings.includes(key)); }
  assert(!JSON.stringify(trace).includes('프로젝트')); assert(!JSON.stringify(trace).includes('input_text'));
});
test('failed GPT requests identify rules fallback without leaking the error or changing numeric scoring', async () => {
  feedbackFailure = true; let trace;
  const input = { transcript: '저는 프로젝트에서 API를 구현하고 결과를 비교했습니다.' };
  const result = await generateFeedbackWithGPT(input, value => { trace = value; });
  assert.equal(trace.status, 'FAILED'); assert.equal(trace.resultSource, 'rules');
  assert.equal(result.generationSource, 'rules'); assert(!JSON.stringify(trace).includes('credential'));
  assert.equal(result.score, recomputeStoredInterviewResult({ normalizedTranscript: input.transcript }).scoreBreakdown.overallScore);
});
test('rule traces capture exact calculated scores and actual weights without mutating the source or PDF', () => {
  const record = reportFixture(), before = JSON.stringify(record), pdfBefore = buildInterviewReport(record);
  const calculated = recomputeStoredInterviewResult(record);
  assert.equal(calculated.provenance.content.rulesVersion, ANALYSIS_VERSIONS.contentScoring);
  assert.deepEqual(calculated.provenance.aggregation.baseWeights, { content: .5, voice: .25, nonverbal: .25 });
  assert.equal(calculated.provenance.aggregation.scoreSnapshot.overallScore, record.resultAnalysis.overallScore);
  record.analysisProvenance = calculated.provenance;
  assert.deepEqual(buildInterviewReport(record), pdfBefore);
  delete record.analysisProvenance; assert.equal(JSON.stringify(record), before);
  const voice = voiceProvenance(record.analysis.speakingSpeed, 3);
  assert.equal(voice.versions.filler, ANALYSIS_VERSIONS.filler); assert.equal(voice.versions.silence, ANALYSIS_VERSIONS.silence);
});
test('schema stores optional diagnostic fields, leaves legacy defaults absent, and preserves profile snapshots', async () => {
  const legacy = new Transcript({ userId: 'fixture' });
  assert.equal(legacy.inputFingerprint, undefined); assert.equal(legacy.analysisProvenance, undefined);
  const record = reportFixture(); record.inputFingerprint = fingerprintInput(Buffer.from('fixture'), 'video/mp4', 'blob_metadata');
  record.analysisProvenance = recomputeStoredInterviewResult(record).provenance;
  const doc = new Transcript(record); await doc.validate();
  const stored = JSON.parse(JSON.stringify(doc.toObject()));
  assert.equal(stored.inputFingerprint.sha256, record.inputFingerprint.sha256);
  assert.equal(stored.analysisProvenance.content.rulesVersion, ANALYSIS_VERSIONS.contentScoring);
  assert.deepEqual(stored.profileSnapshot.concerns, record.profileSnapshot.concerns);
});
test('historical diagnostics stay unknown and client-claimed hashes never establish identical input', () => {
  const record = reportFixture(), before = JSON.stringify(record);
  const read = readAnalysisDiagnostics(record);
  assert.equal(read.inputFingerprint.status, 'UNKNOWN');
  assert(Object.values(read.analysisProvenance).every(value => value.status === 'UNKNOWN'));
  assert.equal(compareInterviewDiagnostics(record, record).input, 'UNKNOWN');
  record.inputFingerprint = { ...fingerprintInput(Buffer.from('fixture'), 'video/mp4', 'blob_metadata'), verification: 'client_claim' };
  assert.equal(compareInterviewDiagnostics(record, record).input, 'UNKNOWN');
  delete record.inputFingerprint; assert.equal(JSON.stringify(record), before);
});
async function tracedRecord() {
  const record = reportFixture();
  record.inputFingerprint = fingerprintInput(Buffer.from('fixture bytes'), 'video/mp4', 'blob_metadata');
  const provenance = recomputeStoredInterviewResult(record).provenance;
  let stt, feedback;
  await transcribeInterview({ audio: { transcriptions: { create: async () => ({ text: 'fixture', segments: [] }) } } }, {}, 'whisper-1', undefined, value => { stt = value; });
  await generateFeedbackWithGPT({ transcript: 'fixture answer' }, value => { feedback = value; });
  const execution = sanitizeNonverbalExecution({ ...await nonverbalClientProvenance(), liveCoachApplied: false });
  record.analysisProvenance = { ...provenance, stt, feedback, association: { status: 'COMPLETED', rulesVersion: ANALYSIS_VERSIONS.questionAssociation }, voice: voiceProvenance(record.analysis.speakingSpeed, 3), nonverbal: { status: 'COMPLETED', execution, resultSource: 'current_attempt' } };
  return record;
}
test('comparison distinguishes same recorded conditions, changed settings, missing metadata and different bytes safely', async () => {
  const a = await tracedRecord(), b = structuredClone(a);
  const same = compareInterviewDiagnostics(a, b);
  assert.equal(same.input, 'SAME'); assert.equal(same.configuration, 'SAME');
  const apiSnapshot = { ...a, diagnostics: readAnalysisDiagnostics(a) };
  delete apiSnapshot.inputFingerprint; delete apiSnapshot.analysisProvenance;
  assert.deepEqual(compareInterviewDiagnostics(a, apiSnapshot).scores.left, compareInterviewDiagnostics(a, apiSnapshot).scores.right);
  assert.equal(compareInterviewDiagnostics(a, apiSnapshot).configuration, 'SAME');
  b.profileSnapshot._id = 'different-subdocument-id';
  assert.equal(compareInterviewDiagnostics(a, b).context.profile, 'SAME');
  b.inputFingerprint.mimeType = 'audio/mp4';
  assert.equal(compareInterviewDiagnostics(a, b).configurationByStage.mediaMime, 'DIFFERENT');
  b.inputFingerprint.mimeType = a.inputFingerprint.mimeType;
  b.analysisProvenance.stt.requestedModel = 'different-request-model';
  assert.equal(compareInterviewDiagnostics(a, b).configurationByStage.stt, 'DIFFERENT');
  b.inputFingerprint = fingerprintInput(Buffer.from('different fixture'), 'video/mp4', 'blob_metadata');
  assert.equal(compareInterviewDiagnostics(a, b).input, 'DIFFERENT');
  delete b.inputFingerprint; assert.equal(compareInterviewDiagnostics(a, b).input, 'UNKNOWN');
  const output = JSON.stringify(compareInterviewDiagnostics(a, b));
  assert(!output.includes(a.transcriptText)); assert(!output.includes(a.qaPairs[0].questionText)); assert(!output.includes(a._id));
});
test('comparison exposes nonverbal outcome, excluded domains and exact score changes', async () => {
  const a = await tracedRecord(), b = structuredClone(a);
  b.nonverbalStatus = 'FAILED'; b.analysis.nonverbal = null;
  const calculated = recomputeStoredInterviewResult(b);
  b.resultAnalysis.overallScore = calculated.scoreBreakdown.overallScore;
  b.analysisProvenance = { ...b.analysisProvenance, ...calculated.provenance, nonverbal: { ...b.analysisProvenance.nonverbal, status: 'FAILED' } };
  const compared = compareInterviewDiagnostics(a, b);
  assert.equal(compared.nonverbalOutcomeChanged, true); assert.equal(compared.scores.overallChanged, true);
  assert.deepEqual(compared.scores.changedDomains, ['nonverbal']); assert.equal(compared.scores.includedDomains, 'DIFFERENT');
  assert.equal(compared.scores.right.appliedWeights.content, 2 / 3);
});
test('nonverbal reporting hashes locators/config only, filters arbitrary client fields and handles unavailable WebCrypto', async () => {
  const browser = await nonverbalClientProvenance();
  assert.match(browser.configSha256, /^[a-f0-9]{64}$/); assert.match(browser.assets.face.locatorSha256, /^[a-f0-9]{64}$/);
  const safe = sanitizeNonverbalExecution({ ...browser, rawUrl: 'https://private.test/?secret=TOKEN', apiKey: 'SECRET', prompt: 'PII' });
  assert(!JSON.stringify(safe).includes('TOKEN')); assert(!JSON.stringify(safe).includes('SECRET')); assert(!JSON.stringify(safe).includes('PII'));
  assert.equal(safe.trust, 'client_reported_not_server_verified'); assert.equal(safe.assets.face.binaryVersion, 'unknown');
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  try { Object.defineProperty(globalThis, 'crypto', { value: {}, configurable: true }); assert.equal((await nonverbalClientProvenance()).configSha256, 'unknown'); }
  finally { if (descriptor) Object.defineProperty(globalThis, 'crypto', descriptor); else delete globalThis.crypto; }
});
