"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

type Props = {
  recordId: string;
  initialFileName: string;
  batchId?: string;
  applyToBatch?: boolean;
};

export default function RenameRecordButton({
  recordId,
  initialFileName,
  batchId,
  applyToBatch = false,
}: Props) {
  const router = useRouter();
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [nextFileName, setNextFileName] = useState(initialFileName);

  const trimmed = nextFileName.trim();
  const isUnchanged = trimmed === initialFileName.trim();

  const handleSave = async () => {
    if (!recordId || !trimmed || isUnchanged || isSaving) return;

    try {
      setIsSaving(true);

      const response = await fetch(`/api/records/${encodeURIComponent(recordId)}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          fileName: trimmed,
          batchId,
          applyToBatch,
        }),
      });

      const data = (await response.json().catch(() => null)) as
        | { ok?: boolean; message?: string }
        | null;

      if (!response.ok || !data?.ok) {
        throw new Error(data?.message || "파일명 저장에 실패했습니다.");
      }

      setIsEditing(false);
      router.refresh();
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "파일명 저장에 실패했습니다.");
    } finally {
      setIsSaving(false);
    }
  };

  if (!isEditing) {
    return (
      <button
        type="button"
        onClick={() => setIsEditing(true)}
        className="inline-flex shrink-0 self-start items-center justify-center rounded-[12px] border border-action-secondary bg-action-secondary px-4 py-2 font-sans text-[13px] font-semibold text-action-primary transition enabled:hover:bg-action-secondary/80"
      >
        파일명 수정
      </button>
    );
  }

  return (
    <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center">
      <input
        value={nextFileName}
        onChange={(event) => setNextFileName(event.target.value)}
        className="h-[40px] w-full min-w-0 rounded-[12px] border border-[#D0D5DD] bg-white px-3 font-sans text-[14px] font-medium text-[#111827] outline-none focus:border-[#00BC7C] sm:w-auto sm:min-w-[220px]"
        placeholder="파일명을 입력하세요"
      />
      <div className="grid grid-cols-2 gap-2 sm:flex">
        <button
          type="button"
          onClick={handleSave}
          disabled={isSaving || !trimmed || isUnchanged}
          className="inline-flex h-[40px] items-center justify-center rounded-[12px] bg-action-primary px-4 font-sans text-[13px] font-semibold text-action-text disabled:cursor-not-allowed disabled:opacity-60 enabled:hover:bg-action-hover"
        >
          {isSaving ? "저장 중..." : "저장"}
        </button>
        <button
          type="button"
          onClick={() => {
            setNextFileName(initialFileName);
            setIsEditing(false);
          }}
          disabled={isSaving}
          className="inline-flex h-[40px] items-center justify-center rounded-[12px] border border-action-secondary bg-action-secondary px-4 font-sans text-[13px] font-semibold text-action-primary disabled:cursor-not-allowed disabled:opacity-60 enabled:hover:bg-action-secondary/80"
        >
          취소
        </button>
      </div>
    </div>
  );
}
