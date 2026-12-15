// Isolated stored records only. Never opens MongoDB or calls OpenAI.
import fs from 'node:fs';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
const requireTS = createRequire(import.meta.url);
requireTS('../tests/helpers/ts-support')();
const originalLoad = Module._load;
Module._load = function(request, ...args) {
  if (request === 'openai') return class OpenAI {};
  return originalLoad.call(this, request, ...args);
};
const { reportScenarios } = requireTS('../tests/helpers/pdf-fixtures');
const { buildInterviewReport } = requireTS('../lib/pdf/interview-report-data.ts');
const { renderInterviewReport } = requireTS('../lib/pdf/render-interview-report.ts');
Module._load = originalLoad;
async function main() {
  const directory = path.resolve(process.argv[2] || 'artifacts/pdf-qa');
  fs.mkdirSync(directory, { recursive: true });
  const manifest = [];
  for (const [name, record] of Object.entries(reportScenarios())) {
    const report = buildInterviewReport(record);
    const buffer = await renderInterviewReport(report);
    fs.writeFileSync(path.join(directory, `${name}.pdf`), buffer);
    if (name === 'complete') fs.writeFileSync(path.join(directory, 'repeat-complete.pdf'), await renderInterviewReport(report));
    const scoreText = [report.scores.overall, ...report.scores.domains.map(domain => domain.score), ...report.competencies.map(metric => metric.score), ...report.nonverbal.metrics.map(metric => metric.score), ...report.questions.map(q => q.score)].filter(score => score !== null).map(score => new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 1 }).format(score) + '점');
    if (report.speech.spm !== null) scoreText.push(report.speech.spm + ' SPM');
    if (report.speech.silenceSeconds !== null) scoreText.push(report.speech.silenceSeconds + '초');
    if (report.speech.fillerAvailable && report.speech.fillerCount !== null) scoreText.push(report.speech.fillerCount + '회');
    manifest.push({ name, bytes: buffer.length, fileName: report.fileName, questionCount: report.questions.length, sourceName: report.sourceName, expected: [report.title, report.sourceName, report.summary, ...report.strengths, ...report.improvements, ...report.nextActions, ...scoreText, report.speech.feedback, report.nonverbal.feedback, ...report.questions.flatMap(q => [q.question, q.answer, ...q.feedback, ...q.strengths, ...q.improvements, ...q.coaching, ...q.followUps.flatMap(follow => [follow.question, follow.answer, follow.feedback])])].filter(Boolean) });
  }
  fs.writeFileSync(path.join(directory, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(JSON.stringify({ directory, cases: manifest.map(({ name, bytes, questionCount }) => ({ name, bytes, questionCount })) }, null, 2));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
