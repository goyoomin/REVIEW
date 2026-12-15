const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const Module = require('node:module');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
require('./helpers/ts-support')();
require.extensions['.tsx'] = (mod, filename) => mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText, filename);
let docs, queries;
const originalLoad = Module._load;
Module._load = function(request, ...args) {
  if (request === 'next/link') return function FixtureLink({ children, ...props }) { return React.createElement('a', props, children); };
  if (request === 'next/navigation') return { usePathname: () => '/interview-results', redirect() { throw new Error('unexpected redirect'); } };
  if (request.includes('DashboardLayout')) return function FixtureLayout({ children }) { return React.createElement('main', null, children); };
  if (request.includes('DeleteRecordButton')) return () => null;
  if (request === '@/lib/upload-analysis-queue') return { listOpenUploadAnalyses: async userId => { queries.push({ userId }); return []; } };
  if (request === '@/lib/mongodb') return async () => {};
  if (request === '@/lib/record-ownership') return { getCurrentRecordOwner: async () => ({ userId: 'owner' }), getRecordOwnerFilter: () => ({ userId: 'owner' }) };
  if (request === '@/models/Transcript') return {
    aggregate: async pipeline => { queries.push(pipeline[0].$match); return [{ stats: [{ totalCount: 2, questionCount: 3, scoredCount: 2, totalScore: 132 }], items: [], meta: [], roles: [], modes: [] }]; },
    find: filter => { queries.push(filter); return { select: () => ({ lean: async () => docs }) }; },
  };
  return originalLoad.call(this, request, ...args);
};
const Page = require('../app/interview-results/page.tsx').default;
const { GET } = require('../app/api/profile/stats/route.ts');
Module._load = originalLoad;

test('actual list page and profile API use identical fresh owner-scoped statistics despite batch weights', async () => {
  queries = [];
  docs = [72, 72, 60].map(overallScore => ({ resultAnalysis: { overallScore }, analysisStatus: 'COMPLETED' }));
  for (const expected of [68, 66, 70]) {
    const profile = await GET();
    assert.equal(profile.headers.get('cache-control'), 'private, no-store');
    assert.equal((await profile.json()).avgScore, expected);
    const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }));
    assert.match(html, new RegExp(`전체 기록 평균[\\s\\S]{0,500}>${expected}<`));
    if (expected === 68) docs.shift();
    else docs[0].resultAnalysis.overallScore = 80;
  }
  assert.ok(queries.every(query => query.userId === 'owner'));
});
