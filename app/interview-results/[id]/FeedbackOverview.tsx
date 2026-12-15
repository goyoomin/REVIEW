import { feedbackGenerationInfo } from "@/lib/feedback-origin";
import type { AnalysisStatus, NormalizedCompetencyScores } from "@/lib/interview-result-normalizer";
import { buildNextPracticePlan, practiceChecklist, PRACTICE_GUIDES } from "@/lib/next-interview-practice";
import { describeInterviewObservation } from "@/lib/interview-observations";
import { feedbackLead, overviewFeedback } from "@/lib/result-feedback-presentation";
import NextPracticePlan from "./NextPracticePlan";
import RadarChart from "./RadarChart";
import styles from "./detail-layout.module.css";

type Plain = Record<string, unknown>;
const object = (v: unknown): Plain => v && typeof v === "object" && !Array.isArray(v) ? v as Plain : {};
const text = (v: unknown) => typeof v === "string" ? v.trim() : "";
function FeedbackItems({ values }: { values: string[] }) {
  return <ul className={styles.feedbackItems}>{values.map(value => {
    const { lead, detail } = feedbackLead(value);
    return <li key={value}><p className={styles.copy}>{lead}</p>{detail ? <details className={styles.disclosure}><summary>자세한 피드백 보기</summary><p className={styles.copy}>{detail}</p></details> : null}</li>;
  })}</ul>;
}

export default function FeedbackOverview({ record, status, scores }: { record: Plain; status: AnalysisStatus; scores: NormalizedCompetencyScores }) {
  const plan = buildNextPracticePlan(record, { analysisStatus: status, competencyScores: scores });
  const feedback = object(record.feedback), ready = status === "COMPLETED" || status === "PARTIAL";
  const { summary, strengths, improvements, nextActions } = overviewFeedback(record, ready);
  const origin = feedbackGenerationInfo(record);
  const basicGuidanceOnly = origin.mode === "RULES" || origin.mode === "UNKNOWN" && feedback.generationSource === "rules";
  const items = PRACTICE_GUIDES.map(guide => ({ key: guide.key, label: guide.label, value: scores[guide.key] }));
  const validItems = items.filter(item => typeof item.value === "number" && Number.isFinite(item.value) && item.value >= 0 && item.value <= 100);
  const checklist = practiceChecklist(plan);
  const hasExtra = strengths.length > 2 || improvements.length > 2 || nextActions.length > 1;
  return <>
    <section className={styles.section} aria-labelledby="overview-summary">
      <h2 id="overview-summary">면접 핵심 피드백</h2>
      {ready && status === "PARTIAL" ? <p className={styles.note}>부분 완료된 분석입니다. 확인 가능한 결과를 먼저 살펴보세요.</p> : null}
      {ready && basicGuidanceOnly ? <p className={styles.note}>답변 평가를 충분히 완성하지 못했습니다. 답변 원문과 확인 가능한 기본 연습 안내를 먼저 확인해 주세요.</p> : null}
      {summary.map(value => {
        const { lead, detail } = feedbackLead(value);
        return <div className={styles.overviewSummary} key={value}><h3 className={styles.subheading}>종합 평가</h3><p className={styles.copy}>{lead}</p>{detail ? <details className={styles.disclosure}><summary>상세 총평 보기</summary><p className={styles.copy}>{detail}</p></details> : null}</div>;
      })}
      {strengths.length || improvements.length ? <div className={styles.feedbackHighlights}>
        {strengths.length ? <div><h3 id="overview-strengths" className={styles.subheading}>잘한 점</h3><FeedbackItems values={strengths.slice(0, 2)} /></div> : null}
        {improvements.length ? <div><h3 id="overview-improvements" className={styles.subheading}>개선할 점</h3><FeedbackItems values={improvements.slice(0, 2)} /></div> : null}
      </div> : null}
      {nextActions.length ? <div className={styles.overviewAction}><h3 className={styles.subheading}>다음 연습에서 실천할 일</h3><FeedbackItems values={nextActions.slice(0, 1)} /></div> : null}
      {!summary.length && !strengths.length && !improvements.length && !nextActions.length ? <p className={styles.note}>{ready ? "현재 확인할 수 있는 종합 피드백이 없습니다. 질문별 답변과 분석 결과를 확인해 주세요." : "분석이 완료되면 핵심 피드백을 확인할 수 있습니다."}</p> : null}
    </section>
    <NextPracticePlan plan={plan} />
    <section className={styles.section} aria-labelledby="overview-competencies">
      <h2 id="overview-competencies">역량 분석</h2>
      <p className={styles.note}>각 항목 100점 만점 · 답변과 음성 지표에서 확인한 분석 내용입니다.</p>
      {ready && validItems.length ? <div className={styles.competencies}>
        <div className={styles.radar}><RadarChart items={items} compact /></div>
        <ul className={styles.metricList}>{items.map(item => {
          const measured = typeof item.value === "number" && Number.isFinite(item.value) && item.value >= 0 && item.value <= 100;
          const observation = measured ? describeInterviewObservation(item.key, record) : null;
          return <li key={item.key} id={`competency-${item.key}`}>
            <div className={styles.metricHeading}><span>{item.label}</span><strong>{measured ? `${item.value}점` : "미측정"}</strong></div>
            {measured ? <div className={styles.track} aria-hidden="true"><span style={{ width: `${item.value}%` }} /></div> : null}
            {observation?.facts[0] ? <p className={styles.metricObservation}>{observation.facts[0]}</p> : null}
            {observation && (observation.facts.length > 1 || observation.limit) ? <details className={styles.disclosure}><summary>{item.label} 측정 근거</summary>
              {observation.facts.length > 1 ? <ul className={styles.observationList}>{observation.facts.slice(1).map(fact => <li key={fact}>{fact}</li>)}</ul> : null}
              {observation.limit ? <p className={styles.note}>{observation.limit}</p> : null}
            </details> : null}
          </li>;
        })}</ul>
      </div> : <p className={styles.note}>{plan.message}</p>}
      {ready && text(object(feedback.scoreBreakdown).reason) ? <details className={styles.disclosure}><summary>점수 산정 설명 보기</summary><p className={styles.copy}>{text(object(feedback.scoreBreakdown).reason)}</p></details> : null}
    </section>
    {hasExtra || checklist.length ? <section className={`${styles.section} ${styles.additionalFeedback}`} aria-labelledby="overview-checklist">
      <h2 id="overview-checklist">연습 체크리스트와 추가 피드백</h2>
      {checklist.length ? <details className={styles.disclosure}><summary>면접 연습 체크리스트</summary><ul className={styles.checklist}>{checklist.map(item => <li key={item.key}><strong>{item.label}</strong><p>{item.question}</p></li>)}</ul></details> : null}
      {strengths.length > 2 ? <details className={styles.disclosure}><summary>추가 강점 피드백</summary><FeedbackItems values={strengths.slice(2)} /></details> : null}
      {improvements.length > 2 ? <details className={styles.disclosure}><summary>추가 보완 피드백</summary><FeedbackItems values={improvements.slice(2)} /></details> : null}
      {nextActions.length > 1 ? <details className={styles.disclosure}><summary>추가 연습 안내</summary><FeedbackItems values={nextActions.slice(1)} /></details> : null}
    </section> : null}
  </>;
}
