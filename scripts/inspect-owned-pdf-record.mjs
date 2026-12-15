// Explicit read-only diagnostic for one user-specified report code. No DB writes.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import Module, { createRequire } from 'node:module';
import nextEnv from '@next/env';
import { MongoClient } from 'mongodb';

nextEnv.loadEnvConfig(process.cwd());
const requireTS = createRequire(import.meta.url);
requireTS('../tests/helpers/ts-support')();
const originalLoad = Module._load;
Module._load = function(request, ...args) {
  if (request === 'openai') return class OpenAI {};
  return originalLoad.call(this, request, ...args);
};
const { resolveMongoDatabaseName } = requireTS('../lib/config/mongodb.ts');
const { buildInterviewReport } = requireTS('../lib/pdf/interview-report-data.ts');
const { renderInterviewReport } = requireTS('../lib/pdf/render-interview-report.ts');
Module._load = originalLoad;
const code = process.argv[2];
if (!/^[a-f0-9]{8}$/.test(code ?? '')) throw new Error('Supply the user-specified report code');
const hash = data => createHash('sha256').update(data).digest('hex');
const uri = process.env.MONGODB_URI;
if (!uri) throw new Error('Database configuration unavailable');
const client = new MongoClient(uri, { serverSelectionTimeoutMS: 7000, connectTimeoutMS: 5000 });
try {
  await client.connect();
  const collection = client.db(resolveMongoDatabaseName(uri, process.env.MONGODB_DB_NAME)).collection('transcripts');
  // Limit lookup to the filename/date explicitly identified in this QA request.
  const ids = await collection.find({ fileName: 'KakaoTalk_20260429_171340994.mp4', createdAt: { $gte: new Date('2026-10-26T15:00:00Z'), $lt: new Date('2026-10-27T15:00:00Z') } }, { projection: { _id: 1 } }).toArray();
  const match = ids.find(row => hash(String(row._id)).slice(0, 8) === code);
  if (!match) throw new Error('Specified report was not found');
  const record = await collection.findOne({ _id: match._id });
  const beforeHash = hash(JSON.stringify(record));
  const report = buildInterviewReport(record);
  const directory = path.resolve('artifacts/pdf-qa/live-path');
  await fs.mkdir(directory, { recursive: true });
  const previous = await fs.readFile(path.join(directory, 'owned-read-audit.json'), 'utf8').then(JSON.parse).catch(() => ({}));
  await fs.writeFile(path.join(directory, 'owned-target.json'), JSON.stringify({ path: `/interview-results/${String(match._id)}`, pdfPath: `/api/records/${String(match._id)}/pdf` }));
  // Only sanitized PDF data is persisted; no account identifiers or tokens.
  await fs.writeFile(path.join(directory, 'owned-report.json'), JSON.stringify(report, null, 2));
  const bytes = await renderInterviewReport(report);
  await fs.writeFile(path.join(directory, 'owned-direct.pdf'), bytes);
  const afterHash = hash(JSON.stringify(await collection.findOne({ _id: match._id })));
  if (beforeHash !== afterHash) throw new Error('Record changed during read-only verification');
  const evidence = { code, databaseUnchanged: true, recordHash: beforeHash, unchangedSincePreviousCheck: previous.recordHash ? previous.recordHash === beforeHash : null, bytes: bytes.length, sha256: hash(bytes), scores: [report.scores.overall, ...report.scores.domains.map(domain => domain.score)], spm: report.speech.spm, fillers: report.speech.fillerCount, questions: report.questions.map(q => ({ index: q.index, score: q.score })) };
  await fs.writeFile(path.join(directory, 'owned-read-audit.json'), JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence));
} catch (error) {
  console.error('Read-only PDF inspection failed:', error.name);
  process.exitCode = 1;
} finally { await client.close(); }
