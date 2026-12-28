// @runtime client
// Proposal labels are resolved from user-authored record fields (name/title),
// then rendered as the reference in the approve dialog -- a hostile record
// name (bidi override, fake newline+checkmark) could spoof that confirmation
// UI. This strips control/bidi/zero-width characters before display.

// Invisible or direction-changing characters: bidi overrides/isolates/marks,
// zero-width and word-joiner characters, soft hyphen, Mongolian vowel separator.
const SPOOFING_RANGES =
  "\\u007F\\u0080-\\u009F\\u00AD\\u061C\\u180E\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u2064\\u2066-\\u2069\\uFEFF";

const STRIP_PATTERN = new RegExp(`[\\u0000-\\u001F${SPOOFING_RANGES}]`, "g");

// Same class, minus \t\n\r: callers rendering into a <pre> or parsing block
// structure need those as layout, not as decoration to collapse.
const LAYOUT_SAFE_STRIP_PATTERN = new RegExp(
  `[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F${SPOOFING_RANGES}]`,
  "g",
);

const MAX_LABEL_LENGTH = 120;

export function stripControlCharsKeepingLayout(raw: string): string {
  return raw.replace(LAYOUT_SAFE_STRIP_PATTERN, "");
}

// Same spoofing class as the label above (bidi override, fake newline+checkmark),
// for callers that display LLM/record-derived text without wanting the
// label-specific 120-char truncation (e.g. a full clarify question).
export function stripDisplayControlChars(raw: string): string {
  // Line breaks and tabs become a space before stripping would glue the words; U+FEFF is removed, not spaced.
  const spaced = raw.replace(/[^\S\uFEFF]+/g, " ");
  return spaced.replace(STRIP_PATTERN, "").replace(/ {2,}/g, " ").trim();
}

export function sanitizeAgentLabel(raw: string): string {
  const collapsed = stripDisplayControlChars(raw);
  // Code-point slice: a UTF-16 slice could cut a surrogate pair in half.
  const codePoints = Array.from(collapsed);
  if (codePoints.length <= MAX_LABEL_LENGTH) return collapsed;
  return `${codePoints.slice(0, MAX_LABEL_LENGTH).join("")}…`;
}
