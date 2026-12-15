import type { DetailScoreSummary } from "@/lib/detail-score-summary";
import styles from "./score-summary.module.css";

const number = (value: number) => new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 1 }).format(value);
const percent = (value: number) => `${number(value * 100)}%`;

export default function ScoreSummary({ summary }: { summary: DetailScoreSummary }) {
  const hiddenLabel = summary.analysisStatus === "PROCESSING" ? "분석 중" : summary.analysisStatus === "FAILED" ? "분석 실패" : "분석 대기";
  return <section className={styles.summary} aria-labelledby="score-summary-title">
    <h2 id="score-summary-title" className={styles.heading}>이번 면접 점수</h2>
    <div className={styles.scores}>
      <div className={styles.overall}>
        <h3>종합점수</h3>
        <p className={styles.total}>{summary.overall === null ? <span className={styles.emptyTotal}>{summary.state === "hidden" ? hiddenLabel : "산출 불가"}</span> : <>{number(summary.overall)}<small> / 100</small></>}</p>
        <p className={styles.status}>{summary.state === "ready" ? summary.analysisStatus === "PARTIAL" ? "부분 완료 · 확인 가능한 영역 기준" : "분석 완료" : "점수 공개 상태"}</p>
      </div>
      {summary.domains.map((domain) => <div className={styles.domain} key={domain.key}>
        <h3>{domain.label}</h3>
        <p className={styles.domainValue}>{domain.score === null ? <span>{domain.state === "hidden" ? "공개 전" : domain.state === "unverified" ? "확인 필요" : domain.state === "lowConfidence" ? "제외" : "미측정"}</span> : <>{number(domain.score)}<small>점</small></>}</p>
        <p className={domain.state === "lowConfidence" ? styles.excluded : styles.status}>{domain.state === "included" && domain.appliedWeight !== null ? `반영 비중 ${percent(domain.appliedWeight)}` : domain.state === "lowConfidence" ? "신뢰도 부족으로 제외" : domain.state === "missing" ? "종합점수에서 제외" : "반영 비중 확인 전"}</p>
      </div>)}
    </div>
    <p className={styles.message}>{summary.message}</p>
    {summary.overall !== null && summary.domains.some(domain => domain.key === "content" && domain.score !== null && domain.score < summary.overall!) ? <p className={styles.message}>내용 점수가 종합점수보다 낮습니다. 종합점수와 함께 질문별 답변의 보완점을 확인하고, 답변 내용 연습을 이어가세요.</p> : null}
    <details className={styles.criteria}>
      <summary>점수 산정 기준</summary>
      <div className={styles.explanation}>
        <p>모든 점수는 100점 만점입니다. 기본 비중은 내용 50%·음성 25%·비언어 25%이며, 반영 가능한 영역만으로 비중을 다시 계산합니다.</p>
        <p>답변의 구성과 구체성, 말하기 속도와 침묵, 비언어 분석 지표를 정해진 규칙으로 계산합니다. AI는 주로 총평과 개선 방향 같은 설명형 피드백을 제공합니다.</p>
        <p>비언어 영역은 측정 신뢰도 기준을 충족할 때만 종합점수에 반영합니다.</p>
        <h3>이번 면접에 적용된 기준</h3>
        <ul>{summary.domains.map((domain) => <li key={domain.key}>
          <strong>{domain.label}</strong>
          <span>{domain.state === "included" && domain.appliedWeight !== null ? `${number(domain.score!)}점 · 반영 ${percent(domain.appliedWeight)}` : domain.state === "lowConfidence" ? "신뢰도 부족으로 제외" : domain.state === "missing" ? "미측정 · 제외" : domain.state === "hidden" ? "분석 완료 후 공개" : "산출 근거 확인 필요"}</span>
          <p>{domain.reason}</p>
        </li>)}</ul>
        <p>내용은 답변 내용에 관한 역량으로, 음성은 말하기 지표로 평가합니다. 비언어 분석에 함께 표시되는 음성 안정 참고값은 음성 영역 점수와 다릅니다.</p>
      </div>
    </details>
  </section>;
}
