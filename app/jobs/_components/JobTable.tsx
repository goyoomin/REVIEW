import Link from "next/link";
import type { ReactNode } from "react";

import type { JobPosting } from "../_lib/job-types";

export default function JobTable({ jobs }: { jobs: JobPosting[] }) {
  return (
    <>
      <div className="space-y-3 min-[1120px]:hidden">
        {jobs.map((job) => (
          <article
            key={`${job.provider}-${job.id}`}
            className="rounded-[16px] border border-[#E5E7EB] bg-white p-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[12px] font-bold text-[#00A36C]">
                  {job.organization || "회사/기관 정보 없음"}
                </p>
                {job.detailUrl ? (
                  <a
                    href={job.detailUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-1.5 block text-[15px] font-bold leading-6 text-[#111827] underline-offset-4 hover:text-[#00A36C] hover:underline"
                  >
                    {job.title}
                  </a>
                ) : (
                  <p className="mt-1.5 text-[15px] font-bold leading-6 text-[#111827]">
                    {job.title}
                  </p>
                )}
              </div>
              <span className="shrink-0 rounded-full bg-[#F0F8F4] px-2.5 py-1 text-[11px] font-bold text-[#39705D]">
                {job.employmentType || "고용 형태 미정"}
              </span>
            </div>

            <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-[#EEF0F2] pt-4 text-[12px]">
              <MobileDetail label="분야" value={job.category} />
              <MobileDetail
                label="경력"
                value={job.experienceLevel || job.recruitmentType}
              />
              <MobileDetail label="근무지" value={job.location} />
              <MobileDetail label="마감일" value={job.endDate || "-"} />
            </dl>

            <Link
              href={buildPrepHref(job)}
              className="ui-button mt-4 w-full"
            >
              면접 준비
            </Link>
          </article>
        ))}
      </div>

      <div className="hidden overflow-hidden rounded-[16px] border border-[#E5E7EB] bg-white min-[1120px]:block">
        <div className="w-full overflow-x-auto">
          <table className="w-full min-w-[960px] border-collapse text-left">
            <thead className="bg-[#F9FAFB] text-[12px] font-bold uppercase tracking-[0.04em] text-[#6B7280]">
              <tr>
                <Th>회사/기관</Th>
                <Th>공고명</Th>
                <Th>분야</Th>
                <Th>고용형태</Th>
                <Th>경력</Th>
                <Th>근무지</Th>
                <Th>마감일</Th>
                <Th>준비</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF0F2] text-[12px] text-[#374151]">
              {jobs.map((job) => (
                <tr key={`${job.provider}-${job.id}`} className="transition hover:bg-[#FCFDFC]">
                  <Td strong>{job.organization}</Td>
                  <td className="w-[28%] px-2 py-4 text-[15px] leading-6">
                    {job.detailUrl ? (
                      <a
                        href={job.detailUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="font-semibold text-[#111827] underline-offset-4 hover:text-[#00A36C] hover:underline"
                      >
                        {job.title}
                      </a>
                    ) : (
                      <span className="font-semibold text-[#111827]">{job.title}</span>
                    )}
                  </td>
                  <Td>{job.category}</Td>
                  <Td>{job.employmentType}</Td>
                  <Td>{job.experienceLevel || job.recruitmentType}</Td>
                  <Td>{job.location}</Td>
                  <Td nowrap>{job.endDate || "-"}</Td>
                  <Td nowrap isLast>
                    <Link
                      href={buildPrepHref(job)}
                      className="ui-button whitespace-nowrap"
                    >
                      면접 준비
                    </Link>
                  </Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

function MobileDetail({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[#8A9490]">{label}</dt>
      <dd className="mt-1 break-words font-semibold text-[#374151]">{value || "-"}</dd>
    </div>
  );
}

function buildPrepHref(job: JobPosting) {
  const params = new URLSearchParams();
  params.set("jobRef", `${job.source === "company" ? "company" : "public"}:${job.id}`);
  return `/interview-prep/job-posting?${params.toString()}`;
}

function Th({ children }: { children: ReactNode }) {
  return <th className="whitespace-nowrap px-2 py-3">{children}</th>;
}

function Td({
  children,
  strong = false,
  nowrap = false,
  isLast = false,
}: {
  children: ReactNode;
  strong?: boolean;
  nowrap?: boolean;
  isLast?: boolean;
}) {
  return (
    <td
      className={[
        "max-w-[150px] break-words px-2 py-4",
        nowrap ? "whitespace-nowrap" : "whitespace-normal",
        strong ? "font-semibold text-[#111827]" : "",
        isLast ? "pr-2" : "",
      ].join(" ")}
    >
      {children || "-"}
    </td>
  );
}
