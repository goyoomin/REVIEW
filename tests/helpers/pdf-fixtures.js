const { recomputeStoredInterviewResult } = require('../../lib/interview-result-recompute.ts');
const answer = '저는 프로젝트에서 API 응답 지연을 분석하고 캐시를 도입했습니다. 기존 요청 흐름을 비교한 후 데이터베이스 쿼리를 개선했고, 응답 시간을 30% 줄였습니다. 팀원과 결과를 공유하여 서비스 안정성을 높였습니다.';
function reportFixture(overrides = {}) {
  const record = {
    _id: '2123456789abcdef01234567', userId: '0123456789abcdef01234567',
    fileName: '백엔드 개발 면접 · Backend interview.webm', interviewMode: 'UPLOAD', createdAt: '2026-10-21T02:30:00.000Z',
    analysisStatus: 'COMPLETED', nonverbalStatus: 'COMPLETED',
    transcriptText: answer, normalizedTranscript: answer, rawTranscript: answer,
    qaPairs: [{ questionId: 'q1', questionIndex: 0, questionText: '프로젝트에서 어떤 문제를 해결했나요?', answerText: answer }, { questionId: 'q2', questionIndex: 1, questionText: '팀원과의 의견 차이를 어떻게 해결했나요?', answerText: answer, followUps: [{ question: '판단의 근거를 설명해 주세요.', answer: '실험 결과를 비교했습니다.', evaluation: { feedback: '비교한 기준을 구체적으로 설명했습니다.' } }] }],
    analysis: { speakingSpeed: { spm: 285, speechDurationSeconds: 40, evaluation: { label: '적절한 속도', message: '현재 속도를 유지하며 문장 사이를 구분해 보세요.' } }, silenceAnalysis: { silenceStats: { totalSilenceTime: 2, silenceRatio: 0.05 } }, fillerWord: { status: 'analyzed', count: 2, items: [{ word: '음', count: 2 }] }, nonverbal: { overallScore: 80, overallConfidence: 0.9, sampledFrames: 20, processedFrames: 20, analyzedFrames: 20, expressionScore: 80, gazeHeadScore: 75, postureScore: 85, gestureScore: 80, expressionStatus: 'available', gazeHeadStatus: 'available', postureStatus: 'available', gestureStatus: 'available' } },
    profileSnapshot: { job: 'backend', concerns: ['structure'] },
    feedback: { generationSource: 'openai', summary: '문제와 해결 과정을 구체적으로 설명한 면접입니다.', strengths: ['경험의 결과를 수치로 설명했습니다.'], improvements: ['본인의 역할을 첫 문장에서 명확히 전달해 보세요.'], voiceFeedback: '말하기 속도가 적절하며 잠시 쉬는 구간을 활용했습니다.', nonverbalFeedback: '저장된 관찰 결과에서 안정적인 자세가 확인됩니다.', nextPracticeTips: ['결론, 행동, 결과 순서로 짧게 설명해 보세요.'], questionFeedbacks: [{ questionIndex: 0, questionText: '프로젝트에서 어떤 문제를 해결했나요?', feedback: '문제 해결의 근거가 드러납니다.', improvement: '대안 비교를 추가해 보세요.' }] },
  };
  const confirmed = recomputeStoredInterviewResult(record);
  record.resultAnalysis = { overallScore: confirmed.scoreBreakdown.overallScore, competencyScores: { relevance: 80, structure: 75, specificity: 85, delivery: 78, fluency: 82, speakingPace: 80 }, summary: record.feedback.summary, strengths: record.feedback.strengths, improvements: record.feedback.improvements, nextActions: record.feedback.nextPracticeTips, questionResults: record.qaPairs.map((q, i) => ({ questionId: q.questionId, questionIndex: i, questionText: q.questionText, transcript: q.answerText, score: i === 0 ? 0 : 82, strengths: ['구체적인 사례를 제시했습니다.'], improvements: ['결론을 먼저 제시해 보세요.'] })) };
  return { ...record, ...overrides };
}
function reportScenarios() {
  const aliases = reportFixture();
  aliases.feedback.strengths = ['관찰된 강점 첫 항목입니다. ALIAS-STRENGTH-1', '관찰된 강점 둘째 항목입니다. ALIAS-STRENGTH-2'];
  aliases.feedback.improvements = Array.from({ length: 5 }, (_, i) => `확인할 보완점 ${i + 1}입니다. ALIAS-IMPROVEMENT-${i + 1}`);
  aliases.resultAnalysis.strengths = [...aliases.feedback.strengths];
  aliases.resultAnalysis.improvements = [...aliases.feedback.improvements];
  aliases.feedback.strength = aliases.feedback.strengths.join(' ');
  aliases.feedback.improvement = aliases.feedback.improvements.join(' ');
  const audio = reportFixture({ fileName: '음성 면접.m4a', nonverbalStatus: 'SKIPPED' });
  audio.analysis.nonverbal = null;
  audio.resultAnalysis.overallScore = recomputeStoredInterviewResult(audio).scoreBreakdown.overallScore;
  const long = reportFixture();
  long.fileName = '긴 한국어 면접 ' + 'LongFilenameWithoutSpaces'.repeat(8) + '.webm';
  long.feedback.questionFeedbacks = [];
  long.qaPairs = Array.from({ length: 5 }, (_, i) => ({ questionId: `long-${i}`, questionIndex: i, questionText: `질문 ${i + 1}: 복잡한 문제 해결 과정과 결과를 설명해 주세요.`, answerText: (answer + '\n').repeat(12) + `\nANSWER-END-${i + 1}` }));
  long.qaPairs[0].answerText = (answer + '\n\n').repeat(30) + '\nANSWER-END-1';
  long.resultAnalysis.questionResults = long.qaPairs.map((q, i) => ({ questionId: q.questionId, questionIndex: i, questionText: q.questionText, transcript: q.answerText, strengths: ['실제 저장된 강점 피드백입니다.'], improvements: ['근거와 사례를 연결해 보세요. https://example.com/' + 'long-path-'.repeat(30) + ` QUESTION-END-${i + 1}`], score: 70 + i }));
  const duplicated = reportFixture({ fileName: 'KakaoTalk_20260429_171340994.mp4' });
  duplicated.resultAnalysis.questionResults[0].strengths = [duplicated.feedback.questionFeedbacks[0].feedback, '별도로 저장된 질문 강점입니다.'];
  duplicated.resultAnalysis.nextActions.push(...duplicated.feedback.improvements);
  const longOverview = reportFixture();
  longOverview.resultAnalysis.summary = (answer + '\n').repeat(15) + ' SUMMARY-END';
  longOverview.resultAnalysis.strengths = Array.from({ length: 10 }, (_, index) => `${index + 1}. ${answer} STRENGTH-END-${index + 1}`);
  longOverview.resultAnalysis.improvements = Array.from({ length: 10 }, (_, index) => `${index + 1}. ${answer} IMPROVEMENT-END-${index + 1}`);
  const many = reportFixture();
  many.qaPairs = Array.from({ length: 9 }, (_, i) => ({ questionId: `many-${i}`, questionIndex: i, questionText: `다양한 상황 질문 ${i + 1}입니다. MANY-QUESTION-${i + 1}`, answerText: `${answer}\nMANY-ANSWER-${i + 1}` }));
  many.feedback.questionFeedbacks = many.qaPairs.map(q => ({ questionId: q.questionId, questionIndex: q.questionIndex, questionText: q.questionText, feedback: `해당 질문의 독립적인 평가입니다. MANY-EVALUATION-${q.questionIndex + 1}` }));
  many.resultAnalysis.questionResults = many.qaPairs.map(q => ({ ...q, transcript: q.answerText, score: 60 + q.questionIndex, strengths: [], improvements: [`다음 답변의 보완점입니다. MANY-IMPROVEMENT-${q.questionIndex + 1}`] }));
  const hugeQuestion = reportFixture();
  hugeQuestion.qaPairs = [{ questionId: 'huge', questionIndex: 0, questionText: ('사례의 배경, 선택한 행동과 결과를 자세히 설명해 주세요.\n\n').repeat(35) + 'HUGE-QUESTION-END', answerText: answer + ' HUGE-ANSWER-END' }];
  hugeQuestion.resultAnalysis.questionResults = [{ ...hugeQuestion.qaPairs[0], transcript: hugeQuestion.qaPairs[0].answerText, score: 72, strengths: [], improvements: [('경험과 판단 근거를 연결해 설명해 보세요.\n\n').repeat(65) + 'HUGE-FEEDBACK-END'] }];
  hugeQuestion.feedback.questionFeedbacks = [];
  const partial = reportFixture();
  partial.resultAnalysis.competencyScores = { relevance: 0, specificity: 82 };
  partial.feedback.voiceFeedback = '';
  partial.feedback.questionFeedbacks = [];
  partial.resultAnalysis.questionResults[1] = { questionId: 'q2', questionIndex: 1, questionText: partial.qaPairs[1].questionText };
  const nvFailed = reportFixture({ nonverbalStatus: 'FAILED' });
  nvFailed.analysis.nonverbal = null;
  nvFailed.resultAnalysis.overallScore = recomputeStoredInterviewResult(nvFailed).scoreBreakdown.overallScore;
  const guide = reportFixture();
  guide.resultAnalysis.nextActions = Array.from({ length: 8 }, (_, i) => `실제 경험을 정리하는 연습 ${i + 1}입니다. ` + '내가 한 행동과 그 이유를 구분하여 소리 내어 설명하고, 녹음한 내용을 다시 확인해 보세요. '.repeat(4) + `GUIDE-END-${i + 1}`);
  guide.feedback.nextPracticeTips = [...guide.resultAnalysis.nextActions];
  guide.feedback.example = guide.resultAnalysis.nextActions.join(' ') + ' 독립적으로 저장된 마지막 연습 안내입니다(GUIDE-UNIQUE-END).';
  const special = reportFixture();
  special.analysis.speakingSpeed.spm = 283.75;
  special.analysis.silenceAnalysis.silenceStats.totalSilenceTime = 2.375;
  special.qaPairs[0].answerText = '첫 문단: API & DB <검증> 30% / C++ / C# / node.js\n\n둘째 문단: “실제 인용” · → (가설) [실험] {결과}\n\n\n마지막: café, 日本語, 한국어와 English. SPECIAL-ANSWER-END';
  special.resultAnalysis.questionResults[0].transcript = special.qaPairs[0].answerText;
  const quotes = reportFixture();
  quotes.feedback.questionFeedbacks[0].feedback = `실제 답변 “${answer}”에서 문제와 행동을 연결한 근거를 확인할 수 있습니다. QUOTE-REASON-KEPT`;
  quotes.resultAnalysis.nextActions = ['결론을 먼저 녹음해 보세요. GUIDE-A', '사례를 붙여 다시 말해 보세요. GUIDE-B'];
  quotes.feedback.nextPracticeTips = [...quotes.resultAnalysis.nextActions];
  quotes.feedback.example = quotes.resultAnalysis.nextActions.join(' ');
  return {
    'many-questions': many, 'huge-question-feedback': hugeQuestion, 'partial-metrics': partial,
    'nonverbal-failed': nvFailed, 'long-guide': guide, 'special-characters': special, 'quoted-evidence': quotes,
    complete: reportFixture(), audio, duplicated, 'array-aliases': aliases, 'long-overview': longOverview,
    'missing-voice': reportFixture({ analysis: { nonverbal: null }, nonverbalStatus: 'SKIPPED' }),
    processing: reportFixture({ analysisStatus: 'PROCESSING' }),
    failed: reportFixture({ analysisStatus: 'FAILED', nonverbalStatus: 'FAILED' }),
    zero: reportFixture({ transcriptText: '', normalizedTranscript: '', rawTranscript: '', qaPairs: [], feedback: {}, analysis: { nonverbal: { overallScore: 0, overallConfidence: 1 } }, resultAnalysis: { overallScore: 0, competencyScores: { structure: 0 } }, analysisStatus: 'PARTIAL' }),
    empty: { _id: '3123456789abcdef01234567', fileName: '정보가 없는 기록.mp3', analysisStatus: 'PENDING', nonverbalStatus: 'SKIPPED' },
    legacy: { _id: '4123456789abcdef01234567', fileName: '레거시 면접.mp3', createdAt: '2025-01-01', question: '지원 동기를 알려주세요.', transcriptText: answer, feedback: { summary: '기존에 저장된 총평입니다.', metricScores: { structure: 65, specificity: 0 }, questionFeedbacks: [{ questionIndex: 0, questionText: '지원 동기를 알려주세요.', feedback: '직무와 경험의 연결이 보입니다.', score: 70 }] }, nonverbalStatus: 'SKIPPED' },
    long,
  };
}
module.exports = { reportFixture, reportScenarios };
