const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
require("./helpers/ts-support")();
const prompts = [];
const writes = [];
const user = { profile: { job: "backend", level: "new", concerns: [] } };
const originalLoad = Module._load;
Module._load = function(request, ...args) {
  if (request === "openai") return class OpenAI {
    responses = { create: async (input) => {
      prompts.push(JSON.stringify(input));
      return { output_text: JSON.stringify({ summary: "답변을 분석했습니다.", questions: [{ question: "프로젝트에서 맡은 역할은 무엇인가요?", type: "project", difficulty: "basic" }] }) };
    } };
  };
  if (request === "next-auth") return { getServerSession: async () => ({ user: { email: "fixture@example.com" } }) };
  if (request === "@/lib/auth/options") return { authOptions: {} };
  if (request === "@/lib/mongodb") return async () => {};
  if (request === "@/lib/config/openai") return { getOpenAIApiKey: () => "fixture", hasOpenAIApiKey: () => true, OPENAI_MODELS: {} };
  if (request === "@/lib/api/rate-limit") return { checkApiRateLimit: async () => ({ ok: true }), createRateLimitIdentifier: () => "fixture" };
  if (request === "@/models/User") return {
    collection: { findOne: async () => user },
    updateOne: async (_filter, update) => { writes.push(update); },
  };
  return originalLoad.call(this, request, ...args);
};
const { generateFeedbackWithGPT } = require("../lib/feedback.ts");
const { POST } = require("../app/api/interview-prep/job-posting/route.ts");
Module._load = originalLoad;

test("feedback accepts an empty concern snapshot without changing the original record", async () => {
  const snapshot = { ...user.profile, concerns: [] };
  const before = JSON.stringify(snapshot);
  const feedback = await generateFeedbackWithGPT({ transcript: "저는 프로젝트에서 API 지연 원인을 분석하고 캐시를 도입해 응답 속도를 개선했습니다.", profileSnapshot: snapshot });
  assert.equal(typeof feedback.summary, "string");
  assert.equal(JSON.stringify(snapshot), before);
  assert.equal(prompts.at(-1).includes("고민 "), false);
});

test("job preparation generates questions with no concerns and keeps an empty snapshot", async () => {
  const before = JSON.stringify(user);
  const response = await POST(new Request("http://localhost/api/interview-prep/job-posting", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ postingText: "백엔드 개발자를 채용합니다. API 설계와 데이터베이스 개발 경험을 바탕으로 서비스를 개선할 분을 찾습니다." }),
  }));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.questions.length, 1);
  assert.ok(prompts.at(-1).includes("고민: 미설정"));
  assert.deepEqual(writes[0].$push.jobPostingPreps.$each[0].profileSnapshot.concerns, []);
  assert.equal(JSON.stringify(user), before);
});

test("job posting only uses no personal context even when a resume id is supplied", async () => {
  const response = await POST(new Request("http://localhost/api/interview-prep/job-posting", {
    method: "POST",
    body: JSON.stringify({
      generationMode: "posting_only",
      resumeId: "unused-resume",
      postingText: "백엔드 개발자를 채용합니다. API 설계와 데이터베이스 개발 경험을 바탕으로 서비스를 개선할 분을 찾습니다.",
    }),
  }));
  assert.equal(response.status, 200);
  assert.doesNotMatch(prompts.at(-1), /직군: backend|선택 이력서|unused-resume/);
  const saved = writes.at(-1).$push.jobPostingPreps.$each[0];
  assert.equal(saved.resumeSnapshot, null);
  assert.equal(saved.profileSnapshot.job, "");
});

test("personalized job preparation requires an explicit resume selection", async () => {
  const previousPromptCount = prompts.length;
  const response = await POST(new Request("http://localhost/api/interview-prep/job-posting", {
    method: "POST",
    body: JSON.stringify({ generationMode: "personalized" }),
  }));
  assert.equal(response.status, 400);
  assert.equal(prompts.length, previousPromptCount);
});
