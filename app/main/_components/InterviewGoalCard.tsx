"use client";

import type { FormEvent } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import styles from "../home.module.css";

const STORAGE_KEY = "review:interview-goal";
const DAY_MS = 24 * 60 * 60 * 1000;

export type InterviewGoal = {
  companyName: string;
  positionOrTitle?: string;
  interviewDate?: string;
  memo?: string;
  source: "manual" | "api";
  updatedAt?: string;
};

type GoalFormState = {
  companyName: string;
  positionOrTitle: string;
  interviewDate: string;
  memo: string;
};

type DDayInfo = {
  label: string;
  message: string;
  diffDays: number | null;
};

const EMPTY_FORM: GoalFormState = {
  companyName: "",
  positionOrTitle: "",
  interviewDate: "",
  memo: "",
};

export default function InterviewGoalCard() {
  const [goal, setGoal] = useState<InterviewGoal | null>(null);
  const [form, setForm] = useState<GoalFormState>(EMPTY_FORM);
  const [isEditing, setIsEditing] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);
  const [error, setError] = useState("");
  const actionRef = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);

  useEffect(() => {
    if (isEditing) document.getElementById("companyName")?.focus();
    else if (wasEditing.current) actionRef.current?.focus();
    wasEditing.current = isEditing;
  }, [isEditing]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const storedGoal = readStoredGoal();

      if (storedGoal) {
        setGoal(storedGoal);
        setForm(goalToForm(storedGoal));
      }

      setIsLoaded(true);
    }, 0);

    return () => window.clearTimeout(timer);
  }, []);

  const dDayInfo = useMemo(() => getDDayInfo(goal?.interviewDate), [goal?.interviewDate]);
  const formattedDate = useMemo(
    () => formatInterviewDate(goal?.interviewDate),
    [goal?.interviewDate]
  );

  const openForm = () => {
    setForm(goal ? goalToForm(goal) : EMPTY_FORM);
    setError("");
    setIsEditing(true);
  };

  const closeForm = () => {
    setForm(goal ? goalToForm(goal) : EMPTY_FORM);
    setError("");
    setIsEditing(false);
  };

  const saveGoal = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const companyName = form.companyName.trim();

    if (!companyName) {
      setError("기업명을 입력해 주세요.");
      return;
    }

    const nextGoal: InterviewGoal = {
      companyName,
      positionOrTitle: form.positionOrTitle.trim() || undefined,
      interviewDate: form.interviewDate || undefined,
      memo: form.memo.trim() || undefined,
      source: "manual",
      updatedAt: new Date().toISOString(),
    };

    localStorage.setItem(STORAGE_KEY, JSON.stringify(nextGoal));
    setGoal(nextGoal);
    setForm(goalToForm(nextGoal));
    setError("");
    setIsEditing(false);
  };

  const deleteGoal = () => {
    localStorage.removeItem(STORAGE_KEY);
    setGoal(null);
    setForm(EMPTY_FORM);
    setError("");
    setIsEditing(false);
  };

  return (
    <section className={styles.goalCard} aria-labelledby="goal-title">
      <div className={styles.goalHeader}>
        <div>
          <div className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-[#6A7D74]">
            Interview Goal
          </div>
          <h2 id="goal-title" className="mt-1 text-[17px] font-extrabold tracking-[-0.03em] text-[#121212]">
            면접 목표
          </h2>
        </div>

        {!isEditing && goal && (
          <button
            type="button"
            ref={actionRef}
            onClick={openForm}
            aria-expanded={isEditing}
            aria-controls="interview-goal-form"
            className="shrink-0 rounded-[11px] bg-action-secondary px-3 py-2 text-[12px] font-extrabold text-action-primary transition active:scale-[0.98] enabled:hover:bg-action-secondary/80"
          >
            목표 수정
          </button>
        )}
      </div>

      {!isLoaded ? (
        <div className="mt-4 rounded-[14px] border border-black/5 bg-[#F6FFFB] p-4">
          <div className="h-4 w-32 rounded bg-black/5" />
          <div className="mt-3 h-3 w-full rounded bg-black/5" />
          <div className="mt-2 h-3 w-2/3 rounded bg-black/5" />
        </div>
      ) : isEditing ? (
        <form id="interview-goal-form" onSubmit={saveGoal} className={styles.goalForm} aria-labelledby="goal-title">
          <GoalInput
            id="companyName"
            label="기업명"
            value={form.companyName}
            placeholder="예: 삼성전자"
            required
            onChange={(value) => setForm((prev) => ({ ...prev, companyName: value }))}
          />
          <GoalInput
            id="positionOrTitle"
            label="직무/면접명"
            value={form.positionOrTitle}
            placeholder="예: 프론트엔드 개발 직무"
            onChange={(value) => setForm((prev) => ({ ...prev, positionOrTitle: value }))}
          />
          <GoalInput
            id="interviewDate"
            label="면접 날짜"
            type="date"
            value={form.interviewDate}
            onChange={(value) => setForm((prev) => ({ ...prev, interviewDate: value }))}
          />

          <label className="block">
            <span className="text-[12px] font-bold text-black/55">메모</span>
            <textarea
              value={form.memo}
              onChange={(event) => setForm((prev) => ({ ...prev, memo: event.target.value }))}
              placeholder="예: 자기소개와 프로젝트 질문 집중 연습"
              rows={3}
              className="mt-1 w-full resize-none rounded-[12px] border border-black/10 bg-white px-3 py-2 text-[13px] text-[#121212] outline-none transition placeholder:text-black/30 focus:border-[#00BC7C] focus:ring-2 focus:ring-[#00BC7C]/15"
            />
          </label>

          {error && <div role="alert" className="text-[13px] font-semibold text-[#D92D20]">{error}</div>}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="submit"
              className="rounded-[11px] bg-action-primary px-3.5 py-2 text-[12px] font-extrabold text-action-text shadow-[0_8px_18px_rgba(4,120,87,0.2)] transition active:scale-[0.98] enabled:hover:bg-action-hover"
            >
              저장
            </button>
            <button
              type="button"
              onClick={closeForm}
              className="rounded-[11px] border border-action-secondary bg-action-secondary px-3.5 py-2 text-[12px] font-extrabold text-action-primary transition active:scale-[0.98] enabled:hover:bg-action-secondary/80"
            >
              취소
            </button>
            {goal && (
              <button
                type="button"
                onClick={deleteGoal}
                className="ml-auto rounded-[11px] px-3.5 py-2 text-[12px] font-extrabold text-[#D92D20] transition hover:bg-[#FEF3F2] active:scale-[0.98]"
              >
                삭제
              </button>
            )}
          </div>
        </form>
      ) : goal ? (
        <div className={styles.goalSummary}>
          <div className={styles.goalDetails}>
            <div className="min-w-0">
              <div className="text-[20px] font-extrabold tracking-[-0.04em] text-[#121212] [overflow-wrap:anywhere]">
                {goal.companyName}
              </div>
              <div className="mt-1 text-[13px] font-bold text-black/55">
                {goal.positionOrTitle || "면접명 미설정"}
              </div>
              <div className="mt-2 text-[12px] font-semibold text-black/45">
                {formattedDate ? `${formattedDate} 면접 예정` : "면접일 미설정"}
              </div>
            </div>

            <div
              className={[
                "flex min-w-[100px] flex-col items-center justify-center rounded-[9px] px-4 py-2 text-center",
                getDDayTone(dDayInfo.diffDays),
              ].join(" ")}
            >
              <div className="text-[24px] font-black tracking-[-0.05em]">{dDayInfo.label}</div>
              <div className="mt-1 text-[11px] font-bold opacity-80">목표 일정</div>
            </div>
          </div>

          <div className={styles.goalMemo}>
            <div className="text-[13px] font-bold text-[#34443D]">{dDayInfo.message}</div>
            <div className="mt-1 text-[13px] leading-6 text-[#58675F]">
              {goal.memo || "오늘 연습할 질문과 보완할 답변 포인트를 간단히 남겨 보세요."}
            </div>
          </div>
        </div>
      ) : (
        <div className={styles.goalEmpty}>
          <div className="min-w-0">
            <div className="text-[14px] font-extrabold text-[#121212] [word-break:keep-all] [overflow-wrap:break-word]">
              준비 중인 면접 날짜를 설정하고 D-Day를 관리해 보세요.
            </div>
            <div className="mt-2 text-[13px] leading-6 text-[#58675F] [word-break:keep-all] [overflow-wrap:break-word]">
              기업명과 면접 일정은 이 브라우저에 저장됩니다.
            </div>
          </div>
          <button
            type="button"
            ref={actionRef}
            onClick={openForm}
            aria-expanded={isEditing}
            aria-controls="interview-goal-form"
            className={styles.primaryButton}
          >
            목표 설정
          </button>
        </div>
      )}
    </section>
  );
}

function GoalInput({
  id,
  label,
  value,
  onChange,
  placeholder,
  type = "text",
  required,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: "text" | "date";
  required?: boolean;
}) {
  return (
    <label htmlFor={id} className="block">
      <span className="text-[12px] font-bold text-black/55">
        {label}
        {required ? <span className="text-[#00A86B]"> *</span> : null}
      </span>
      <input
        id={id}
        type={type}
        value={value}
        required={required}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        className="mt-1 w-full rounded-[12px] border border-black/10 bg-white px-3 py-2 text-[13px] text-[#121212] outline-none transition placeholder:text-black/30 focus:border-[#00BC7C] focus:ring-2 focus:ring-[#00BC7C]/15"
      />
    </label>
  );
}

function readStoredGoal() {
  try {
    const rawValue = localStorage.getItem(STORAGE_KEY);
    if (!rawValue) return null;

    const parsed = JSON.parse(rawValue) as Partial<InterviewGoal>;
    const companyName = typeof parsed.companyName === "string" ? parsed.companyName.trim() : "";

    if (!companyName) {
      localStorage.removeItem(STORAGE_KEY);
      return null;
    }

    return {
      companyName,
      positionOrTitle:
        typeof parsed.positionOrTitle === "string" && parsed.positionOrTitle.trim()
          ? parsed.positionOrTitle.trim()
          : undefined,
      interviewDate:
        typeof parsed.interviewDate === "string" && parsed.interviewDate
          ? parsed.interviewDate
          : undefined,
      memo: typeof parsed.memo === "string" && parsed.memo.trim() ? parsed.memo.trim() : undefined,
      source: parsed.source === "api" ? "api" : "manual",
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : undefined,
    } satisfies InterviewGoal;
  } catch (error) {
    console.warn("[InterviewGoalCard] 면접 목표 localStorage 값을 읽지 못했습니다.", error);
    return null;
  }
}

function goalToForm(goal: InterviewGoal): GoalFormState {
  return {
    companyName: goal.companyName,
    positionOrTitle: goal.positionOrTitle ?? "",
    interviewDate: goal.interviewDate ?? "",
    memo: goal.memo ?? "",
  };
}

function getDDayInfo(interviewDate?: string): DDayInfo {
  const targetDate = parseLocalDate(interviewDate);

  if (!targetDate) {
    return {
      label: "미설정",
      message: "면접 날짜를 설정하면 남은 준비 기간을 계산합니다.",
      diffDays: null,
    };
  }

  const today = startOfLocalDay(new Date());
  const diffDays = Math.round((targetDate.getTime() - today.getTime()) / DAY_MS);

  if (diffDays === 0) {
    return {
      label: "D-Day",
      message: "오늘이 면접일입니다. 준비한 만큼 보여주세요.",
      diffDays,
    };
  }

  if (diffDays > 0) {
    return {
      label: `D-${diffDays}`,
      message: diffDays <= 7 ? "면접이 얼마 남지 않았습니다." : "목표까지 꾸준히 준비해 보세요.",
      diffDays,
    };
  }

  return {
    label: `D+${Math.abs(diffDays)}`,
    message: "면접이 종료된 목표입니다.",
    diffDays,
  };
}

function parseLocalDate(value?: string) {
  if (!value) return null;

  const [yearText, monthText, dayText] = value.split("-");
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);

  if (!year || !month || !day) return null;

  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }

  return date;
}

function startOfLocalDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function formatInterviewDate(value?: string) {
  const date = parseLocalDate(value);
  if (!date) return "";

  return `${date.getFullYear()}.${pad2(date.getMonth() + 1)}.${pad2(date.getDate())}`;
}

function pad2(value: number) {
  return String(value).padStart(2, "0");
}

function getDDayTone(diffDays: number | null) {
  if (diffDays === null) {
    return "bg-[#F3F4F6] text-black/55";
  }
  if (diffDays === 0) {
    return "bg-[#111827] text-white";
  }
  if (diffDays > 0 && diffDays <= 7) {
    return "bg-[#FFF3E0] text-[#C2410C]";
  }
  if (diffDays > 0) {
    return "bg-[#E9FFF5] text-[#00A86B]";
  }
  return "bg-[#F3F4F6] text-black/55";
}
