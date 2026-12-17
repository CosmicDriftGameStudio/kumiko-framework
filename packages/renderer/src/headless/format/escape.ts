export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Superset of escapeHtml for attribute contexts: additionally escapes ' so
// single-quoted attributes cannot be broken out of.
export function escapeHtmlAttr(s: string): string {
  return escapeHtml(s).replace(/'/g, "&#39;");
}

// Shared API for app repos (publicstatus badge-SVG renders XML by hand) —
// no in-repo consumer yet, deliberately exported for cross-repo dedup.
export function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

// Strips ASCII control chars + space (codepoints 0x00-0x20 and 0x7f) — the
// same characters browsers strip before scheme detection. `.trim()` alone
// only removes leading/trailing whitespace, so a scheme like
// "java\tscript:" (tab embedded mid-scheme) survives to isSafeHref's regex
// check below, breaks its character class before the ":", falls through to
// `return true`, and the browser then normalizes it back to "javascript:"
// and executes it. Written as a char-code filter rather than a regex range
// to avoid embedding literal control characters in source.
export function stripControlChars(value: string): string {
  let result = "";
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (code > 0x20 && code !== 0x7f) result += ch;
  }
  return result;
}

// http(s)/mailto/tel or scheme-less (relative/anchor) allowed; javascript:,
// data:, vbscript:, etc. rejected. Shared between renderer/web's Link
// primitive and page-render's server-side markdown renderer (both take
// untrusted tenant-authored hrefs) — no sanitizer dependency needed for a
// four-line regex check.
// Browsers decode HTML character references (&colon;, &#58;, &#x3a;, &Tab;,
// &#9;, ...) while parsing the href attribute, before the URL parser ever
// sees the value — so "javascript&colon;alert(1)" and "java&Tab;script:"
// both normalize to an executable javascript: URL at click time even though
// neither contains a literal ":" for the regex below to catch. Decode
// (not delete) so the scheme check sees what the browser will execute —
// deleting "&colon;" would leave no colon at all, which reads as a safe
// scheme-less href, exactly backwards.
const NAMED_HTML_ENTITY_CHARS: Record<string, string> = {
  colon: ":",
  tab: "\t",
  newline: "\n",
  semi: ";",
  amp: "&",
};

function decodeHtmlEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z][a-z0-9]*);/gi, (match, entity: string) => {
    if (entity[0] === "#") {
      const isHex = entity[1]?.toLowerCase() === "x";
      const code = Number.parseInt(isHex ? entity.slice(2) : entity.slice(1), isHex ? 16 : 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return NAMED_HTML_ENTITY_CHARS[entity.toLowerCase()] ?? match;
  });
}

/** True for an absolute http(s) URL; any other scheme or a non-URL is false. */
export function isHttpUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const { protocol } = new URL(value);
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}

const SAME_ORIGIN_PROBE = "https://same-origin.invalid";

// Browsers read a backslash as a slash, so a path is resolved against a probe
// origin instead of prefix-checked: "//evil.test" and "/\evil.test" leave it.
export function isSameOriginPath(value: string): boolean {
  if (!value.startsWith("/")) return false;
  try {
    return new URL(value, SAME_ORIGIN_PROBE).origin === SAME_ORIGIN_PROBE;
  } catch {
    return false;
  }
}

/** True for an absolute http(s) URL or a same-origin path such as a signed file link. */
export function isHttpOrSameOriginUrl(value: unknown): value is string {
  return isHttpUrl(value) || (typeof value === "string" && isSameOriginPath(value));
}

const FILE_ROUTE_PREFIX = "/api/files/";

// An <img> fetch carries the viewer's cookies, so row data may only point it at the read-only file
// routes of this origin, never at an arbitrary same-origin GET. Resolving first folds "/api/files/../x".
export function isSameOriginFileUrl(value: string): boolean {
  return (
    isSameOriginPath(value) &&
    new URL(value, SAME_ORIGIN_PROBE).pathname.startsWith(FILE_ROUTE_PREFIX)
  );
}

/** True for an absolute http(s) URL or a same-origin file link; for image elements built from row data.
 *  An absolute URL on `appOrigin` is held to the file routes like a relative path. `appOrigin` is
 *  required so no call site can forget it; pass `undefined` only where no app origin exists. */
export function isHttpOrSameOriginFileUrl(
  value: unknown,
  appOrigin: string | undefined,
): value is string {
  if (typeof value !== "string") return false;
  if (isSameOriginFileUrl(value)) return true;
  if (!isHttpUrl(value)) return false;
  const url = new URL(value);
  return url.origin !== appOrigin || isSameOriginFileUrl(url.pathname);
}

export function isSafeHref(href: string): boolean {
  const trimmed = stripControlChars(decodeHtmlEntities(href)).toLowerCase();
  if (!/^[a-z][a-z0-9+.-]*:/.test(trimmed)) return true;
  // tel: only dials a number; USSD codes like tel:*#06# and anything with letters stay blocked.
  return /^(?:https?|mailto):/.test(trimmed) || /^tel:\+?[\d ()./-]+$/.test(trimmed);
}
