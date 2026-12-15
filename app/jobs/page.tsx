"use client";

import Link from "next/link";
import DashboardLayout from "../components/DashboardLayout";
import JobList from "./_components/JobList";
import PageHeader from "../components/PageHeader";

export default function JobsPage() {
  return (
    <DashboardLayout active="jobs">
      <div className="page-container page-container--compact">
        <PageHeader eyebrow="" title="채용 정보" description="관심 있는 공고를 찾고, 지원할 기업의 면접을 준비하세요." rightContent={
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/interview-prep/job-posting"
              className="ui-button ui-button--primary"
            >
              공고 기반 면접 준비
            </Link>
            <Link
              href="/record/upload"
              className="ui-button"
            >
              답변 업로드
            </Link>
          </div>
        } />

        <JobList />
      </div>
    </DashboardLayout>
  );
}
