const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
require("./helpers/ts-support")();
const requests = [];
const replies = [];
const originalLoad = Module._load;
Module._load = function (request, ...args) {
  if (request === "openai") return class {
    responses = { create: async input => {
      requests.push(input);
      return { output_text: JSON.stringify(replies.shift()) };
    } };
  };
  if (request === "@/lib/api/record-access") return { requireRecordOwner: async () => ({ ok: true, owner: { userId: "owner" } }) };
  if (request === "@/lib/api/rate-limit") return { checkApiRateLimit: async () => ({ ok: true }) };
  if (request === "@/lib/config/openai") return { getOpenAIApiKey: () => "test", OPENAI_MODELS: { feedback: "test" } };
  return originalLoad.call(this, request, ...args);
};
const { POST } = require("../app/api/interview/upload-answer-matching/route.ts");
Module._load = originalLoad;

function request(transcript, questions) {
  return new Request("http://localhost/api/interview/upload-answer-matching", {
    method: "POST", body: JSON.stringify({ transcript, questions }),
  });
}

test("upload analyzes full answers before seeing questions and leaves an unrelated question unmatched", async () => {
  const first = "안녕하세요. 백엔드 개발을 공부하고 있습니다.";
  const second = "제가 이 직무에 지원하게 된 이유는 실서비스를 개선하고 싶었기 때문입니다. 결제 프로젝트를 하며 이 일에 관심을 갖게 됐습니다.";
  const questions = ["팀 갈등을 어떻게 풀었나요?", "자기소개를 해주세요.", "왜 지원하셨나요?"];
  replies.push({ ranges: [{ start: 0, end: 4 }] }, { matches: [
    { start: 0, end: 2, questionIndex: 1 }, { start: 2, end: 4, questionIndex: 2 },
  ] });
  const response = await POST(request(first + " " + second, questions));
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).groups, [
    { text: first, questionIndex: 1 }, { text: second, questionIndex: 2 },
  ]);
  assert.equal(JSON.parse(requests[0].input[1].content).length, 4);
  const matchingInput = JSON.parse(requests[1].input[1].content);
  assert.deepEqual(matchingInput.questions, questions);
  assert.deepEqual(matchingInput.initialRanges, [{ start: 0, end: 4 }]);
  assert.equal(matchingInput.units.join(" "), first + " " + second);
});

test("a partial transcript split fails without sending incomplete answers to matching", async () => {
  replies.push({ ranges: [{ start: 0, end: 1 }] });
  const before = requests.length;
  const response = await POST(request("첫 문장입니다. 두 번째 문장입니다.", ["지원 동기는 무엇인가요?"]));
  assert.equal(response.status, 502);
  assert.equal(requests.length, before + 1);
});
