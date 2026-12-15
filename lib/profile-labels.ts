export type ProfileSnapshot = {
  job?: string;
  level?: string;
  concerns?: string[];
  jobDetail?: string;
  targetCompany?: string;
  educationLevel?: string;
  graduationStatus?: string;
  major?: string;
};

export const PROFILE_JOB_LABELS: Record<string, string> = {
  planning: "기획/전략",
  backend: "백엔드",
  frontend: "프론트엔드",
  security: "보안",
  data: "데이터/AI",
  design: "디자인",
  marketing: "마케팅",
};

export const PROFILE_LEVEL_LABELS: Record<string, string> = {
  new: "신입",
  junior: "1~3년",
  mid: "3~7년",
  senior: "7년 이상",
};

export const PROFILE_CONCERN_LABELS: Record<string, string> = {
  structure: "답변 구조가 어려워요",
  speed: "말이 너무 빨라요",
  filler: "추임새가 많아요",
  confidence: "자신감이 부족해요",
  content: "내용이 빈약해요",
};

export const PROFILE_EDUCATION_LABELS: Record<string, string> = {
  high_school: "고등학교",
  college: "전문대",
  university: "대학교",
  graduate_school: "대학원",
  other: "기타",
};

export const PROFILE_GRADUATION_LABELS: Record<string, string> = {
  enrolled: "재학",
  leave: "휴학",
  expected: "졸업예정",
  graduated: "졸업",
};

export const PROFILE_JOB_DETAIL_LABELS: Record<string, string> = {
  pm: "서비스 기획자",
  biz: "사업 기획",
  strategy: "전략 기획",
  ops: "운영 기획",
  node: "Node.js 백엔드",
  spring: "Spring 백엔드",
  db: "DB/서버",
  react: "React 프론트",
  next: "Next.js 프론트",
  appsec: "애플리케이션 보안",
  pentest: "모의해킹",
  ml: "ML 엔지니어",
  ds: "데이터 사이언티스트",
  de: "데이터 엔지니어",
  uiux: "UI/UX 디자이너",
  product: "프로덕트 디자이너",
  performance: "퍼포먼스 마케터",
  content: "콘텐츠 마케터",
};

export const PROFILE_JOB_DETAILS_BY_JOB: Record<string, readonly string[]> = {
  planning: ["pm", "biz", "strategy", "ops"],
  backend: ["node", "spring", "db"],
  frontend: ["react", "next"],
  security: ["appsec", "pentest"],
  data: ["ml", "ds", "de"],
  design: ["uiux", "product"],
  marketing: ["performance", "content"],
};

function normalizeText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

export function formatProfileRole(profile?: unknown) {
  const source =
    typeof profile === "object" && profile !== null
      ? (profile as ProfileSnapshot)
      : null;
  const job = normalizeText(source?.job);
  const jobDetail = normalizeText(source?.jobDetail);
  const jobLabel = PROFILE_JOB_LABELS[job] ?? job;
  const detailLabel = PROFILE_JOB_DETAIL_LABELS[jobDetail] ?? jobDetail;

  if (jobLabel && detailLabel) return `${jobLabel} · ${detailLabel}`;
  return detailLabel || jobLabel;
}
