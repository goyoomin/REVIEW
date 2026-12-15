const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
require('./helpers/ts-support')();
const originalLoad = Module._load;
Module._load = function(request, ...args) {
  if (request === 'openai') return class {};
  return originalLoad.call(this, request, ...args);
};
const { getMediaKind, getRecordMediaKind, isVideoMediaSource } = require('../lib/config/media.ts');
const { recomputeStoredInterviewResult } = require('../lib/interview-result-recompute.ts');
const { buildRecordScoreSummary } = require('../lib/record-score-summary.ts');
const { buildInterviewReport } = require('../lib/pdf/interview-report-data.ts');
const { reportFixture } = require('./helpers/pdf-fixtures');
Module._load = originalLoad;

test('media identity handles empty URLs, Blob-only paths, queries and supported video extensions', () => {
  for (const extension of ['mp4', 'webm', 'mov', 'm4v', 'avi', 'mkv']) {
    assert.equal(isVideoMediaSource(`video.${extension}`, ''), true);
    assert.equal(getRecordMediaKind({ blobPathname: `original-media/fixture.${extension}` }), 'video');
  }
  assert.equal(getMediaKind({ fileUrl: 'https://example.test/a.MP4?token=fixture#frame' }), 'video');
  assert.equal(getMediaKind({ fileUrl: 'https://example.test/audio.mp3?name=video.mp4' }), 'audio');
  assert.equal(getMediaKind({ fileUrl: 'https://example.test/media?name=video.mp4' }), 'unsupported');
  assert.equal(getRecordMediaKind({ fileName: 'renamed', blobContentType: 'video/mp4' }), 'video');
  assert.equal(getRecordMediaKind({ fileName: 'video.mp4', blobContentType: 'audio/mp4' }), 'audio');
  assert.equal(getRecordMediaKind({ fileName: 'audio.mp3', blobContentType: 'video/mp4' }), 'video');
  assert.equal(getMediaKind({ fileName: 'audio.mp3', fileUrl: '/video.mp4' }), 'unsupported');
  assert.equal(getMediaKind({ fileName: 'unknown', contentType: 'application/octet-stream' }), 'unsupported');
});

function partial(status = 'FAILED') {
  const record = reportFixture({ fileUrl: '', blobPathname: 'original-media/fixture.mp4', blobContentType: 'video/mp4', nonverbalStatus: status });
  record.analysis.nonverbal = null;
  record.resultAnalysis.overallScore = recomputeStoredInterviewResult(record).scoreBreakdown.overallScore;
  return record;
}

test('video nonverbal failure corrects legacy COMPLETED on reads without changing score or source', () => {
  const record = partial();
  const before = JSON.stringify(record);
  const summary = buildRecordScoreSummary(record);
  const report = buildInterviewReport(record);
  assert.equal(summary.analysisStatus, 'PARTIAL');
  assert.equal(report.status, '부분 완료');
  assert.equal(summary.overall, record.resultAnalysis.overallScore);
  assert.equal(report.scores.overall, summary.overall);
  assert.match(summary.message, /비언어 분석을 완료하지 못해/);
  assert.match(report.scores.message, /가중치를 재정규화/);
  assert.match(summary.message, /66\.7%.*33\.3%/);
  assert.deepEqual(summary.domains.map(x => x.appliedWeight), [2 / 3, 1 / 3, 0]);
  const [content, voice] = summary.domains;
  assert.equal(summary.overall, Math.round((content.score * .5 + voice.score * .25) / .75 * 10) / 10);
  assert.equal(JSON.stringify(record), before);
});

test('pending and processing video stages remain in progress in writes, detail and PDF', () => {
  for (const status of ['PENDING', 'PROCESSING']) {
    const record = partial(status);
    assert.equal(recomputeStoredInterviewResult(record).analysisStatus, 'PROCESSING');
    const summary = buildRecordScoreSummary(record);
    assert.equal(summary.analysisStatus, 'PROCESSING');
    assert.equal(summary.overall, null);
    const report = buildInterviewReport(record);
    assert.equal(report.status, '분석 중');
    assert.equal(report.ready, false);
  }
});

test('complete videos retain scores and audio-only SKIPPED can complete without nonverbal', () => {
  const complete = reportFixture();
  const score = complete.resultAnalysis.overallScore;
  assert.equal(recomputeStoredInterviewResult(complete).analysisStatus, 'COMPLETED');
  assert.equal(buildRecordScoreSummary(complete).overall, score);
  const audio = partial('SKIPPED');
  audio.blobContentType = 'audio/mp4'; // MIME takes priority over misleading .webm/.mp4 names.
  assert.equal(recomputeStoredInterviewResult(audio).analysisStatus, 'COMPLETED');
  assert.equal(buildRecordScoreSummary(audio).analysisStatus, 'COMPLETED');
  assert.match(buildInterviewReport(audio).nonverbal.message, /분석 대상 아님/);
});

test('failed analyses remain failed and actual nonverbal zero is not missing', () => {
  assert.equal(recomputeStoredInterviewResult({ analysisStatus: 'FAILED', fileName: 'failed.mp4', nonverbalStatus: 'FAILED' }).analysisStatus, 'FAILED');
  const zero = reportFixture();
  zero.analysis.nonverbal.overallScore = 0;
  zero.resultAnalysis.overallScore = recomputeStoredInterviewResult(zero).scoreBreakdown.overallScore;
  const summary = buildRecordScoreSummary(zero);
  assert.equal(summary.analysisStatus, 'COMPLETED');
  assert.equal(summary.domains[2].score, 0);
  assert.equal(summary.domains[2].appliedWeight, .25);
});
