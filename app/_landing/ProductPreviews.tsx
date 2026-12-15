import Image from "next/image";
import type { ReactNode } from "react";
import logo from "../assets/main_icon/logo.png";
import RadarChart from "../interview-results/[id]/RadarChart";
import styles from "./landing.module.css";

const competencies = [
  { key: "relevance", label: "질문 적합도", value: 88 }, { key: "structure", label: "답변 구조", value: 76 },
  { key: "specificity", label: "구체성", value: 80 }, { key: "delivery", label: "핵심 전달력", value: 85 },
  { key: "fluency", label: "유창성", value: 82 }, { key: "speakingPace", label: "말하기 속도", value: 81 },
];

function BrowserFrame({ title, children, className = "" }: { title: string; children: ReactNode; className?: string }) {
  return <figure className={`${styles.browserFrame} ${className}`}><figcaption className={styles.browserBar}><span className={styles.browserDots} aria-hidden="true"><i /><i /><i /></span><span>{title}</span><span className={styles.sampleLabel}>분석 예시</span></figcaption><div className={styles.previewContent}>{children}</div></figure>;
}

function PreviewHeading({ title, detail }: { title: string; detail: string }) {
  return <div className={styles.previewHeading}><div><p>{title}</p><span>{detail}</span></div><Image src={logo} alt="RE:VIEW" width={25} height={25} /></div>;
}

export function ResultPreview() {
  return (
    <BrowserFrame title="RE:VIEW · 나의 면접 결과">
      <PreviewHeading title="답변을 돌아보는 시간" detail="백엔드 직무 · 자기소개 · 샘플 데이터" />
      <div className={styles.resultTabs} aria-hidden="true"><span>총평</span><span>질문별 답변</span><span>말하기 습관</span></div>
      <div className={styles.resultOverview}>
        <div className={styles.scoreSummary}><span>종합 면접 점수</span><p>82<small>/ 100</small></p><strong>핵심이 잘 전달된 답변이에요</strong><span className={styles.scoreNote}>경험의 구체성을 더하면<br />더 설득력 있는 답변이 됩니다.</span><div className={styles.sampleProgress}><span style={{ width: "82%" }} /></div></div>
        <div className={styles.radarPreview} role="img" aria-label="역량 분석 예시: 질문 적합도 88점, 답변 구조 76점, 구체성 80점, 핵심 전달력 85점, 유창성 82점, 말하기 속도 81점"><div inert><RadarChart items={competencies} /></div></div>
      </div>
      <div className={styles.answerExample}><span className={styles.miniLabel}>AI 피드백 예시</span><p>“팀 프로젝트에서 맡은 역할을 명확하게 설명했어요. 개선 전후의 결과를 수치로 덧붙여 보세요.”</p></div>
    </BrowserFrame>
  );
}

export function LivePreview() {
  return (
    <BrowserFrame title="RE:VIEW · 실시간 면접">
      <PreviewHeading title="나만의 속도로, 실전처럼" detail="꼬리질문 연습 · 질문 1 / 3" />
      <div className={styles.liveQuestion}><span>첫 번째 질문</span><p>프로젝트에서 어려움을 해결했던<br />경험을 말씀해 주세요.</p></div>
      <div className={styles.cameraPreview}>
        <span className={styles.recordingLabel}><i />면접 화면 예시</span>
        <svg viewBox="0 0 440 230" className={styles.personIllustration} role="img" aria-label="실시간 면접 카메라 화면을 나타내는 익명 인물 일러스트"><rect width="440" height="230" fill="#E5EEE9" /><path d="M0 175h440v55H0z" fill="#D4E2DA" /><rect x="340" y="47" width="55" height="72" rx="4" fill="#F7FAF8" /><path d="M354 96h27M354 85h19M354 74h27" stroke="#C8DCD0" strokeWidth="3" /><path d="M310 230v-51q0-70-90-70t-90 70v51" fill="#6D8D7E" /><path d="M207 103h26v31q-13 14-26 0" fill="#D9BFAA" /><ellipse cx="220" cy="73" rx="36" ry="44" fill="#E8D0BC" /><path d="M183 73q-9-54 37-55 42 0 36 50-25-3-35-26-9 18-38 31" fill="#344D42" /><path d="M208 88q12 8 24 0" stroke="#B1907B" strokeWidth="2" fill="none" /><path d="m132 206 36-28M308 206l-36-28" stroke="#526F61" strokeWidth="3" /><rect x="122" y="14" width="196" height="205" rx="14" fill="none" stroke="#10B981" strokeWidth="2" strokeDasharray="8 5" /></svg>
        <span className={styles.coachNote}><span aria-hidden="true">✓</span> 고개 방향과 자세를 살펴보며 연습해요</span>
      </div>
      <div className={styles.liveFooter}><span>답변 내용에 따라 꼬리질문이 이어집니다</span><span className={styles.staticAction}>답변 완료 <span aria-hidden="true">→</span></span></div>
    </BrowserFrame>
  );
}

export function AnalysisPreview() {
  return (
    <BrowserFrame title="RE:VIEW · 답변 분석">
      <PreviewHeading title="좋았던 점도, 다음에 바꿀 점도" detail="답변 내용 + 말하기 습관 + 영상 비언어 신호" />
      <div className={styles.analysisMetrics}>{[{ label: "답변 내용", value: "82", unit: "점", detail: "경험과 역할이 잘 드러나요" }, { label: "말하기 속도", value: "286", unit: "SPM", detail: "발화 구간 기준 분당 음절 수" }, { label: "추임새", value: "3", unit: "회", detail: "전사에서 감지된 표현" }].map(item => <div key={item.label}><span>{item.label}</span><p>{item.value}<small>{item.unit}</small></p><span>{item.detail}</span></div>)}</div>
      <div className={styles.transcriptPreview}><span className={styles.miniLabel}>질문별 답변 원문</span><p>“저는 팀 프로젝트에서 API 설계를 맡았습니다. <mark>음,</mark> 사용자 요청이 늘어나면서 응답 시간이 길어졌고…”</p><span className={styles.transcriptNote}>답변 원문과 감지된 말하기 습관을 함께 확인</span></div>
      <div className={styles.nonverbalPreview}><span className={styles.miniLabel}>영상 비언어 표현</span><div>{[{ name: "표정", score: 84 }, { name: "시선·고개", score: 79 }, { name: "자세", score: 86 }].map(item => <div key={item.name}><span>{item.name}</span><div><i style={{ width: `${item.score}%` }} /></div><strong>{item.score}</strong></div>)}</div><p>시선은 눈동자 추적이 아닌 고개 방향 기반 추정입니다.</p></div>
    </BrowserFrame>
  );
}

export function GrowthPreview() {
  return (
    <BrowserFrame title="RE:VIEW · 나의 성장 기록">
      <PreviewHeading title="지난 연습이 다음 연습의 기준으로" detail="연습 기록 · 최근 점수 추이 · 이전 기록 비교" />
      <div className={styles.growthTop}><span>최근 점수 추이</span><span>최근 5회 · 분석 예시</span></div>
      <div className={styles.growthChart}><svg viewBox="0 0 500 160" role="img" aria-label="분석 예시: 다섯 번의 연습에서 62, 69, 67, 76, 82점으로 변화한 점수 추이">
        {[25, 70, 115].map(y => <line key={y} x1="20" x2="480" y1={y} y2={y} stroke="#E3EBE6" strokeDasharray="4 4" />)}
        <path d="M30 119 140 86 250 96 360 54 470 25v115H30Z" fill="#ECFDF5" /><path d="m30 119 110-33 110 10 110-42 110-29" fill="none" stroke="#047857" strokeWidth="2.5" strokeLinejoin="round" />
        {[{ x: 30, y: 119, value: 62 }, { x: 140, y: 86, value: 69 }, { x: 250, y: 96, value: 67 }, { x: 360, y: 54, value: 76 }, { x: 470, y: 25, value: 82 }].map((point, index) => <g key={index}><circle cx={point.x} cy={point.y} r="4" fill="#047857" /><text x={point.x} y={point.y - 12} textAnchor="middle" fontSize="13" fill="#047857" fontWeight="600">{point.value}</text><text x={point.x} y="157" textAnchor="middle" fontSize="11" fill="#6B7280">{index + 1}회차</text></g>)}
      </svg></div>
      <div className={styles.recordList}>{[{ title: "프로젝트 경험을 설명해 주세요", type: "실시간 면접", score: 82 }, { title: "지원 동기를 말씀해 주세요", type: "영상 업로드", score: 76 }, { title: "자기소개를 해주세요", type: "실시간 면접", score: 67 }].map((record, index) => <div key={record.title}><span className={styles.recordIndex}>0{3 - index}</span><div><p>{record.title}</p><span>{record.type} · 연습 기록 예시</span></div><strong>{record.score}<small>점</small></strong></div>)}</div>
    </BrowserFrame>
  );
}
