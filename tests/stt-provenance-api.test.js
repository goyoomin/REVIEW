const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { createHash } = require('node:crypto');
require('./helpers/ts-support')();
const { fingerprintInput } = require('../lib/analysis/input-fingerprint.ts');
let record, bytes, authenticated, hashFailure, sttFailure, requests, uploads;
const clone = value => structuredClone(value);
const recordId = '2123456789abcdef01234567';
const text = '어, 저는 프로젝트에서 응답 지연을 분석하고 캐시를 구현했습니다. 그 결과 처리 시간을 30% 줄였습니다.';
function apply(update) {
  for (const [key, value] of Object.entries(update.$set ?? {})) {
    const parts = key.split('.'); let target = record;
    for (const part of parts.slice(0, -1)) target = target[part] ??= {};
    target[parts.at(-1)] = clone(value);
  }
}
const originalLoad = Module._load;
Module._load = function(request, ...args) {
  if (request === 'openai') return class {
    audio = { transcriptions: { create: async (request, options) => {
      requests.push({ request, options });
      if (sttFailure) throw new Error('fixture STT failure');
      return { text, segments: [{ start: 0, end: 12, text }] };
    } } };
  };
  if (request === 'openai/uploads') return { toFile: async buffer => ({ fixtureBytes: buffer }) };
  if (request === 'next/server') return { NextResponse: { json: (data, options) => Response.json(data, options) } };
  if (request === 'next-auth') return { getServerSession: async () => ({ user: { email: 'fixture@example.test' } }) };
  if (request === '@/lib/auth/options') return { authOptions: {} };
  if (request === '@/lib/api/record-access') return {
    requireRecordOwner: async () => authenticated ? { ok: true, owner: { userId: 'owner' } } : { ok: false, response: Response.json({}, { status: 401 }) },
    badRequestResponse: error => Response.json({ error }, { status: 400 }), rateLimitedResponse: () => Response.json({}, { status: 429 }),
  };
  if (request === '@/lib/api/rate-limit') return { checkApiRateLimit: async () => ({ ok: true }) };
  if (request === '@/lib/config/openai') return { getOpenAIApiKey: () => 'fixture-only', assertOpenAIApiKey() {}, OPENAI_MODELS: { stt: 'whisper-1' } };
  if (request === '@/lib/mongodb') return async () => {};
  if (request === '@/models/User') return { findOne: () => ({ select() { return this; }, lean: async () => ({ profile: { job: 'backend', concerns: [] } }) }) };
  if (request === '@/models/Transcript') return {
    create: async value => { record = { _id: recordId, ...clone(value) }; return clone(record); },
    findByIdAndUpdate: async (_id, update) => { apply(update); return clone(record); },
  };
  if (request === '@/lib/analysis/input-fingerprint') return { fingerprintInput: (...args) => hashFailure ? { status: 'FAILED', sha256: null, byteSize: args[0].length, mimeType: args[1], failureCode: 'HASH_COMPUTATION_FAILED' } : fingerprintInput(...args) };
  if (request === '@/lib/upload-ticket') return { verifyUploadTicket: () => ({ userId: 'owner', pathname: 'fixture/original.mp4', size: bytes.length, contentType: 'video/mp4', fileName: 'fixture.mp4' }) };
  if (request === '@/lib/blob-media') return {
    headOriginalMediaFromBlob: async () => ({ pathname: 'fixture/original.mp4', size: bytes.length, contentType: 'video/mp4' }),
    getOriginalMediaFromBlob: async () => ({ statusCode: 200, stream: new ReadableStream({ start(controller) { controller.enqueue(bytes); controller.close(); } }) }),
    uploadOriginalMediaToBlob: async ({ body }) => { uploads++; assert.deepEqual(body, bytes); return { pathname: 'fixture/original.mp4', size: bytes.length, contentType: 'video/mp4', access: 'private' }; },
  };
  return originalLoad.call(this, request, ...args);
};
const { POST } = require('../app/api/stt/route.ts');
Module._load = originalLoad;
const originalMock = process.env.USE_MOCK_STT;
test.beforeEach(() => { record = null; bytes = Buffer.from([1, 255, 4, 0, 7]); authenticated = true; hashFailure = false; sttFailure = false; requests = []; uploads = 0; process.env.USE_MOCK_STT = 'false'; });
test.after(() => { if (originalMock === undefined) delete process.env.USE_MOCK_STT; else process.env.USE_MOCK_STT = originalMock; });
const direct = () => new Request('http://localhost/api/stt', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mediaUploadTicket: 'fixture-ticket', blobPathname: 'fixture/original.mp4', inputFingerprint: { sha256: 'f'.repeat(64), verification: 'server_bytes' } }) });

test('direct Blob upload hashes the fetched original bytes and ignores a submitted client hash', async () => {
  const response = await POST(direct()); assert.equal(response.status, 200);
  assert.equal(record.inputFingerprint.sha256, createHash('sha256').update(bytes).digest('hex'));
  assert.notEqual(record.inputFingerprint.sha256, 'f'.repeat(64));
  assert.equal(record.inputFingerprint.mimeSource, 'blob_metadata'); assert.equal(record.inputFingerprint.byteSize, bytes.length);
  assert.equal(record.analysisProvenance.stt.requestedModel, requests[0].request.model);
  assert.equal(record.analysisProvenance.stt.settings.temperature, requests[0].request.temperature);
  assert.equal(record.analysisProvenance.voice.status, 'COMPLETED'); assert.equal(record.analysisProvenance.association.status, 'COMPLETED');
  assert.equal(uploads, 0, 'hashing adds no Blob upload or second media fetch');
  assert.deepEqual(record.profileSnapshot.concerns, []);
});
test('multipart fallback records the same byte hash, size and MIME without altering upload behavior', async () => {
  const form = new FormData(); form.set('file', new File([bytes], 'fixture.mp4', { type: 'video/mp4' }));
  const response = await POST(new Request('http://localhost/api/stt', { method: 'POST', body: form }));
  assert.equal(response.status, 200); assert.equal(uploads, 1);
  assert.equal(record.inputFingerprint.sha256, createHash('sha256').update(bytes).digest('hex'));
  assert.equal(record.inputFingerprint.mimeSource, 'multipart_header'); assert.equal(record.inputFingerprint.mimeType, 'video/mp4');
});
test('hash-only failure does not interrupt successful STT analysis', async () => {
  hashFailure = true;
  assert.equal((await POST(direct())).status, 200);
  assert.equal(record.inputFingerprint.status, 'FAILED'); assert.equal(record.inputFingerprint.sha256, null);
  assert.equal(record.status, 'completed'); assert.equal(record.analysisProvenance.stt.status, 'COMPLETED');
});
test('STT request failure preserves the verified input hash and actual failed execution metadata', async () => {
  sttFailure = true;
  assert.equal((await POST(direct())).status, 500);
  assert.equal(record.inputFingerprint.status, 'VERIFIED'); assert.equal(record.analysisProvenance.stt.status, 'FAILED');
  assert.equal(record.analysisProvenance.stt.requestedModel, 'whisper-1'); assert.equal(record.analysisStatus, 'FAILED');
});
test('anonymous requests never fetch media, calculate a fingerprint or create a record', async () => {
  authenticated = false;
  assert.equal((await POST(direct())).status, 401); assert.equal(record, null); assert.equal(requests.length, 0);
});
