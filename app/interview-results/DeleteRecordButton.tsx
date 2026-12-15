"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export default function DeleteRecordButton({
  recordId,
  batchId,
  itemCount = 1,
}: {
  recordId: string;
  batchId?: string;
  itemCount?: number;
}) {
  const router = useRouter();
  const [isDeleting, setIsDeleting] = useState(false);

  const handleDelete = async (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();

    if (isDeleting) return;

    const confirmed = window.confirm(
      itemCount > 1
        ? `이 결과지에 포함된 ${itemCount}개 질문 결과를 모두 삭제할까요?`
        : "이 면접 결과를 삭제할까요?"
    );
    if (!confirmed) return;

    try {
      setIsDeleting(true);

      const query = batchId ? `?batchId=${encodeURIComponent(batchId)}` : "";
      const response = await fetch(
        `/api/records/${encodeURIComponent(recordId)}${query}`,
        {
          method: "DELETE",
        }
      );
      const data = (await response.json().catch(() => null)) as
        | { ok?: boolean; message?: string; error?: string; deletionPending?: boolean }
        | null;

      if (!response.ok || !data?.ok) {
        throw new Error(data?.error || data?.message || "삭제에 실패했습니다.");
      }

      if (data.deletionPending) window.alert("삭제 요청을 저장했습니다. 남은 파일 정리는 자동으로 재시도합니다.");
      router.refresh();
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "삭제에 실패했습니다.");
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <button
      type="button"
      onClick={handleDelete}
      disabled={isDeleting}
      aria-label={isDeleting ? "면접 결과 삭제 중" : "면접 결과 삭제"}
      title={isDeleting ? "삭제 중..." : "삭제"}
      className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-transparent bg-transparent text-[#7F8B85] transition hover:border-[#F1D1CC] hover:bg-[#FFF7F5] hover:text-[#B42318] disabled:cursor-not-allowed disabled:opacity-60"
    >
      {isDeleting ? (
        <svg className="animate-spin" width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2" strokeOpacity="0.2" />
          <path d="M21 12A9 9 0 0 0 12 3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      ) : (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M5 7H19M9 7V4H15V7M8 10V18M12 10V18M16 10V18M7 7L8 21H16L17 7" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </button>
  );
}
