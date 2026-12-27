// Strict XSS escaping, URL validation, and safe inline JSON serialization.
// Every rendered string and attribute in @itonami/series-app/digital-twin-views passes through here.

const HTML_ESCAPE_MAP: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

const ATTR_ESCAPE_MAP: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
  "`": "&#96;",
};

const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;

/** Escape arbitrary values for safe insertion inside HTML or SVG element text content. */
export function escapeHtml(value: unknown): string {
  const str = value === null || value === undefined ? "" : String(value);
  return str.replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

/** Escape arbitrary values for safe insertion inside quoted HTML or SVG attribute values. */
export function escapeAttr(value: unknown): string {
  const str = value === null || value === undefined ? "" : String(value);
  return str.replace(/[&<>"'`]/g, (ch) => ATTR_ESCAPE_MAP[ch] ?? ch);
}

/**
 * Validate a candidate href against a strict allowlist:
 * - "#" fragment references
 * - "/" same-origin relative paths (blocks "//" protocol-relative URLs)
 * - "https://" URLs without embedded credentials
 *
 * Rejects javascript:, data:, vbscript:, http:, file:, blob:, bare strings,
 * and any ASCII control characters.
 */
export function safeHref(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (CONTROL_CHAR_PATTERN.test(raw)) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith("#")) {
    return trimmed;
  }

  if (trimmed.startsWith("/")) {
    if (trimmed.startsWith("//")) return null;
    return trimmed;
  }

  if (!/^https:\/\//i.test(trimmed)) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") return null;
  if (parsed.username !== "" || parsed.password !== "") return null;
  return parsed.href;
}

/**
 * Serialize a value as JSON safe for embedding inside <script type="application/json">.
 * Escapes angle brackets, ampersands, and JS line/paragraph separators so closing script
 * tags cannot break out of the container.
 */
export function serializeSafeJsonForScript(value: unknown): string {
  const json = JSON.stringify(value);
  if (json === undefined) return "null";
  return json
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/** Normalize an arbitrary identifier fragment into a safe ASCII DOM id token. */
export function safeDomId(raw: string, fallback = "dt"): string {
  const cleaned = raw.trim().replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return cleaned || fallback;
}
