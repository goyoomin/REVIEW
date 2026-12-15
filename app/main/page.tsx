"use client";

import DirectionIcon from "../components/DirectionIcon";

import Link from "next/link";
import { useSession } from "next-auth/react";
import { useEffect, useMemo, useState } from "react";
import DashboardLayout from "../components/DashboardLayout";
import InterviewGoalCard from "./_components/InterviewGoalCard";
import ProgressPanel from "./_components/ProgressPanel";
import { dashboardStats, formatPracticeDuration, nextPracticeFocus, type RecordApiItem } from "./_lib/dashboard";
import { dashboardRecordTitle } from "./_lib/record-presentation";
import { progressDate, recordHref, recordTime, resolveProgressScore } from "./_lib/progress";
import { accountDisplayName } from "@/lib/auth/internal-account-email";
import styles from "./home.module.css";

export default function Page() {
  const { data: session } = useSession();
  const [records, setRecords] = useState<RecordApiItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [selectedRecord, setSelectedRecord] = useState<RecordApiItem | null>(null);
  const [totals, setTotals] = useState<{ totalSeconds: number; weeklySeconds: number; totalCount: number; scoreDelta: number | null } | null>(null);
  const userName = accountDisplayName(session?.user?.name, session?.user?.email);

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      setLoading(true);
      setLoadError(false);
      try {
        const [response, statsResponse] = await Promise.all([
          fetch("/api/records?scope=dashboard", { cache: "no-store", signal: controller.signal }),
          fetch("/api/dashboard/stats", { cache: "no-store", signal: controller.signal }),
        ]);
        if (!response.ok || !statsResponse.ok) throw new Error("기록 조회 실패");
        const data = await response.json() as RecordApiItem[];
        if (!Array.isArray(data)) throw new Error("기록 형식 오류");
        const summary = await statsResponse.json();
        if (!controller.signal.aborted) {
          setRecords([...data].sort((a, b) => recordTime(b) - recordTime(a)));
          setTotals(summary);
        }
      } catch {
        if (!controller.signal.aborted) setLoadError(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    void load();
    return () => controller.abort();
  }, [retryCount]);

  const stats = useMemo(() => ({ ...dashboardStats(records), scoreDelta: totals?.scoreDelta ?? null }), [records, totals]);
  const focus = nextPracticeFocus(selectedRecord);

  return (
    <DashboardLayout active="main">
      <div className={`page-container page-container--dashboard ${styles.home}`}>
        <header className={styles.header}>
          <div>
            <h1>안녕하세요, {userName}님</h1>
            <p className={styles.description}>면접의 흐름을 확인하고, 다음 연습을 준비하세요.</p>
          </div>
          <div className={styles.actions}>
            <Link href="/record/live" className={styles.secondaryButton}>실전 면접 시작</Link>
            <Link href="/record/upload" className={styles.primaryButton}>녹음 업로드로 분석하기 <DirectionIcon /></Link>
          </div>
        </header>

        <section className={styles.stats} aria-label="면접 핵심 지표" aria-busy={loading}>
          <div>
            <h2>평균 점수 <span>{loading ? "집계 확인 중" : loadError ? "집계 확인 필요" : `최근 ${stats.recentCount}개 기록 중 저장 점수 ${stats.measuredCount}회 기준`}</span></h2>
            <p className={styles.statValue}>{loading || loadError ? "—" : stats.avgScore === null ? "분석 전" : <>{stats.avgScore}<small>점</small></>}</p>
            <p className={stats.scoreDelta !== null && stats.scoreDelta < 0 ? styles.negative : styles.muted}>
              {loading ? "점수 기록을 확인하고 있습니다" : loadError ? "기록을 불러오지 못했습니다" : stats.scoreDelta === null ? "평균 변화 비교에는 측정 기록 6회가 필요합니다" : `직전 측정 3회 대비 최근 측정 3회 평균 ${stats.scoreDelta > 0 ? "+" : ""}${stats.scoreDelta}점`}
            </p>
          </div>
          <div>
            <h2>누적 연습 시간 <span>종합점수가 있는 기록의 분석 길이 합계</span></h2>
            <p className={styles.statValue}>{loading || loadError ? "—" : formatPracticeDuration(totals?.totalSeconds ?? 0)}</p>
            <p className={styles.muted}>{loading ? "시간 확인 중" : loadError ? "기록 확인 필요" : `최근 7일 ${formatPracticeDuration(totals?.weeklySeconds ?? 0)}`}</p>
            <p className={styles.statNote}>기록별 발화·영상 분석 길이 중 긴 값 기준</p>
          </div>
          <div>
            <h2>보완 필요 <span>{loading ? "피드백 확인 중" : `최근 ${stats.recentCount}회 피드백`}</span></h2>
            <p className={styles.improvementValue}>{loading ? "분석 확인 중" : loadError ? "기록 확인 필요" : stats.needImprove.label}</p>
            <p className={styles.muted}>{loading ? "저장된 분석 결과를 확인하고 있습니다." : loadError ? <button type="button" onClick={() => setRetryCount((count) => count + 1)}>다시 시도</button> : stats.needImprove.detail}</p>
            {!loading && !loadError && stats.needImprove.recordId ? <Link className={styles.inlineLink} href={recordHref({ _id: stats.needImprove.recordId })}>해당 면접 피드백 보기 <DirectionIcon /></Link> : null}
          </div>
        </section>

        <ProgressPanel records={records} loading={loading} error={loadError} onSelectedRecordChange={setSelectedRecord} />
        {totals && totals.totalCount > records.length ? <p className={styles.muted}>그래프는 최근 {records.length}회 기록을 표시합니다. 누적 연습 시간은 전체 {totals.totalCount}회 기준이며, 이전 결과는 <Link href="/interview-results">면접 기록</Link>에서 확인할 수 있습니다.</p> : null}

        <div className={styles.supportGrid}>
          <section className={styles.competencies} aria-labelledby="competency-title">
            <p className={styles.eyebrow}>COMPETENCIES</p>
            <h2 id="competency-title">역량 분석 요약</h2>
            <p className={styles.muted}>최근 {stats.recentCount}회 중 측정된 역량별 평균 · 100점 만점</p>
            {loading ? <p className={styles.emptySupport}>역량을 불러오는 중입니다.</p>
              : loadError ? <p className={styles.emptySupport}>역량 기록을 불러오지 못했습니다.</p>
              : stats.competencies.length === 0 ? <p className={styles.emptySupport}>답변 분석이 완료되면 저장된 역량 점수를 표시합니다.</p>
              : <ul className={styles.competencyList}>{stats.competencies.map((item) => (
                <li key={item.label}>
                  <div><span>{item.label}</span><strong>{item.score}점</strong></div>
                  <div className={styles.competencyTrack}><span style={{ width: `${item.score}%` }} /></div>
                </li>
              ))}</ul>}
            <div className={styles.practiceFocus}>
              <h3>다음 연습에서 집중할 역량</h3>
              {loading ? <p className={styles.muted}>분석 결과를 확인하고 있습니다.</p>
                : loadError ? <p className={styles.muted}>기록을 불러온 후 확인할 수 있습니다.</p>
                : focus && selectedRecord ? <>
                  <p className={styles.focusValue}>{focus.label} <strong>· {focus.score}점</strong></p>
                  <p className={styles.muted}>그래프에서 선택한 면접의 최저 역량 · {progressDate(selectedRecord.createdAt, true)}</p>
                  {focus.feedback ? <p className={styles.focusFeedback}>{focus.feedback}</p> : null}
                  <Link className={styles.inlineLink} href={recordHref(selectedRecord)}>선택한 면접 분석 보기 <DirectionIcon /></Link>
                </> : <p className={styles.muted}>선택한 면접의 역량 분석이 완료되면 집중할 항목을 확인할 수 있습니다.</p>}
            </div>
          </section>

          <section className={styles.recent} aria-labelledby="recent-title">
            <div className={styles.sectionHeading}>
              <div><p className={styles.eyebrow}>HISTORY</p><h2 id="recent-title">최근 기록</h2></div>
              <Link href="/interview-results">전체 보기 <DirectionIcon /></Link>
            </div>
            {loading ? <p className={styles.emptySupport}>기록을 불러오는 중입니다.</p>
              : loadError ? <p className={styles.emptySupport}>기록을 불러오지 못했습니다.</p>
              : records.length === 0 ? <p className={styles.emptySupport}>첫 면접을 완료하면 기록이 여기에 표시됩니다.</p>
              : <ul className={styles.recentList}>{records.slice(0, 6).map((record, index) => {
                const score = resolveProgressScore(record, "overall");
                return <li key={record._id ?? index}><Link href={recordHref(record)}>
                  <div><strong title={record.fileName || undefined}>{dashboardRecordTitle(record)}</strong><span>{progressDate(record.createdAt)}</span></div>
                  <span className={styles.recordScore}>{score === null ? "미측정" : `${score}점`} <DirectionIcon /></span>
                </Link></li>;
              })}</ul>}
          </section>
        </div>
        <div className={styles.goal}><InterviewGoalCard /></div>
      </div>
    </DashboardLayout>
  );
}
