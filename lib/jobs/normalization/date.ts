const KOREAN_DATE_PATTERN =
  /(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일?(?:\s+(\d{1,2}):(\d{2}))?/;
const SEPARATED_DATE_PATTERN =
  /^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/;
const COMPACT_DATE_PATTERN = /^(\d{4})(\d{2})(\d{2})$/;

function createUtcDate(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0
) {
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return undefined;
  }
  return date;
}

export function parseJobDate(value: unknown): Date | undefined {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? undefined : value;
  }

  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return undefined;

  const iso = new Date(text);
  if (!Number.isNaN(iso.getTime()) && /^\d{4}-\d{2}-\d{2}/.test(text)) {
    return iso;
  }

  const compact = text.replace(/[^\d]/g, "");
  const compactMatch = compact.match(COMPACT_DATE_PATTERN);
  if (compactMatch) {
    return createUtcDate(
      Number(compactMatch[1]),
      Number(compactMatch[2]),
      Number(compactMatch[3])
    );
  }

  const koreanMatch = text.match(KOREAN_DATE_PATTERN);
  if (koreanMatch) {
    return createUtcDate(
      Number(koreanMatch[1]),
      Number(koreanMatch[2]),
      Number(koreanMatch[3]),
      Number(koreanMatch[4] ?? 0),
      Number(koreanMatch[5] ?? 0)
    );
  }

  const separatedMatch = text.match(SEPARATED_DATE_PATTERN);
  if (separatedMatch) {
    return createUtcDate(
      Number(separatedMatch[1]),
      Number(separatedMatch[2]),
      Number(separatedMatch[3]),
      Number(separatedMatch[4] ?? 0),
      Number(separatedMatch[5] ?? 0),
      Number(separatedMatch[6] ?? 0)
    );
  }

  return undefined;
}

export function serializeDate(value: unknown) {
  const date = parseJobDate(value);
  return date ? date.toISOString() : "";
}

export function inferJobStatus(deadline?: Date) {
  if (!deadline) return "UNKNOWN" as const;

  const endOfDay = new Date(deadline);
  endOfDay.setUTCHours(23, 59, 59, 999);
  return endOfDay.getTime() >= Date.now() ? ("ACTIVE" as const) : ("EXPIRED" as const);
}
