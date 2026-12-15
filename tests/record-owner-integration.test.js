const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const fs = require('node:fs');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
require('./helpers/ts-support')();
const TranscriptSchema = require('../models/Transcript.ts').default.schema;
require.extensions['.tsx'] = (mod, filename) => mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true }, fileName: filename }).outputText, filename);

const userId = '0123456789abcdef01234567';
const otherId = '1123456789abcdef01234567';
const recordId = '2123456789abcdef01234567';
let session, docs, filters;
const matches = (doc, filter) => Object.entries(filter).every(([key, value]) => {
  if (key === '$expr') return activityScore(doc) !== null;
  if (value && typeof value === 'object') {
    if ('$in' in value) return value.$in.includes(doc[key]);
    if ('$nin' in value) return !value.$nin.includes(doc[key]);
    if ('$ne' in value) return doc[key] !== value.$ne;
    if ('$lt' in value) return doc[key] < value.$lt;
  }
  return doc[key] === value;
});
function query(filter, one) {
  if (typeof filter._id === 'string') TranscriptSchema.path('_id').cast(filter._id);
  filters.push(structuredClone(filter));
  let limit = Infinity;
  return { select() { return this; }, sort() { return this; }, limit(value) { limit = value; return this; }, lean: async () => {
    const result = docs.filter(doc => matches(doc, filter)).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, limit);
    return one ? result[0] ?? null : result;
  } };
}
const originalLoad = Module._load;
Module._load = function(request, ...args) {
  if (request === '@/lib/api/rate-limit') return { checkApiRateLimit: async () => ({ ok: true }) };
  if (request === 'next-auth') return { getServerSession: async () => session };
  if (request === '@/lib/auth/options') return { authOptions: {} };
  if (request === '@/lib/mongodb') return async () => {};
  if (request === '@/models/Transcript') return { find: filter => query(filter, false), findOne: filter => query(filter, true) };
  if (request === '@/lib/models/NonverbalAnalysis') return { findOne: () => ({ sort() { return this; }, lean: async () => null }) };
  if (request === '@/lib/blob-media') return { deleteOriginalMediaFromBlob: () => { throw new Error('writes forbidden'); } };
  if (request === 'openai') return class OpenAI {};
  if (request.endsWith('.module.css')) return {};
  if (request === 'next/navigation') return { redirect: path => { throw new Error('redirect:' + path); }, notFound: () => { throw new Error('not-found'); } };
  if (request === 'next/link') return function FixtureLink({ href, children }) { return React.createElement('a', { href }, children); };
  if (request.endsWith('/DashboardLayout')) return function FixtureLayout({ children }) { return React.createElement('main', null, children); };
  if (['../RenameRecordButton', './RadarChart', './ScoreSummary', './ReanalyzeButton', './SourceMediaExperience'].includes(request)) return () => null;
  return originalLoad.call(this, request, ...args);
};
const { GET: list } = require('../app/api/records/route.ts');
const { GET: detail } = require('../app/api/records/[id]/route.ts');
const { GET: stats } = require('../app/api/profile/stats/route.ts');
const { GET: pdf } = require('../app/api/records/[id]/pdf/route.ts');
const ResultPage = require('../app/interview-results/[id]/page.tsx').default;
const { dashboardStats } = require('../app/main/_lib/dashboard.ts');
const { activityScore } = require('../lib/interview-activity.ts');
Module._load = originalLoad;
const request = new Request('https://fixture.example/api/records?scope=dashboard');
const args = id => ({ params: Promise.resolve({ id }) });
test.beforeEach(() => {
  session = { user: { id: userId, email: 'fixture@example.com' } };
  docs = [{ _id: recordId, userId, fileName: 'fixture.webm', analysisStatus: 'COMPLETED', createdAt: '2026-10-01', rawTranscript: '프로젝트에서 API 응답 속도를 개선한 경험을 설명합니다.', transcriptText: '프로젝트에서 API 응답 속도를 개선한 경험을 설명합니다.', resultAnalysis: { overallScore: 70, competencyScores: { structure: 70, specificity: 70 } }, analysis: { speakingSpeed: { spm: 150 }, fillerWord: { status: 'text_only', items: [] } }, profileSnapshot: { job: 'backend', concerns: ['structure'] } }];
  filters = [];
});

test('actual owner helper protects list, stats, detail API and result server page from another user', async () => {
  const before = JSON.stringify(docs);
  assert.equal((await (await list(request)).json()).length, 1);
  assert.equal((await detail(request, args(recordId))).status, 200);
  assert.equal((await pdf(request, args(recordId))).status, 200);
  assert.equal((await (await stats()).json()).totalCount, 1);
  session = { user: { id: otherId, email: 'other@example.com' } };
  assert.deepEqual(await (await list(request)).json(), []);
  assert.equal((await detail(request, args(recordId))).status, 404);
  assert.equal((await pdf(request, args(recordId))).status, 404);
  assert.equal((await (await stats()).json()).totalCount, 0);
  await assert.rejects(ResultPage(args(recordId)), /not-found/);
  assert.ok(filters.every(filter => filter.userId?.$in?.length > 0));
  assert.equal(JSON.stringify(docs), before, 'reads never mutate scores or historical snapshots');
});

test('diagnostic hashes/settings are available only through the owned detail response, not record lists', async () => {
  docs[0].inputFingerprint = { status: 'VERIFIED', sha256: 'a'.repeat(64), verification: 'server_bytes' };
  docs[0].analysisProvenance = { stt: { status: 'COMPLETED', requestedModel: 'fixture-model' } };
  const before = JSON.stringify(docs);
  const owned = await (await detail(request, args(recordId))).json();
  assert.equal(owned.diagnostics.inputFingerprint.sha256, 'a'.repeat(64));
  assert.equal(owned.diagnostics.analysisProvenance.voice.status, 'UNKNOWN');
  const listed = await (await list(request)).json();
  assert.equal(listed[0].diagnostics, undefined); assert.equal(listed[0].inputFingerprint, undefined);
  session = { user: { id: otherId, email: 'other@example.com' } };
  assert.equal((await detail(request, args(recordId))).status, 404);
  assert.equal(JSON.stringify(docs), before);
});

test('missing sessions never expose data and legacy owner aliases exclude anonymous records', async () => {
  session = null;
  assert.equal((await list(request)).status, 401);
  assert.equal((await detail(request, args(recordId))).status, 401);
  assert.equal((await pdf(request, args(recordId))).status, 401);
  assert.equal((await stats()).status, 401);
  await assert.rejects(ResultPage(args(recordId)), /redirect:\/login/);
  assert.equal(filters.length, 0);
  session = { user: { id: userId, email: 'Fixture@Example.com' } };
  docs[0].userId = 'fixture@example.com';
  docs.push({ ...docs[0], _id: otherId, userId: 'anonymous' });
  assert.equal((await (await list(request)).json()).length, 1);
  assert.equal((await detail(request, args('invalid-id'))).status, 400);
});

test('malformed result page IDs return not-found before any database query instead of a schema CastError', async () => {
  assert.throws(() => TranscriptSchema.path('_id').cast('invalid-id'), { name: 'CastError' });
  await assert.rejects(ResultPage(args('invalid-id')), /not-found/);
  assert.equal(filters.length, 0);
});

test('owned server result renders real summary/speech/questions sections with unchanged stored snapshot', async () => {
  const before = JSON.stringify(docs);
  for (const [tab, text] of [['summary', '역량 분석'], ['speech', '필러워드 분석'], ['questions', '질문별 답변']]) {
    const tree = await ResultPage({ ...args(recordId), searchParams: Promise.resolve({ tab }) });
    const html = renderToStaticMarkup(tree);
    assert.ok(html.includes(text));
    assert.ok(html.includes('면접 분석 리포트'));
    assert.ok(html.includes('PDF 다운로드'));
  }
  assert.equal(JSON.stringify(docs), before);
});

test('dashboard feed excludes unscored records while the profile retains all practice records', async () => {
  docs = [
    ['PENDING', 90], ['COMPLETED', 0], ['PROCESSING', 90], ['FAILED', 90], ['PARTIAL', 65], ['COMPLETED', 100],
  ].map(([analysisStatus, overallScore], index) => ({ _id: String(index + 1).padStart(24, '0'), userId, createdAt: `2026-10-${String(20 - index).padStart(2, '0')}`, analysisStatus, resultAnalysis: { overallScore } }));
  const feed = await (await list(request)).json();
  assert.deepEqual(feed.map(record => record.dashboardAnalysis.overallScore), [0, 65, 100]);
  assert.equal(dashboardStats(feed).avgScore, 55);
  assert.equal(dashboardStats(feed).measuredCount, 3);
  assert.deepEqual(await (await stats()).json(), { ok: true, totalCount: 6, avgScore: 55, measuredCount: 3 });
});

test('legacy zero remains missing while canonical zero and saved nonzero legacy totals retain existing policy', async () => {
  docs = [
    { resultAnalysis: { overallScore: 0 } },
    { feedback: { scoreBreakdown: { overallScore: 0 } } },
    { feedback: { scoreBreakdown: { overallScore: 65.5 } } },
    { resultAnalysis: { overallScore: null } },
  ].map((record, index) => ({ _id: String(index + 1).padStart(24, '0'), userId, createdAt: `2026-10-${20 - index}`, ...record }));
  const before = JSON.stringify(docs);
  const feed = await (await list(request)).json();
  assert.deepEqual(feed.map(record => record.dashboardAnalysis.overallScore), [0, 65.5]);
  assert.equal(dashboardStats(feed).avgScore, 33);
  assert.deepEqual(await (await stats()).json(), { ok: true, totalCount: 4, avgScore: 33, measuredCount: 2 });
  assert.equal(JSON.stringify(docs), before);
});
