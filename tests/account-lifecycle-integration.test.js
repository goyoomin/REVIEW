const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
require('./helpers/ts-support')();
const users = [];
let session = null;
const clone = value => value == null ? value : structuredClone(value);
const match = (user, filter) => Object.entries(filter).every(([key, value]) => value && typeof value === 'object' && '$ne' in value ? user[key] !== value.$ne : String(user[key]) === String(value));
function setFields(user, fields) {
  for (const [path, value] of Object.entries(fields)) {
    const keys = path.split('.');
    let target = user;
    for (const key of keys.slice(0, -1)) target = target[key] ??= {};
    target[keys.at(-1)] = clone(value);
  }
}
function query(value) {
  return { select() { return this; }, lean: async () => clone(value), then: (resolve, reject) => Promise.resolve(clone(value)).then(resolve, reject) };
}
const originalLoad = Module._load;
Module._load = function(request, ...args) {
  if (request === 'next-auth') return { __esModule: true, default: () => () => {}, getServerSession: async () => session };
  if (request === '@/lib/mongodb') return async () => {};
  if (request === '@/lib/api/rate-limit') return { checkApiRateLimit: async () => ({ ok: true }), createRateLimitIdentifier: () => 'isolated-account-test' };
  if (request === '@/models/User') return {
    findOne: filter => query(users.find(user => match(user, filter)) ?? null),
    findById: id => query(users.find(user => user._id === id) ?? null),
    create: async value => { const user = { ...clone(value), _id: String(users.length + 1).padStart(24, '0') }; users.push(user); return clone(user); },
    updateOne: async (filter, update) => { const user = users.find(user => match(user, filter)); if (user) setFields(user, update.$set); },
    findOneAndUpdate: (filter, update) => { const user = users.find(user => match(user, filter)); if (user) setFields(user, update.$set); return query(user ?? null); },
  };
  return originalLoad.call(this, request, ...args);
};
const { authOptions } = require('../lib/auth/options.ts');
const { POST: signup } = require('../app/api/auth/signup/route.ts');
const { POST: terms } = require('../app/api/users/terms/route.ts');
const { GET: getProfile, POST: saveProfile } = require('../app/api/users/profile/route.ts');
Module._load = originalLoad;
const { getPostLoginPath } = require('../lib/auth/onboarding-policy.ts');
const { accountDisplayEmail } = require('../lib/auth/internal-account-email.ts');
const request = (path, body) => new Request('https://fixture.example' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const profile = { job: 'backend', jobDetail: 'node', level: 'new', educationLevel: 'university', graduationStatus: 'expected', major: '컴퓨터공학', targetCompany: 'Fixture', concerns: [] };

for (const provider of ['credentials', 'google', 'kakao', 'naver']) {
  test(`${provider}: signup/first login -> terms -> onboarding -> edit -> session reload/relogin preserves every field`, async () => {
    users.length = 0;
    session = null;
    let account, authUser;
    if (provider === 'credentials') {
      const response = await signup(request('/api/auth/signup', { name: '격리된 이메일 사용자', email: 'fixture@example.com', password: 'fixture-password' }));
      assert.equal(response.status, 200);
      const credentials = authOptions.providers.find(item => item.id === 'credentials');
      authUser = await credentials.options.authorize({ email: 'fixture@example.com', password: 'fixture-password', remember: '1' });
      account = { provider };
    } else {
      authUser = { name: '격리된 소셜 사용자', image: 'https://example.com/avatar.png', email: provider === 'google' ? 'fixture@example.com' : null };
      account = { provider, providerAccountId: `${provider}-fixture` };
      assert.equal(await authOptions.callbacks.signIn({ user: authUser, account }), true);
    }
    let token = await authOptions.callbacks.jwt({ token: { email: authUser.email }, user: authUser, account });
    session = await authOptions.callbacks.session({ session: { user: {} }, token });
    assert.equal(session.requiresTermsAcceptance, true);
    assert.equal(session.onboardingCompleted, false);
    assert.equal(getPostLoginPath(session), '/terms');
    assert.equal((await terms(request('/api/users/terms', { voice: true, privacy: true, event: false }))).status, 200);
    token = await authOptions.callbacks.jwt({ token, trigger: 'update' });
    session = await authOptions.callbacks.session({ session: { user: {} }, token });
    assert.equal(getPostLoginPath(session), '/main');
    assert.equal((await saveProfile(request('/api/users/profile', profile))).status, 200);
    token = await authOptions.callbacks.jwt({ token, trigger: 'update' });
    session = await authOptions.callbacks.session({ session: { user: {} }, token });
    assert.equal(getPostLoginPath(session), '/main');
    assert.deepEqual((await (await getProfile()).json()).profile, profile);
    assert.equal((await saveProfile(request('/api/users/profile', { job: profile.job, level: profile.level, major: '수정 전공', concerns: ['structure'] }))).status, 200);
    const edited = { ...profile, major: '수정 전공', concerns: ['structure'] };
    assert.deepEqual((await (await getProfile()).json()).profile, edited);
    // Re-enter through the existing login callback; no real OAuth/DB is used.
    if (provider !== 'credentials') assert.equal(await authOptions.callbacks.signIn({ user: authUser, account }), true);
    token = await authOptions.callbacks.jwt({ token: { email: authUser.email }, user: authUser, account });
    session = await authOptions.callbacks.session({ session: { user: {} }, token });
    assert.equal(session.onboardingCompleted, true);
    assert.equal(session.requiresTermsAcceptance, false);
    assert.deepEqual((await (await getProfile()).json()).profile, edited);
    if (provider === 'kakao' || provider === 'naver') assert.equal(accountDisplayEmail(session.user.email), provider === 'kakao' ? '카카오 계정' : '네이버 계정');
    assert.equal(users.length, 1, 'relogin never creates a second fixture account');
  });
}
