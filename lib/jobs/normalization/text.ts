const DEFAULT_MAX_TEXT_LENGTH = 12000;
const DEFAULT_MAX_ARRAY_ITEMS = 20;
const DEFAULT_MAX_ARRAY_ITEM_LENGTH = 800;

const HTML_ENTITY_MAP: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

export function normalizeText(value: unknown, maxLength = DEFAULT_MAX_TEXT_LENGTH) {
  const text =
    typeof value === "string"
      ? value
      : typeof value === "number" || typeof value === "boolean"
        ? String(value)
        : "";

  return text
    .replace(/\u0000/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, maxLength);
}

export function decodeHtmlEntities(value: string) {
  return value.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, entity) => {
    const key = String(entity);
    if (key.startsWith("#x") || key.startsWith("#X")) {
      const code = Number.parseInt(key.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (key.startsWith("#")) {
      const code = Number.parseInt(key.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return HTML_ENTITY_MAP[key.toLowerCase()] ?? match;
  });
}

export function stripHtml(value: unknown, maxLength = DEFAULT_MAX_TEXT_LENGTH) {
  const text = normalizeText(value, maxLength * 2)
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, " ")
    .replace(/<(header|footer|nav|aside|svg)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|section|article|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, " ");

  return normalizeText(decodeHtmlEntities(text), maxLength);
}

export function normalizeStringArray(
  value: unknown,
  options: {
    maxItems?: number;
    maxItemLength?: number;
  } = {}
) {
  const maxItems = options.maxItems ?? DEFAULT_MAX_ARRAY_ITEMS;
  const maxItemLength = options.maxItemLength ?? DEFAULT_MAX_ARRAY_ITEM_LENGTH;
  const rawItems = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  const seen = new Set<string>();
  const items: string[] = [];

  for (const item of rawItems) {
    const text = stripHtml(item, maxItemLength);
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(text);
    if (items.length >= maxItems) break;
  }

  return items;
}

export function splitTextList(value: unknown) {
  const text = stripHtml(value);
  if (!text) return [];

  return normalizeStringArray(
    text
      .split(/\n+|(?:^|\s)[\-*ㆍ•]\s+|[;；]/u)
      .map((item) => item.trim())
      .filter(Boolean)
  );
}

export function getHostnameLabel(value: string) {
  try {
    const hostname = new URL(value).hostname.toLowerCase();
    return hostname.startsWith("www.") ? hostname.slice(4) : hostname;
  } catch {
    return "";
  }
}

export function compactForHash(value: unknown) {
  return normalizeText(value, 2000).toLowerCase().replace(/\s+/g, " ");
}
