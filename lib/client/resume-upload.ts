type ResumeUploadInput = {
  file: File;
  uploadUrl: string;
  headers?: Record<string, string>;
  serverUploadMaxFileSizeBytes?: number;
  onServerUpload?: () => void;
};

// A direct upload still needs the completion API. A server upload saves and
// validates the metadata itself, so return its response instead of completing twice.
export async function uploadResumeWithFallback(input: ResumeUploadInput): Promise<Response | null> {
  let response: Response;
  try {
    response = await fetch(input.uploadUrl, {
      method: "PUT",
      headers: input.headers,
      body: input.file,
    });
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    const limit = input.serverUploadMaxFileSizeBytes;
    if (!limit || input.file.size > limit) {
      throw new Error("파일 저장소에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.");
    }

    input.onServerUpload?.();
    const form = new FormData();
    form.set("file", input.file);
    try {
      return await fetch("/api/users/resume", { method: "POST", body: form });
    } catch {
      throw new Error("이력서 업로드 중 서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.");
    }
  }

  if (!response.ok) {
    throw new Error("저장소 업로드에 실패했습니다. 다시 시도해 주세요.");
  }
  return null;
}
