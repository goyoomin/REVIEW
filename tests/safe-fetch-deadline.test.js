const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
require('./helpers/ts-support')();
const original = Module._load;
Module._load = function(name, ...args) {
  if (name === 'dns/promises') return { lookup: async () => [{ address: '93.184.216.34' }] };
  return original.call(this, name, ...args);
};
const { safeFetchText, isBlockedIpAddress } = require('../lib/jobs/security/urlSafety.ts');
Module._load = original;
const nativeFetch = global.fetch;
test.afterEach(() => { global.fetch = nativeFetch; });
test('headers arriving immediately do not disable the body deadline', { timeout: 2000 }, async () => {
  let cancelled = false;
  global.fetch = async () => new Response(new ReadableStream({ cancel() { cancelled = true; } }), { headers: { 'content-type': 'text/plain' } });
  await assert.rejects(safeFetchText('https://fixture.example/slow', { timeoutMs: 30 }), error => error.code === 'TIMEOUT');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(cancelled, true);
});
test('redirect bodies are closed and private redirect destinations never reach fetch', async () => {
  let calls = 0, cancelled = false;
  global.fetch = async () => { calls++; return new Response(new ReadableStream({ cancel() { cancelled = true; } }), { status: 302, headers: { location: 'http://127.0.0.1/private' } }); };
  await assert.rejects(safeFetchText('https://fixture.example/redirect'), error => error.code === 'SSRF_BLOCKED');
  assert.equal(calls, 1); assert.equal(cancelled, true);
});
test('size limits and successful response text remain enforced', async () => {
  global.fetch = async () => new Response('fixture text', { headers: { 'content-type': 'text/plain' } });
  assert.equal((await safeFetchText('https://fixture.example/ok')).text, 'fixture text');
  await assert.rejects(safeFetchText('https://fixture.example/large', { maxBytes: 3 }), error => error.code === 'RESPONSE_TOO_LARGE');
});
test('canonical IPv4-mapped IPv6 and expanded loopback are blocked', () => {
  for (const ip of ['::ffff:127.0.0.1', '::ffff:7f00:1', '0:0:0:0:0:0:0:1', 'fe90::1', '::ffff:192.168.0.1']) assert.equal(isBlockedIpAddress(ip), true, ip);
  assert.equal(isBlockedIpAddress('2606:4700:4700::1111'), false);
});
