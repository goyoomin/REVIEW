"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { RecordApiItem } from "../_lib/dashboard";
import { dashboardRecordTitle, recordInterviewType } from "../_lib/record-presentation";
import { metricLabels, progressDate, progressRecords, progressTitle, recordHref, resolveProgressScore, type ProgressRecord, type ScoreMetric } from "../_lib/progress";
import styles from "../home.module.css";

export default function ProgressPanel({ records, loading, error, onSelectedRecordChange }: { records: RecordApiItem[]; loading: boolean; error: boolean; onSelectedRecordChange?: (record: RecordApiItem | null) => void }) {
  const [range, setRange] = useState<"recent" | "all">("recent");
  const [metric, setMetric] = useState<ScoreMetric>("overall");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const visible = progressRecords(records, range);
  const keyFor = (record: ProgressRecord, index: number) => record._id ?? `record-${index}`;
  const foundIndex = visible.findIndex((record, index) => keyFor(record, index) === selectedKey);
  const selectedIndex = foundIndex < 0 ? visible.length - 1 : foundIndex;
  const selected = visible[selectedIndex];
  const selectedScore = selected ? resolveProgressScore(selected, metric) : null;
  const overallScore = selected ? resolveProgressScore(selected, "overall") : null;
  const hoveredIndex = visible.findIndex((record, index) => keyFor(record, index) === hoveredKey);
  const points = visible.map((record, index) => ({
    x: visible.length === 1 ? 500 : 16 + (index / (visible.length - 1)) * 968,
    value: resolveProgressScore(record, metric),
  }));
  const measured = points.filter((point) => point.value !== null).length;
  const selectIndex = (index: number) => setSelectedKey(keyFor(visible[index], index));
  useEffect(() => {
    onSelectedRecordChange?.(!loading && !error ? selected ?? null : null);
  }, [selected, loading, error, onSelectedRecordChange]);

  return (
    <section className={styles.progress} aria-labelledby="progress-title" aria-busy={loading}>
      <div className={styles.sectionHeading}>
        <div>
          <p className={styles.eyebrow}>PROGRESS</p>
          <h2 id="progress-title">{progressTitle(visible, metric)}</h2>
        </div>
        <div className={styles.segmented} role="group" aria-label="면접 기록 범위">
          {([ ["recent", "최근 6회"], ["all", "최근 100회"] ] as const).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={range === value} onClick={() => setRange(value)}>{label}</button>
          ))}
        </div>
      </div>
      <div className={styles.chartToolbar}>
        <div className={styles.metrics} role="group" aria-label="점수 지표">
          {(Object.keys(metricLabels) as ScoreMetric[]).map((value) => (
            <button key={value} type="button" aria-pressed={metric === value} onClick={() => setMetric(value)}>{metricLabels[value]}</button>
          ))}
        </div>
        <p>면접별 점수 변화. 모든 항목은 100점 만점입니다.</p>
      </div>

      {loading ? <div className={styles.chartEmpty} role="status">면접 기록을 불러오는 중입니다.</div>
        : error ? <div className={styles.chartEmpty} role="alert">기록을 불러오지 못했습니다. 페이지를 새로고침해 주세요.</div>
        : visible.length === 0 ? <div className={styles.chartEmpty}>
          <h3>첫 면접 기록을 만들어 보세요</h3>
          <p>면접을 완료하면 이곳에서 점수 변화를 확인할 수 있습니다.</p>
          <Link className={styles.primaryButton} href="/record/upload">녹음 업로드로 면접 분석하기 →</Link>
        </div> : <>
          <div className={styles.chart}>
            <div className={styles.yAxis} aria-hidden="true">{[100, 75, 50, 25, 0].map((tick) => <span key={tick}>{tick}</span>)}</div>
            <div className={styles.plot}>
              <svg viewBox="0 0 1000 240" preserveAspectRatio="none" role="img" aria-label={`${metricLabels[metric]} 점수 추이, ${visible.length}회 중 ${measured}회 측정. 아래 면접 선택에서 각 기록을 확인하세요.`}
                onPointerDown={(event) => {
                  const bounds = event.currentTarget.getBoundingClientRect();
                  const x = (event.clientX - bounds.left) / bounds.width * 1000;
                  const nearest = points.reduce((best, point, index) => Math.abs(point.x - x) < Math.abs(points[best].x - x) ? index : best, 0);
                  selectIndex(nearest);
                }}>
                <title>{metricLabels[metric]} 점수 추이 (0~100점)</title>
                {[100, 75, 50, 25, 0].map((tick) => <line key={tick} x1="0" x2="1000" y1={12 + (100 - tick) * 2.16} y2={12 + (100 - tick) * 2.16} className={styles.gridLine} />)}
                {points.map((point, index) => {
                  const previous = points[index - 1];
                  if (point.value === null || !previous || previous.value === null) return null;
                  return <line key={index} x1={previous.x} y1={12 + (100 - previous.value) * 2.16} x2={point.x} y2={12 + (100 - point.value) * 2.16} className={styles.trendLine} />;
                })}
                {points[selectedIndex] && <line x1={points[selectedIndex].x} x2={points[selectedIndex].x} y1="12" y2="228" className={styles.selectionLine} />}
              </svg>
              {points.map((point, index) => point.value === null ? null : <button
                key={index} type="button" className={styles.chartPoint}
                style={{ left: `${point.x / 10}%`, top: `${(12 + (100 - point.value) * 2.16) / 240 * 100}%` }}
                aria-label={`${progressDate(visible[index].createdAt)} · ${dashboardRecordTitle(visible[index])} · ${metricLabels[metric]} ${point.value}점${index === points.length - 1 ? " · 최신" : ""}`}
                aria-describedby={index === hoveredIndex ? "progress-tooltip" : undefined}
                aria-pressed={index === selectedIndex} data-latest={index === points.length - 1}
                onClick={() => selectIndex(index)}
                onFocus={() => setHoveredKey(keyFor(visible[index], index))}
                onBlur={() => setHoveredKey(null)}
                onKeyDown={(event) => { if (event.key === "Escape") setHoveredKey(null); }}
                onPointerEnter={(event) => { if (event.pointerType === "mouse") setHoveredKey(keyFor(visible[index], index)); }}
                onPointerLeave={() => setHoveredKey(null)}
              />)}
              {hoveredIndex >= 0 && points[hoveredIndex]?.value !== null && <div id="progress-tooltip" role="tooltip" className={styles.chartTooltip}
                style={{ left: `${Math.max(22, Math.min(78, points[hoveredIndex].x / 10))}%`, top: `${(12 + (100 - points[hoveredIndex].value!) * 2.16) / 240 * 100}%` }}>
                <span>{progressDate(visible[hoveredIndex].createdAt)}</span>
                {recordInterviewType(visible[hoveredIndex]) ? <span>{recordInterviewType(visible[hoveredIndex])}</span> : null}
                <strong>{metricLabels[metric]} {points[hoveredIndex].value}점</strong>
              </div>}
              {measured === 0 && <p className={styles.noMeasurements}>이 범위에 {metricLabels[metric]} 점수가 없습니다.</p>}
            </div>
            <div className={styles.xAxis} aria-hidden="true"><span>{progressDate(visible[0].createdAt, true)}</span>{visible.length > 1 && <span>{progressDate(visible.at(-1)?.createdAt, true)} · 최신</span>}</div>
          </div>
          <div className={styles.chartNote}><span>{visible.length}회 중 {measured}회 측정 · 오래된 순</span><span>그래프를 클릭하거나 터치해 기록을 선택하세요.</span></div>
          <div className={styles.selectedRecord}>
            <div className={styles.recordPicker}>
              <label htmlFor="progress-record">면접 선택</label>
              <select id="progress-record" value={selectedIndex} onChange={(event) => selectIndex(Number(event.target.value))}>
                {visible.map((record, index) => <option key={keyFor(record, index)} value={index}>{index + 1}. {progressDate(record.createdAt)} · {dashboardRecordTitle(record)}{index === visible.length - 1 ? " (최신)" : ""}</option>)}
              </select>
            </div>
            <div className={styles.selectionSummary} aria-live="polite" aria-atomic="true">
              <div><p className={styles.selectedDate}>{progressDate(selected.createdAt)}</p><span>종합 <strong>{overallScore === null ? "미측정" : `${overallScore}점`}</strong></span>
                {metric !== "overall" ? <span className={styles.selectedMetric}>{metricLabels[metric]} {selectedScore === null ? "미측정" : `${selectedScore}점`}</span> : null}</div>
              <Link href={recordHref(selected)}>결과 상세 보기 →</Link>
            </div>
          </div>
          {(measured < visible.length || metric !== "overall") && <p className={styles.measurementNote}>{metric !== "overall" ? `저장된 ${metricLabels[metric]} 영역 점수만 표시합니다. ` : ""}점수가 제공되지 않은 기록은 미측정으로 표시하며, 결측 구간은 연결하지 않습니다.</p>}
        </>}
    </section>
  );
}
