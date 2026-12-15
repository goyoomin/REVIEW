const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
require('./helpers/ts-support')();
const originalLoad = Module._load;
let failures, preflightCalls;
class NonverbalAnalyzerError extends Error { constructor(code, message) { super(message); this.code = code; } }
Module._load = function(request, ...args) {
  if (request === '@/lib/nonverbal/browser-analyzer') return {
    NonverbalAnalyzerError,
    ensureVideoReady: async () => { preflightCalls++; if (failures-- > 0) throw new NonverbalAnalyzerError('TIMEOUT', 'fixture timeout'); },
    ensureFiniteVideoDuration: async () => {}, ensureVideoSeekable: async () => {},
  };
  return originalLoad.call(this, request, ...args);
};
const { prepareNonverbalVideo } = require('../lib/nonverbal/media-loading.ts');
Module._load = originalLoad;
const { VIDEO_UPLOAD_MAX_FILE_SIZE_BYTES } = require('../lib/config/media.ts');
const source = '/api/records/fixture/media';
let fetchCalls, revoked, downloaded, originalFetch, originalWindow, originalCreate, originalRevoke;
function video(src = 'http://localhost' + source) { return { src, get currentSrc() { return this.src; }, load() {} }; }
test.beforeEach(() => {
  failures = 1; preflightCalls = 0; fetchCalls = []; revoked = []; downloaded = null;
  originalFetch = global.fetch; originalWindow = global.window;
  originalCreate = URL.createObjectURL; originalRevoke = URL.revokeObjectURL;
  global.window = { location: { href: 'http://localhost/record/upload/step3' } };
  global.fetch = async (...args) => { fetchCalls.push(args); return new Response('same-fixture-video', { headers: { 'content-type': 'video/mp4', 'accept-ranges': 'bytes' } }); };
  URL.createObjectURL = blob => { downloaded = blob; return 'blob:fixture'; };
  URL.revokeObjectURL = url => revoked.push(url);
});
test.afterEach(() => {
  global.fetch = originalFetch;
  if (originalWindow === undefined) delete global.window; else global.window = originalWindow;
  URL.createObjectURL = originalCreate; URL.revokeObjectURL = originalRevoke;
});

test('successful direct media preflight never downloads a second copy', async () => {
  failures = 0;
  assert.equal(await prepareNonverbalVideo(video(), source, new AbortController().signal), null);
  assert.equal(fetchCalls.length, 0);
});
test('metadata timeout retries the same authenticated relative URL once even when Range is supported', async () => {
  const player = video();
  const release = await prepareNonverbalVideo(player, source, new AbortController().signal);
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0][0], 'http://localhost' + source);
  assert.equal(fetchCalls[0][1].credentials, 'same-origin');
  assert.equal(await downloaded.text(), 'same-fixture-video');
  assert.equal(player.src, 'blob:fixture');
  assert.equal(preflightCalls, 2);
  release(); release();
  assert.equal(player.src, 'http://localhost' + source);
  assert.deepEqual(revoked, ['blob:fixture']);
});
test('both preflights failing stop after one fallback and release the object URL', async () => {
  failures = 2;
  const player = video();
  await assert.rejects(prepareNonverbalVideo(player, source, new AbortController().signal));
  assert.equal(fetchCalls.length, 1);
  assert.equal(preflightCalls, 2);
  assert.deepEqual(revoked, ['blob:fixture']);
  assert.equal(player.src, 'http://localhost' + source);
});
test('local object URLs, changed sources and cancellation never trigger remote fallback', async () => {
  for (const [player, url, controller] of [
    [video('blob:local'), 'blob:local', new AbortController()],
    [video('http://localhost/another'), source, new AbortController()],
    [video(), source, new AbortController()],
  ]) {
    failures = 1;
    if (url === source && player.src.endsWith(source)) controller.abort();
    await assert.rejects(prepareNonverbalVideo(player, url, controller.signal));
  }
  assert.equal(fetchCalls.length, 0);
});
test('authentication failure and oversize responses never become object URLs', async () => {
  for (const response of [
    new Response('unauthorized', { status: 401 }),
    new Response('forbidden', { status: 403 }),
    new Response('too-large', { headers: { 'content-length': String(VIDEO_UPLOAD_MAX_FILE_SIZE_BYTES + 1), 'content-type': 'video/mp4' } }),
  ]) {
    failures = 1;
    global.fetch = async () => response;
    await assert.rejects(prepareNonverbalVideo(video(), source, new AbortController().signal), { code: 'NETWORK_ERROR' });
    assert.equal(response.bodyUsed, true, 'rejected response body is cancelled');
    assert.equal(downloaded, null);
    assert.equal(preflightCalls, 1, 'rejected data never reaches the Blob preflight');
    preflightCalls = 0;
  }
});

function mockSizedResponse(chunkSizes, declaredSize) {
  const state = { reads: 0, cancelled: false, released: false };
  const response = {
    ok: true,
    headers: new Headers({ 'content-type': 'video/mp4', ...(declaredSize === undefined ? {} : { 'content-length': String(declaredSize) }) }),
    body: { getReader: () => ({
      async read() {
        const index = state.reads++;
        if (index === chunkSizes.length) return { done: true };
        // Report the logical download size while keeping each actual chunk at one byte.
        // Uint8Array copies use the real typed-array length, so no large Blob is allocated.
        const value = new Uint8Array([1]);
        Object.defineProperty(value, 'byteLength', { value: chunkSizes[index] });
        return { done: false, value };
      },
      async cancel() { state.cancelled = true; },
      releaseLock() { state.released = true; },
    }) },
  };
  return { response, state };
}

test('videos above the old 25MB cap and up to exactly 100MB are allowed with or without content-length', async () => {
  assert.equal(VIDEO_UPLOAD_MAX_FILE_SIZE_BYTES, 100 * 1024 * 1024);
  for (const size of [26 * 1024 * 1024, VIDEO_UPLOAD_MAX_FILE_SIZE_BYTES - 1, VIDEO_UPLOAD_MAX_FILE_SIZE_BYTES]) {
    for (const declaredSize of [undefined, size]) {
      failures = 1;
      const { response, state } = mockSizedResponse([size - 1, 1], declaredSize);
      global.fetch = async () => response;
      const player = video();
      const release = await prepareNonverbalVideo(player, source, new AbortController().signal);
      assert.equal(player.src, 'blob:fixture');
      assert.equal(downloaded.type, 'video/mp4');
      assert.equal(downloaded.size, 2, 'mock allocates only two bytes for the entire video');
      assert.equal(state.cancelled, false);
      assert.equal(state.released, true);
      release();
    }
  }
});

test('streamed fallback rejects 100MB plus one byte with missing or understated content-length', async () => {
  for (const declaredSize of [undefined, VIDEO_UPLOAD_MAX_FILE_SIZE_BYTES]) {
    failures = 1;
    const { response, state } = mockSizedResponse([VIDEO_UPLOAD_MAX_FILE_SIZE_BYTES - 1, 1, 1], declaredSize);
    global.fetch = async () => response;
    await assert.rejects(prepareNonverbalVideo(video(), source, new AbortController().signal), { code: 'NETWORK_ERROR' });
    assert.equal(state.reads, 3, 'rejects as soon as the running total exceeds the limit');
    assert.equal(state.cancelled, true);
    assert.equal(state.released, true);
    assert.equal(downloaded, null);
  }
  assert.deepEqual(revoked, [], 'rejected downloads never create an object URL to release');
  assert.equal(downloaded, null);
});
