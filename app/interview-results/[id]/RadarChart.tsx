"use client"

import { useMemo, useState } from "react"

type RadarItem = {
  key: string
  label: string
  value: number | null
}

export type RadarChartProps = {
  items: RadarItem[]
  reason?: string
  compact?: boolean
}

const SVG_SIZE = 520
const CENTER = SVG_SIZE / 2
const MAX_RADIUS = 156
const LABEL_RADIUS = 208
const GRID_LEVELS = 5

function polarPoint(radius: number, index: number, total: number) {
  const angle = -Math.PI / 2 + (2 * Math.PI * index) / total

  return {
    x: CENTER + radius * Math.cos(angle),
    y: CENTER + radius * Math.sin(angle),
  }
}

function toPoints(points: Array<{ x: number; y: number }>) {
  return points.map((point) => `${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(" ")
}

function clampScore(value: number | null) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(100, Math.max(0, value))
    : null
}

export default function RadarChart({ items, reason, compact = false }: RadarChartProps) {
  const [activeKey, setActiveKey] = useState<string | null>(null)

  const validItems = useMemo(
    () =>
      items
        .map((item) => ({
          ...item,
          value: clampScore(item.value),
        }))
        .filter((item): item is RadarItem & { value: number } => typeof item.value === "number"),
    [items]
  )

  const strongest = validItems.reduce<(RadarItem & { value: number }) | null>(
    (best, item) => (!best || item.value > best.value ? item : best),
    null
  )
  const weakest = validItems.reduce<(RadarItem & { value: number }) | null>(
    (lowest, item) => (!lowest || item.value < lowest.value ? item : lowest),
    null
  )

  if (validItems.length === 0) {
    return (
      <div className="rounded-[16px] border border-[#EEF3F0] bg-[#FAFCFB] px-4 py-5 text-[13px] leading-6 text-[#66746D]">
        세부 분석 데이터가 아직 준비되지 않았습니다.
      </div>
    )
  }

  if (validItems.length < 3) {
    return (
      <div className="space-y-4">
        <div className="space-y-3">
          {validItems.map((item) => (
            <div key={item.key}>
              <div className="flex items-center justify-between text-[12px] font-semibold text-[#52615B]">
                <span>{item.label}</span>
                <span className="text-[#17211D]">{Math.round(item.value)}점</span>
              </div>
              <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-[#ECF4F0]">
                <div
                  className="h-full rounded-full bg-[#00A96F]"
                  style={{ width: `${item.value}%` }}
                />
              </div>
            </div>
          ))}
        </div>

        {!compact && <SummaryGrid strongest={strongest} weakest={weakest} />}
      </div>
    )
  }

  const axisCount = validItems.length
  const gridPolygons = Array.from({ length: GRID_LEVELS }, (_, level) => {
    const radius = (MAX_RADIUS * (level + 1)) / GRID_LEVELS
    return toPoints(Array.from({ length: axisCount }, (_, index) => polarPoint(radius, index, axisCount)))
  })
  const axisLines = Array.from({ length: axisCount }, (_, index) => polarPoint(MAX_RADIUS, index, axisCount))
  const labelPositions = Array.from({ length: axisCount }, (_, index) =>
    polarPoint(LABEL_RADIUS, index, axisCount)
  )
  const valuePoints = validItems.map((item, index) =>
    polarPoint((MAX_RADIUS * item.value) / 100, index, axisCount)
  )
  const activeItem = validItems.find((item) => item.key === activeKey) ?? null
  const ariaLabel = `면접 역량 분석. ${validItems
    .map((item) => `${item.label} ${Math.round(item.value)}점`)
    .join(", ")}.`

  return (
    <div className="space-y-4">
      <div className="mx-auto w-full max-w-[560px]">
        <svg
          viewBox={compact ? `0 20 ${SVG_SIZE} 480` : `0 0 ${SVG_SIZE} ${SVG_SIZE}`}
          className="h-auto w-full"
          role="img"
          aria-label={ariaLabel}
        >
          {gridPolygons.map((points, index) => (
            <polygon
              key={`grid-${index}`}
              points={points}
              fill="none"
              stroke="#DDE8E3"
              strokeWidth="1"
              opacity={0.8}
            />
          ))}

          {axisLines.map((point, index) => (
            <line
              key={`axis-${index}`}
              x1={CENTER}
              y1={CENTER}
              x2={point.x}
              y2={point.y}
              stroke="#E2EAE6"
              strokeWidth="1"
            />
          ))}

          <polygon
            points={toPoints(valuePoints)}
            fill="rgba(0, 169, 111, 0.12)"
            stroke="#00A96F"
            strokeWidth="2"
          />

          {valuePoints.map((point, index) => {
            const item = validItems[index]

            return (
              <g key={item.key}>
                <circle
                  cx={point.x}
                  cy={point.y}
                  r="6"
                  fill="#00A96F"
                  tabIndex={0}
                  aria-label={`${item.label} ${Math.round(item.value)}점`}
                  onMouseEnter={() => setActiveKey(item.key)}
                  onMouseLeave={() => setActiveKey((current) => (current === item.key ? null : current))}
                  onFocus={() => setActiveKey(item.key)}
                  onBlur={() => setActiveKey((current) => (current === item.key ? null : current))}
                />
              </g>
            )
          })}

          {labelPositions.map((point, index) => {
            const item = validItems[index]
            const textAnchor =
              Math.abs(point.x - CENTER) < 8 ? "middle" : point.x > CENTER ? "start" : "end"

            return (
              <text
                key={`${item.key}-label`}
                x={point.x}
                y={point.y}
                textAnchor={compact ? "middle" : textAnchor}
                dominantBaseline="middle"
                fontSize={compact ? "19" : "17"}
                fontWeight="600"
                fill="#52615B"
              >
                {item.label}
                {compact ? <tspan x={point.x} dy="21" fontSize="17" fill="#047857">{Math.round(item.value)}점</tspan> : null}
              </text>
            )
          })}
        </svg>
      </div>

      {activeItem ? (
        <div className="mx-auto w-fit rounded-[8px] bg-[#17211D] px-[9px] py-[7px] text-center text-[12px] text-white shadow-[0_6px_18px_rgba(15,23,42,0.14)]">
          <div className="font-semibold">{activeItem.label}</div>
          <div className="mt-0.5">{Math.round(activeItem.value)}점</div>
        </div>
      ) : null}

      {!compact && <SummaryGrid strongest={strongest} weakest={weakest} />}

      {reason ? (
        <p className="text-[11px] leading-5 text-[#7B8983]">{reason}</p>
      ) : null}
    </div>
  )
}

function SummaryGrid({
  strongest,
  weakest,
}: {
  strongest: (RadarItem & { value: number }) | null
  weakest: (RadarItem & { value: number }) | null
}) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <SummaryItem
        label="강점"
        item={strongest}
        emptyText="강점을 확인할 데이터가 없습니다."
      />
      <SummaryItem
        label="우선 보완할 항목"
        item={weakest}
        emptyText="보완 항목을 확인할 데이터가 없습니다."
      />
    </div>
  )
}

function SummaryItem({
  label,
  item,
  emptyText,
}: {
  label: string
  item: (RadarItem & { value: number }) | null
  emptyText: string
}) {
  return (
    <div className="rounded-[12px] bg-[#F6FAF8] px-3 py-3">
      <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#74837C]">{label}</p>
      <p className="mt-1 text-[13px] font-semibold text-[#17211D]">
        {item ? `${item.label} ${Math.round(item.value)}점` : emptyText}
      </p>
    </div>
  )
}
