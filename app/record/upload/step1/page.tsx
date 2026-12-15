"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";

import DashboardLayout from "../../../components/DashboardLayout";
import { useAccessibleDialog } from "../../../hooks/useAccessibleDialog";
import UploadStepper from "../UploadStepper";
import styles from "../upload.module.css";

const PRESET_QUESTIONS = [
  "자기소개를 해주세요.",
  "지원하게 된 이유는 무엇인가요?",
  "본인의 장단점은 무엇인가요?",
  "최근에 겪은 어려움과 해결 방법을 말씀해주세요.",
  "5년 후 자신의 모습은 어떻게 그리고 있나요?",
  "우리 회사에 대해 아는 것을 말씀해주세요.",
  "팀 프로젝트 경험에 대해 말씀해주세요.",
];

type QuestionTab = "basic" | "resume";

type ResumeMeta = {
  id: string;
  fileName: string;
  mimeType: string;
  size: number;
  uploadedAt: string | null;
};

type StoredQuestionData = {
  questions: {
    project: Array<{ question: string }>;
    technical: Array<{ question: string }>;
    star: Array<{ question: string }>;
    prep: Array<{ question: string }>;
    cer: Array<{ question: string }>;
  };
};

type AvailableQuestion = {
  id: string;
  text: string;
  type: "basic" | "project" | "technical" | "star" | "prep" | "cer";
};

type SelectedQuestion = {
  id: string;
  text: string;
  type: string;
};

const STORAGE_KEY = "record:questions";

export default function Step1Page() {
  const router = useRouter();
  const [tab, setTab] = useState<QuestionTab>("basic");
  const [resumes, setResumes] = useState<ResumeMeta[]>([]);
  const [resumeLoading, setResumeLoading] = useState(true);
  const [selectedResumeId, setSelectedResumeId] = useState("");
  const [resumeQuestions, setResumeQuestions] = useState<AvailableQuestion[]>([]);
  const [resumeQuestionLoading, setResumeQuestionLoading] = useState(false);
  const [resumeQuestionError, setResumeQuestionError] = useState("");
  const [selectedQuestions, setSelectedQuestions] = useState<SelectedQuestion[]>([]);
  const [isSelectorOpen, setIsSelectorOpen] = useState(false);
  const selectorDialogRef = useAccessibleDialog<HTMLDivElement>(isSelectorOpen, () => setIsSelectorOpen(false));

  const basicQuestions = useMemo<AvailableQuestion[]>(
    () =>
      PRESET_QUESTIONS.map((question, index) => ({
        id: `basic-${index}`,
        text: question,
        type: "basic",
      })),
    []
  );

  useEffect(() => {
    // Restore the same confirmed payload when returning from the upload step.
    try {
      const stored = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || "null");
      if (Array.isArray(stored?.questionEntries)) {
        setSelectedQuestions(stored.questionEntries.filter((item: SelectedQuestion) => typeof item?.id === "string" && typeof item?.text === "string" && item.text.trim()).slice(0, 3).map((item: SelectedQuestion) => ({ ...item, type: item.type || stored.source || "basic" })));
        setTab(stored.source === "resume" ? "resume" : "basic");
        setSelectedResumeId(typeof stored.resumeId === "string" ? stored.resumeId : "");
      }
    } catch { sessionStorage.removeItem(STORAGE_KEY); }
    sessionStorage.removeItem("record:latest_stt");
    localStorage.removeItem("record:latest_stt_backup");
  }, []);

  useEffect(() => {
    const loadResumes = async () => {
      try {
        const res = await fetch("/api/users/resume", { cache: "no-store" });
        const data = (await res.json().catch(() => null)) as { ok?: boolean; resumes?: ResumeMeta[] } | null;

        if (!res.ok || !data?.ok || !Array.isArray(data.resumes)) {
          setResumes([]);
          return;
        }

        const nextResumes = data.resumes;
        setResumes(nextResumes);
        if (nextResumes.length > 0) {
          setSelectedResumeId((prev) => {
            if (prev && nextResumes.some((resume) => resume.id === prev)) return prev;
            return nextResumes[0].id;
          });
        }
      } catch {
        setResumes([]);
      } finally {
        setResumeLoading(false);
      }
    };

    loadResumes();
  }, []);

  useEffect(() => {
    if (tab !== "resume" || !selectedResumeId) {
      setResumeQuestions([]);
      setResumeQuestionError("");
      return;
    }

    const controller = new AbortController();
    const loadResumeQuestions = async () => {
      try {
        setResumeQuestionLoading(true);
        setResumeQuestionError("");
        setResumeQuestions([]);

        const res = await fetch(`/api/users/resume/questions?resumeId=${encodeURIComponent(selectedResumeId)}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const data = (await res.json().catch(() => null)) as
          | { ok?: boolean; error?: string; data?: StoredQuestionData | null }
          | null;

        if (!res.ok || !data?.ok) {
          throw new Error(data?.error ?? "이력서 질문을 불러오지 못했습니다.");
        }

        const nextQuestions = flattenResumeQuestions(data?.data);
        if (controller.signal.aborted) return;
        setResumeQuestions(nextQuestions);

        if (nextQuestions.length === 0) {
          setResumeQuestionError("선택한 이력서에 생성된 질문이 없습니다.");
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        setResumeQuestions([]);
        setResumeQuestionError(error instanceof Error ? error.message : "이력서 질문을 불러오지 못했습니다.");
      } finally {
        if (!controller.signal.aborted) setResumeQuestionLoading(false);
      }
    };

    loadResumeQuestions();
    return () => controller.abort();
  }, [tab, selectedResumeId]);

  const availableQuestions = tab === "basic" ? basicQuestions : resumeQuestions;
  const canNext = selectedQuestions.length > 0 && selectedQuestions.length <= 3;

  const addQuestion = (question: AvailableQuestion) => {
    setSelectedQuestions((prev) => {
      if (prev.some((item) => item.text === question.text)) return prev;
      if (prev.length >= 3) return prev;

      return [
        ...prev,
        {
          id: `${question.id}-${Date.now()}`,
          text: question.text,
          type: question.type,
        },
      ];
    });
  };

  const removeQuestion = (id: string) => {
    setSelectedQuestions((prev) => prev.filter((item) => item.id !== id));
  };

  const handleNext = () => {
    if (!canNext) return;

    sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        questions: selectedQuestions.map((item) => item.text),
        questionEntries: selectedQuestions.map((item) => ({
          id: item.id,
          text: item.text,
        })),
        source: tab,
        resumeId: tab === "resume" ? selectedResumeId : null,
      })
    );

    router.push("/record/upload/step2");
  };

  return (
    <DashboardLayout active="upload">
      <div className={`page-container page-container--dashboard ${styles.page}`}>
        <header className={styles.header}>
          <h1>면접 답변 녹음 업로드</h1>
          <p className={styles.description}>연습할 질문을 선택한 뒤, 답변 파일을 업로드하고 분석 결과를 확인하세요.</p>
        </header>
        <UploadStepper current={1} />
        <div className={styles.workspace}>
          <section className={styles.panel} aria-labelledby="question-choice-title">
            <h2 id="question-choice-title">어떤 질문을 연습할까요?</h2>
            <p className={styles.note}>기본 질문과 이력서 기반 질문에서 최대 3개를 골라 주세요. 선택한 순서대로 답변을 준비하면 됩니다.</p>
            <button type="button" className={`${styles.primary} ${styles.choose}`} onClick={() => setIsSelectorOpen(true)} aria-haspopup="dialog">질문 선택하기</button>
            <div className={styles.sources}>
              <div><h3>기본 질문</h3><p>자기소개, 지원 동기, 경험 등 자주 묻는 면접 질문</p></div>
              <div><h3>이력서 기반 질문</h3><p>등록한 이력서에서 이미 생성한 프로젝트·직무 질문</p></div>
            </div>
          </section>
          <section className={styles.panel} aria-labelledby="selected-question-title">
            <div className={styles.sectionHeading}><h2 id="selected-question-title">선택한 질문</h2><span className={styles.count} aria-live="polite">{selectedQuestions.length} / 3</span></div>
            <SelectedQuestionsList items={selectedQuestions} onRemove={removeQuestion} />
            <p className={styles.note}>{canNext ? '선택한 질문으로 다음 단계에 진행할 수 있습니다.' : '질문을 1개 이상 선택해 주세요.'}</p>
          </section>
        </div>
        <footer className={styles.footer}>
          <p className={styles.note}>{canNext ? `${selectedQuestions.length}개 질문으로 답변을 준비합니다.` : '질문 선택 후 파일을 업로드할 수 있습니다.'}</p>
          <button type="button" onClick={handleNext} disabled={!canNext} className={styles.primary}>다음 단계로 →</button>
        </footer>
      </div>
      {isSelectorOpen && <div className={styles.overlay}>
        <div ref={selectorDialogRef} role="dialog" aria-modal="true" aria-labelledby="upload-question-dialog-title" aria-describedby="upload-question-dialog-description" tabIndex={-1} className={styles.dialog}>
          <header className={styles.dialogHeader}>
            <div><h2 id="upload-question-dialog-title">면접 질문 선택</h2><p id="upload-question-dialog-description" className={styles.note}>연습할 질문을 최대 3개 선택해 주세요.</p></div>
            <button type="button" onClick={() => setIsSelectorOpen(false)} className={styles.iconButton} aria-label="질문 선택 창 닫기">×</button>
          </header>
          <div className={styles.dialogBody}>
            <section className={styles.questionBrowser} aria-label="선택 가능한 질문">
              <div className={styles.filters} role="group" aria-label="질문 출처">
                <button type="button" aria-pressed={tab === 'basic'} onClick={() => setTab('basic')}>기본 질문</button>
                <button type="button" aria-pressed={tab === 'resume'} onClick={() => setTab('resume')}>이력서 기반 질문</button>
              </div>
              {tab === 'resume' && <div className={styles.resumePicker}>
                <label htmlFor="resume-select">이력서 파일 선택</label>
                <select id="resume-select" value={selectedResumeId} onChange={(event) => setSelectedResumeId(event.target.value)} disabled={resumeLoading || resumes.length === 0}>
                  {resumeLoading ? <option value="">이력서 목록을 불러오는 중입니다.</option> : resumes.length ? resumes.map(resume => <option key={resume.id} value={resume.id}>{resume.fileName}</option>) : <option value="">등록된 이력서가 없습니다.</option>}
                </select>
              </div>}
              <div className={styles.listHeading}><h3>{tab === 'basic' ? '기본 질문 목록' : '이력서 기반 질문 목록'}</h3><span className={styles.count}>{availableQuestions.length}개</span></div>
              <div className={styles.questionScroll}>
                {tab === 'resume' && resumeQuestionLoading ? <p className={styles.empty} role="status">선택한 이력서의 질문을 불러오는 중입니다.</p>
                : availableQuestions.length ? availableQuestions.map(item => {
                  const selected = selectedQuestions.find(question => question.text === item.text);
                  return <div key={item.id} className={styles.questionRow} data-selected={Boolean(selected)}>
                    <div><p>{item.text}</p><small>{renderQuestionType(item.type)}</small></div>
                    <button type="button" className={styles.iconButton} disabled={!selected && selectedQuestions.length >= 3}
                      aria-label={`${item.text} ${selected ? '선택 취소' : '추가'}`} aria-pressed={Boolean(selected)}
                      onClick={() => selected ? removeQuestion(selected.id) : addQuestion(item)}>{selected ? '✓' : '+'}</button>
                  </div>;
                }) : <div className={styles.empty} role={resumeQuestionError ? 'alert' : 'status'}><strong>{tab === 'resume' ? '선택 가능한 이력서 질문이 없습니다.' : '기본 질문이 없습니다.'}</strong><p>{tab === 'resume' ? resumeQuestionError || '이력서 관리에서 질문을 먼저 생성해 주세요.' : '질문 목록을 확인해 주세요.'}</p></div>}
              </div>
            </section>
            <section className={styles.selectionPanel} aria-labelledby="dialog-selected-title">
              <div className={styles.sectionHeading}><h3 id="dialog-selected-title">선택한 질문</h3><span className={styles.count} aria-live="polite">{selectedQuestions.length} / 3</span></div>
              <SelectedQuestionsList items={selectedQuestions} onRemove={removeQuestion} />
              <p className={styles.note}>{3 - selectedQuestions.length}개 더 선택할 수 있습니다.</p>
            </section>
          </div>
          <footer className={styles.dialogFooter}>
            <p className={styles.note}>{canNext ? `${selectedQuestions.length}개 질문 선택됨` : '질문을 1개 이상 선택해 주세요.'}</p>
            <button type="button" disabled={!canNext} className={styles.primary} onClick={() => setIsSelectorOpen(false)}>선택 완료</button>
          </footer>
        </div>
      </div>}
    </DashboardLayout>
  );
}

function SelectedQuestionsList({ items, onRemove }: { items: SelectedQuestion[]; onRemove: (id: string) => void }) {
  if (!items.length) return <div className={styles.empty}><strong>아직 선택한 질문이 없습니다.</strong><p>질문 선택하기를 눌러 연습할 질문을 추가해 주세요.</p></div>;
  return <ol className={styles.selectedList}>{items.map((item, index) => <li key={item.id} className={styles.selectedRow}>
    <div><small>질문 {index + 1}</small><p>{item.text}</p></div>
    <button type="button" className={styles.iconButton} onClick={() => onRemove(item.id)} aria-label={`질문 ${index + 1} 제거`}>×</button>
  </li>)}</ol>;
}
function flattenResumeQuestions(data: StoredQuestionData | null | undefined): AvailableQuestion[] {
  if (!data?.questions) return [];

  const sections: Array<{ key: AvailableQuestion["type"]; values?: Array<{ question: string }> }> = [
    { key: "project", values: data.questions.project },
    { key: "technical", values: data.questions.technical },
    { key: "star", values: data.questions.star },
    { key: "prep", values: data.questions.prep },
    { key: "cer", values: data.questions.cer },
  ];

  return sections.flatMap((section) =>
    Array.isArray(section.values)
      ? section.values
          .filter((item) => typeof item?.question === "string" && item.question.trim())
          .map((item, index) => ({
            id: `${section.key}-${index}-${item.question}`,
            text: item.question.trim(),
            type: section.key,
          }))
      : []
  );
}

function renderQuestionType(type: AvailableQuestion["type"] | string) {
  switch (type) {
    case "project":
      return "프로젝트";
    case "technical":
      return "직무·기술";
    case "star":
      return "star";
    case "prep":
      return "prep";
    case "cer":
      return "cer";
    default:
      return "기본 질문";
  }
}
