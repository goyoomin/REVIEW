import { facialObservationLines, type FacialObservationSummary } from "@/lib/nonverbal/facial-observation";

export default function FacialObservationDetails({ summary }: { summary: FacialObservationSummary | null }) {
  if (!summary) return null;
  return <section className="my-4 rounded-xl border border-[#DDE8E2] bg-[#F7FAF8] p-4" aria-label="실시간 시선과 표정 관측 결과">
    <h3 className="text-sm font-bold text-[#17251e]">실시간 시선·표정 관측</h3>
    <ul className="mt-2 space-y-2 text-xs leading-6 text-[#52615B]">
      {facialObservationLines(summary).map(line => <li key={line}>{line}</li>)}
    </ul>
    <p className="mt-2 text-xs leading-6 text-[#52615B]">눈 방향은 얼굴 움직임 모델의 추정이며 실제 카메라 응시를 확정하지 않습니다. 무표정·미소·깜빡임은 감점하지 않으며 감정이나 자신감을 판정하지 않습니다. 비율은 관측 가능한 표본 기준입니다.</p>
  </section>;
}
