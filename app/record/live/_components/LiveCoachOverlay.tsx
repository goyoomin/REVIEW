import type { LiveCoachState } from "@/lib/nonverbal/live-coach";
import { EYE_DIRECTION_LABELS, EXPRESSION_LABELS } from "@/lib/nonverbal/facial-observation";

const TONE_STYLES = {
  idle: {
    frame: "border-white/20",
    badge: "border-white/20 bg-black/45 text-white",
  },
  good: {
    frame: "border-[#23D18B]",
    badge: "border-[#91E8C5] bg-[#EFFFF7]/95 text-[#126342]",
  },
  caution: {
    frame: "border-[#F5B942]",
    badge: "border-[#F6D88A] bg-[#FFF8E7]/95 text-[#875D00]",
  },
  warning: {
    frame: "border-[#F06464]",
    badge: "border-[#F3AAAA] bg-[#FFF0F0]/95 text-[#A32626]",
  },
  unknown: {
    frame: "border-white/35",
    badge: "border-white/25 bg-black/55 text-white",
  },
} as const;

type Props = {
  state: LiveCoachState;
  error?: string;
};

export default function LiveCoachOverlay({ state, error = "" }: Props) {
  const tone = error ? "unknown" : state.tone;
  const styles = TONE_STYLES[tone];
  const confidence = Math.round(state.confidence * 100);
  const display = !error ? state.metrics?.facialDisplay : null;

  return (
    <>
      {state.metrics ? <div className="pointer-events-none absolute left-2 right-2 top-10 z-20 flex flex-wrap gap-1.5 text-[10px] sm:left-4 sm:right-4 sm:top-14 sm:text-[12px]" aria-label="실시간 시선과 표정 관측">
        <span className="rounded-lg border border-white/20 bg-black/65 px-2 py-1 text-white">눈 방향 · {error ? "분석 중지" : EYE_DIRECTION_LABELS[display?.eyeDirection ?? "unknown"]}</span>
        <span className="rounded-lg border border-white/20 bg-black/65 px-2 py-1 text-white">표정 · {error ? "분석 중지" : EXPRESSION_LABELS[display?.expression ?? "unknown"]}</span>
      </div> : null}
      <div
        className={`pointer-events-none absolute inset-0 z-10 rounded-[18px] border-[3px] transition-colors duration-150 sm:rounded-[24px] ${styles.frame}`}
      />
      {tone !== "good" ? (
        <div
          className={`pointer-events-none absolute bottom-2 left-2 right-2 z-20 flex items-center gap-2 rounded-[12px] border px-3 py-2 shadow-lg backdrop-blur-md transition-colors duration-150 sm:bottom-4 sm:left-4 sm:right-auto sm:max-w-[430px] sm:gap-3 sm:rounded-[14px] sm:px-4 sm:py-3 ${styles.badge}`}
          aria-live="polite"
        >
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-current/15 bg-white/35 text-[15px] sm:h-9 sm:w-9 sm:text-[19px]">
            {error ? "!" : state.emoji}
          </span>
          <span className="min-w-0">
            <span className="block text-[11px] font-bold sm:text-[13px]">{error ? "코칭 일시 중지" : state.label}</span>
            <span className="mt-0.5 block text-[10px] leading-4 opacity-80 sm:text-[12px] sm:leading-5">
              {error || state.message}
              {!error && confidence > 0 && state.key !== "eye_direction" && state.key !== "expression" ? ` · 신뢰도 ${confidence}%` : ""}
            </span>
          </span>
        </div>
      ) : null}
    </>
  );
}
