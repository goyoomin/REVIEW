import type { JobPosting } from "@/app/jobs/_lib/job-types";

export function formatNormalizedJobPosting(job: JobPosting) {
  const sections = [
    `회사/기관: ${job.organization}`,
    `공고명: ${job.title}`,
    `직무/분야: ${job.category}`,
    `고용형태: ${job.employmentType}`,
    `채용/경력: ${job.experienceLevel || job.recruitmentType}`,
    `근무지: ${job.location}`,
    `등록일: ${job.startDate}`,
    `마감일: ${job.endDate}`,
    `상세 URL: ${job.detailUrl ?? job.applicationUrl ?? ""}`,
    "",
    "주요 업무",
    ...(job.responsibilities ?? []),
    "",
    "자격 요건",
    ...(job.requirements ?? []),
    "",
    "우대 사항",
    ...(job.preferredQualifications ?? []),
    "",
    `기술 키워드: ${(job.skills ?? []).join(", ")}`,
    "",
    "공고 원문",
    job.descriptionText ?? "",
  ];

  return sections.filter((section) => section.trim()).join("\n");
}
