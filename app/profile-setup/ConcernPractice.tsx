"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { savedPracticeConcerns, type PracticeConcern } from "@/lib/concern-practice";
import styles from "./profile.module.css";

export default function ConcernPractice({ concerns, ready }: { concerns: string[]; ready: boolean }) {
  const items = savedPracticeConcerns(concerns);
  const enabled = ready && items.length > 0;
  const [links, setLinks] = useState<Partial<Record<PracticeConcern, string | null>>>({});
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    async function load() {
      setState("loading");
      try {
        const response = await fetch("/api/practice/links", { cache: "no-store", signal: controller.signal });
        const data = await response.json();
        if (!response.ok || !data.ok || !data.links) throw new Error("records unavailable");
        if (!controller.signal.aborted) { setLinks(data.links); setState("ready"); }
      } catch {
        if (!controller.signal.aborted) setState("error");
      }
    }
    void load();
    return () => controller.abort();
  }, [enabled, attempt]);

  const hasAnalysis = Object.values(links).some(Boolean);
  return <section className={styles.practice} aria-labelledby="practice-title">
    <h2 id="practice-title" className={styles.sectionTitle}>나의 맞춤 면접 연습</h2>
    <p className={styles.note}>설정한 고민을 바탕으로 다음 연습에서 집중할 부분을 확인하세요.</p>
    {!ready ? <p className={styles.note}>프로필을 불러온 뒤 저장된 고민을 확인할 수 있습니다.</p>
      : items.length === 0 ? <div className={styles.practiceEmpty}>
        <p>현재 설정한 고민이 없습니다.</p>
        <p className={styles.note}>면접 준비 설정에서 개선하고 싶은 부분을 선택하면 관련 연습 방향을 확인할 수 있습니다.</p>
        <button type="button" className={styles.textButton} onClick={() => {
          const heading = document.getElementById("concerns-title");
          heading?.scrollIntoView({ behavior: "smooth", block: "center" });
          heading?.focus({ preventScroll: true });
        }}>고민 설정하기</button>
      </div> : <>
        <p className={styles.selectionNote}>마지막으로 저장한 고민 기준입니다. 과거 면접 결과는 분석 당시 설정을 유지합니다.</p>
        <ul className={styles.practiceList}>
          {items.map(item => {
            const href = state === "ready" ? links[item.code] ?? null : null;
            return <li key={item.code}>
              <h3>{item.label}</h3><p className={styles.note}>{item.direction}</p>
              {item.code === "confidence" ? <p className={styles.statNote}>관련 지표는 전달 방식을 살펴보기 위한 참고 정보이며 자신감을 측정하는 점수가 아닙니다.</p> : null}
              {href ? <Link href={href} className={styles.textButton} prefetch={false}>{item.linkLabel} →</Link>
                : state === "ready" && hasAnalysis ? <p className={styles.statNote}>아직 확인할 수 있는 분석 결과가 없습니다.</p> : null}
            </li>;
          })}
        </ul>
        {state === "loading" ? <p className={styles.note} role="status">분석 기록을 불러오고 있습니다.</p> : null}
        {state === "error" ? <div><p className={styles.error} role="alert">분석 기록을 불러오지 못했습니다.</p><button type="button" className={styles.textButton} onClick={() => setAttempt(value => value + 1)}>분석 기록 다시 불러오기</button></div> : null}
        {state === "ready" && !hasAnalysis ? <p className={styles.note}>고민별 연습에 연결할 분석 결과가 아직 없습니다. 면접 분석을 완료한 뒤 다시 확인해 보세요.</p> : null}
      </>}
    {ready ? <div className={styles.practiceActions}><Link href="/record/live" className={styles.primary} prefetch={false}>면접 연습 시작하기</Link></div> : null}
  </section>;
}
