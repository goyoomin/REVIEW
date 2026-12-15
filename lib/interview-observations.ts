import { getQuestionMatchObservations } from "./question-answer-match";
import { hasMeaningfulInterviewAnswer } from "./stt-transcript-quality";
import type { PRACTICE_GUIDES } from "./next-interview-practice";

export type ObservationKey = typeof PRACTICE_GUIDES[number]["key"];
type Plain = Record<string, unknown>;
const object = (v: unknown): Plain => v && typeof v === "object" && !Array.isArray(v) ? v as Plain : {};
const text = (v: unknown) => typeof v === "string" ? v.trim() : "";
const number = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
const count = (v: string, regex: RegExp) => v.match(regex)?.length ?? 0;
const sentences = (v: string) => v.split(/[.!?\n。]+/).map(s => s.trim()).filter(Boolean);
const short = (v: string) => v.length > 100 ? v.slice(0, 100) + "…" : v;
export type Observation = { facts: string[]; limit: string };

/** Descriptive observations, not new scores or reconstructions of historical
 * contributions. Uses persisted source text/metrics; absent values stay absent.
 */
export function describeInterviewObservation(key: ObservationKey, record: Plain): Observation {
  const pairs = Array.isArray(record.qaPairs) ? record.qaPairs.map(object) : [];
  const transcript = text(record.analysisTranscript) || text(record.normalizedTranscript) || text(record.transcriptText);
  const answers = pairs.map(pair => text(pair.answerText)).filter(answer => answer.length >= 15 && hasMeaningfulInterviewAnswer(answer));
  if (!answers.length && hasMeaningfulInterviewAnswer(transcript)) answers.push(transcript);
  if (key === "fluency" || key === "speakingPace") {
    const analysis = object(record.analysis), speed = object(analysis.speakingSpeed), filler = object(analysis.fillerWord);
    const silence = object(object(analysis.silenceAnalysis).silenceStats), time = object(analysis.silenceTime);
    const failed = object(object(record.analysisProvenance).voice).status === "FAILED";
    if (failed) return { facts: [], limit: "음성 분석 실패 상태이므로 측정 근거를 표시하지 않습니다." };
    if (key === "fluency") {
      const facts: string[] = [];
      const fillerMeasured = filler.status === "analyzed" || filler.status === "text_only" || (number(filler.count) ?? 0) > 0;
      if (fillerMeasured && number(filler.count) !== null) facts.push(`저장된 필러 ${filler.count}회${filler.status === "text_only" ? " · 전사문 기준" : ""}`);
      const measuredSilence = number(silence.totalSilenceTime) ?? number(time.totalSeconds);
      const measured = (measuredSilence ?? 0) > 0 || (number(silence.silenceRatio) ?? 0) > 0 ||
        (Array.isArray(record.transcriptSegments) && record.transcriptSegments.length > 0) ||
        object(object(record.analysisProvenance).voice).silenceSource === "stt_segment_gaps";
      if (measured && measuredSilence !== null) facts.push(`저장된 침묵 시간 ${measuredSilence}초`);
      if (measured && number(silence.silenceRatio) !== null) facts.push(`저장된 침묵 비율 ${Number((Number(silence.silenceRatio) * 100).toFixed(1))}%`);
      return { facts, limit: "필러·침묵 관측값이며 감정·성격·자신감을 측정한 결과는 아닙니다." };
    }
    const spm = number(speed.spm), settings = object(object(object(object(record.analysisProvenance).voice).settings).speakingSpeed);
    if (spm === null || spm <= 0) return { facts: [], limit: "유효한 평균 SPM이 저장되어 있지 않아 속도나 속도 변화를 판단하지 않습니다." };
    const target = number(settings.defaultKoreanSpm), range = text(speed.recommendedRange);
    return { facts: [...(spm !== null && spm > 0 ? [`저장된 평균 속도 ${spm} SPM · 분당 발화 단위 수`] : []), ...(target !== null ? [`저장된 평가 기준 속도 ${target} SPM · 평균과 기준의 차이를 사용하는 정책`] : range ? [`저장된 참고 범위 ${range}`] : [])], limit: `평균만으로 구간별 속도 변화를 판단하지 않습니다.${target === null ? " 당시 적용한 기준 속도는 추적 정보에서 확인되지 않습니다." : ""}` };
  }
  if (!answers.length) return { facts: [], limit: "설명에 필요한 저장된 답변 원문이 없습니다. 점수만으로 특정 문제를 단정하지 않습니다." };
  if (key === "relevance") {
    const facts = pairs.filter(pair => text(pair.questionText) && hasMeaningfulInterviewAnswer(text(pair.answerText))).map((pair, i) => {
      const observed = getQuestionMatchObservations(text(pair.questionText), text(pair.answerText));
      return `질문 ${typeof pair.questionIndex === "number" ? pair.questionIndex + 1 : i + 1}: 일치 핵심어 ${observed.matchedTokens.length}개${observed.matchedTokens.length ? ` (${short(observed.matchedTokens.join(", "))})` : ""} · 질문 유형 단서 ${observed.matchedHints.length}개${observed.matchedHints.length ? ` (${short(observed.matchedHints.join(", "))})` : ""}`;
    });
    return { facts, limit: "저장된 질문·답변의 어휘 연결입니다. 의도 이해 능력을 확정하거나 낮은 점수의 원인으로 특정 문장을 지목하지 않습니다." };
  }
  const facts = answers.map((answer, index) => {
    const sentenceCount = sentences(answer).length;
    if (key === "structure") return `답변 ${index + 1}: 문장 ${sentenceCount}개 · 도입 표현 ${/(먼저|우선|제가|당시|상황은|초반에는)/.test(answer) ? "확인" : "미확인"} · 연결 표현 ${/(그리고|이후|그 과정에서|이를 통해|그래서|또한|특히)/.test(answer) ? "확인" : "미확인"} · 마무리 표현 ${/(결과적으로|결론적으로|마지막으로|정리하면|배운 점은)/.test(answer) ? "확인" : "미확인"}`;
    if (key === "specificity") return `답변 ${index + 1}: 경험·역할·결과 관련 표현 ${count(answer, /(프로젝트|경험|상황|문제|역할|행동|결과|성과|개선|기여|협업|갈등|해결|수치|지표|고객|팀|일정|매출|사용자)/g)}회 · 수치 표현 ${count(answer, /\d+(?:[.,]\d+)?(?:%|명|개|건|회|년|개월|주|시간|일)?/g)}회 · 발화 단위 ${count(answer, /[가-힣A-Za-z0-9]/g)}개`;
    const words = answer.split(/\s+/).filter(Boolean);
    return `답변 ${index + 1}: 핵심 표현 ${/(핵심은|결론적으로|정리하면|말씀드리면|결과적으로|중요한 점은|제가 전달하고 싶은)/.test(answer) ? "확인" : "미확인"} · 중복되지 않은 단어 비율 ${Number((new Set(words).size / words.length * 100).toFixed(1))}% · 문장당 평균 ${Number((words.length / Math.max(1, sentenceCount)).toFixed(1))}단어`;
  });
  const limits = { structure: "표현의 존재 여부를 확인합니다. 실제 문장 순서가 옳거나 뒤섞였다고 판정하지 않습니다.", specificity: "관련 표현의 출현은 실제 행동이나 성과의 진실성을 입증하지 않습니다.", delivery: "핵심 표현·단어 중복·문장 길이의 관측입니다. 핵심이 첫·마지막 문장에 있는지는 검사하지 않습니다." };
  return { facts, limit: limits[key] };
}
