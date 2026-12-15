import styles from "./upload.module.css";

const steps = ["질문 선택", "파일 업로드", "분석"];

export default function UploadStepper({ current, complete = false }: { current: 1 | 2 | 3; complete?: boolean }) {
  return <ol className={styles.stepper} aria-label="면접 답변 업로드 단계">
    {steps.map((label, index) => {
      const done = index + 1 < current || (index + 1 === current && complete);
      return <li key={label} aria-current={index + 1 === current ? "step" : undefined} data-complete={done}>
        <span className={styles.stepNumber} aria-hidden="true">{done ? "✓" : `0${index + 1}`}</span>
        <span>{label}<small>{done ? "완료" : index + 1 === current ? "현재 단계" : "진행 전"}</small></span>
        {index < 2 ? <span className={styles.stepArrow} aria-hidden="true">→</span> : null}
      </li>;
    })}
  </ol>;
}
