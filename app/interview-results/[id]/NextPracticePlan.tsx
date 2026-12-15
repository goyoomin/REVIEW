import Link from "next/link";
import type { NextPracticePlan as PracticePlan } from "@/lib/next-interview-practice";
import styles from "./detail-layout.module.css";

export default function NextPracticePlan({ plan, showEvidence = true }: { plan: PracticePlan; showEvidence?: boolean }) {
  return (
    <section className={styles.section} aria-labelledby="next-practice-title">
      <h2 id="next-practice-title">나의 다음 면접 연습 계획</h2>
      <p className={styles.note}>{plan.tasks.length ? "확인 가능한 역량 점수 중 낮은 항목부터 선정했습니다. 아래 방법을 참고해 연습해 보세요." : plan.message}</p>
      {plan.tasks.length > 0 ? <ol className={styles.practiceGrid}>
        {plan.tasks.map((task, index) => <li key={task.key} className={styles.practiceTask}>
          <div className={styles.practiceHeading}>
            <h3>{index + 1}순위 · {task.label}</h3>
            <strong>{task.score}<small>점 / 100점</small></strong>
          </div>
          <div className={styles.practiceGoalBlock}><h4>다음 연습 목표</h4><p className={styles.practiceGoal}>{task.goal}</p></div>
          <div className={styles.practiceGuide}><h4>참고 가이드</h4><ul className={styles.checklist}>{task.actions.map(action => <li key={action}>{action}</li>)}</ul></div>
          {showEvidence && task.evidence ? <details className={styles.disclosure}>
            <summary>이 목표와 연결된 피드백</summary>
            <p className={styles.note}>{task.evidenceSource}</p><blockquote className={styles.practiceQuote}>{task.evidence}</blockquote>
          </details> : null}
          <a className={`${styles.practiceLink} ${styles.taskLink}`} href={`#competency-${task.key}`}>역량 분석 자세히 보기 →</a>
        </li>)}
      </ol> : null}
      <div className={styles.practiceFooter}>
        <div className={styles.practiceButtons}>
          <Link className={styles.pdfButton} href="/record/upload" prefetch={false}>다시 면접 연습하기</Link>
          <Link className={styles.secondaryButton} href="/record/live" prefetch={false}>실시간 면접으로 연습하기</Link>
        </div>
        {plan.tasks.length ? <a className={styles.practiceLink} href="#overview-checklist">연습 체크리스트 보기 →</a> : null}
      </div>
    </section>
  );
}
