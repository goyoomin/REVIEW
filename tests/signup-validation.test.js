const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { createHash } = require('node:crypto');
require('./helpers/ts-support')();
const { validateSignupInput } = require('../lib/auth/signup-validation.ts');
let buckets, created, writeError, hashes;
const original = Module._load;
Module._load = function(name, ...args) {
  if (name === '@/lib/mongodb') return async () => {};
  if (name === 'bcryptjs') return { hash: async () => { hashes++; return 'fixture-hash'; } };
  if (name === '@/lib/api/rate-limit') return {
    createRateLimitIdentifier: (...parts) => createHash('sha256').update(parts.join('|')).digest('hex'),
    checkApiRateLimit: async ({ identifier, limit }) => { const count = (buckets.get(identifier) || 0) + 1; buckets.set(identifier, count); return count <= limit ? { ok: true } : { ok: false, retryAfterSeconds: 60 }; },
  };
  if (name === '@/models/User') return { findOne: () => ({ select: () => ({ lean: async () => null }) }), create: async () => { if (writeError) throw writeError; created++; } };
  return original.call(this, name, ...args);
};
const { POST } = require('../app/api/auth/signup/route.ts');
Module._load = original;
const fixture = { name: '검증 사용자', email: 'valid@example.com', password: 'fixture-password' };
const request = (body, headers = {}) => new Request('http://fixture/api/auth/signup', { method: 'POST', headers, body: JSON.stringify(body) });
test.beforeEach(() => { buckets = new Map(); created = hashes = 0; writeError = null; });

test('signup validates runtime types, lengths, email and UTF-8 byte limits before hashing', async () => {
  for (const value of [null, [], {}, { ...fixture, name: 5 }, { ...fixture, email: 'not-an-email' }, { ...fixture, name: 'x'.repeat(101) }, { ...fixture, password: '한'.repeat(25) }, { ...fixture, password: 'a'.repeat(73) }]) {
    assert.equal((await POST(request(value))).status, 400);
  }
  assert.equal(hashes, 0); assert.equal(created, 0);
  assert.ok(validateSignupInput({ ...fixture, password: '한'.repeat(24) }));
  assert.ok(validateSignupInput({ ...fixture, password: 'a'.repeat(72) }));
});
test('changing signup emails cannot reset the shared network budget', async () => {
  for (let i = 0; i < 10; i++) assert.equal((await POST(request({ ...fixture, email: `fixture${i}@example.com` }))).status, 200);
  assert.equal((await POST(request({ ...fixture, email: 'another@example.com' }))).status, 429);
  assert.equal(created, 10);
});
test('untrusted forwarded headers cannot mint new network buckets', async () => {
  const oldVercel = process.env.VERCEL, oldHeader = process.env.REVIEW_TRUSTED_IP_HEADER;
  delete process.env.VERCEL; delete process.env.REVIEW_TRUSTED_IP_HEADER;
  try {
    for (let i = 0; i < 10; i++) await POST(request({ ...fixture, email: `fixture${i}@example.com` }, { 'x-forwarded-for': `192.0.2.${i}` }));
    assert.equal((await POST(request({ ...fixture, email: 'last@example.com' }, { 'x-forwarded-for': '192.0.2.99' }))).status, 429);
  } finally {
    if (oldVercel === undefined) delete process.env.VERCEL; else process.env.VERCEL = oldVercel;
    if (oldHeader === undefined) delete process.env.REVIEW_TRUSTED_IP_HEADER; else process.env.REVIEW_TRUSTED_IP_HEADER = oldHeader;
  }
});
test('a unique-email race returns conflict rather than an internal error', async () => {
  writeError = Object.assign(new Error('duplicate fixture'), { code: 11000 });
  assert.equal((await POST(request(fixture))).status, 409);
});
