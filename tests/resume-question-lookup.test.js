const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
require('./helpers/ts-support')();
let session, user, writes = 0;
const id = '507f1f77bcf86cd799439011', other = '507f1f77bcf86cd799439012';
const originalLoad = Module._load;
Module._load = function(request, ...args) {
  if (request === 'openai') return class OpenAI {};
  if (request === 'next-auth') return { getServerSession: async () => session };
  if (request.includes('lib/auth/options')) return { authOptions: {} };
  if (request === '@/lib/mongodb') return async () => {};
  if (request === '@/models/User') return { collection: { findOne: async query => user?.email === query.email ? user : null, updateOne: async () => { writes++; throw new Error('read path attempted a write'); } } };
  return originalLoad.call(this, request, ...args);
};
const { GET } = require('../app/api/users/resume/questions/route.ts');
Module._load = originalLoad;
const read = target => GET(new Request(`http://fixture/api/users/resume/questions?resumeId=${target}`));
test.beforeEach(() => {
  writes = 0;
  session = { user: { email: 'owner@example.test' } };
  user = { email: 'owner@example.test', resumes: [{ _id: id, fileName: 'a.pdf', generatedQuestions: { questions: { project: Array.from({ length: 15 }, (_, i) => ({ question: `질문 ${i + 1}`, intent: `의도 ${i + 1}` })) } } }, { _id: other, fileName: 'b.pdf' }] };
});
test('stored fifteen questions survive re-entry without status metadata, generation or DB mutation', async () => {
  const before = JSON.stringify(user);
  const first = await (await read(id)).json(), repeated = await (await read(id)).json();
  assert.equal(first.data.questions.project.length, 15);
  assert.deepEqual(first, repeated);
  assert.equal(first.data.questions.project[14].question, '질문 15');
  assert.equal((await (await read(other)).json()).data, null);
  assert.equal(JSON.stringify(user), before);
  assert.equal(writes, 0);
});
test('resume question reads preserve authentication and per-owner resume isolation', async () => {
  assert.equal((await read('507f1f77bcf86cd799439099')).status, 404);
  session = { user: { email: 'foreign@example.test' } };
  assert.equal((await read(id)).status, 404);
  session = null;
  assert.equal((await read(id)).status, 401);
  assert.equal(writes, 0);
});
