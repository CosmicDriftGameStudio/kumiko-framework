import type { FieldIssue } from "./headless/index.ts";

const INVALID_FORMAT_KEY = "errors.validation.invalid_format";

type TranslateFn = (key: string, params?: Readonly<Record<string, unknown>>) => string;

// Zod reports every string-format failure under one code; the per-format key
// (…invalid_format.email) carries a worked example, the generic key stays the
// fallback for formats without one.
const GENERIC_ISSUE_KEYS: ReadonlySet<string> = new Set([
  "errors.validation.custom",
  "errors.validation.invalid_type",
  "errors.validation.invalid_union",
]);

/** One field's messages: a generic "Invalid value." next to a specific message only repeats it, so the specific ones win. */
export function fieldIssueTexts(t: TranslateFn, issues: readonly FieldIssue[]): readonly string[] {
  const specific = issues.filter((issue) => !GENERIC_ISSUE_KEYS.has(issue.i18nKey));
  const shown = specific.length > 0 ? specific : issues.slice(0, 1);
  return [...new Set(shown.map((issue) => fieldIssueText(t, issue)))];
}

export function fieldIssueText(t: TranslateFn, issue: FieldIssue): string {
  const format = issue.params?.["format"];
  if (issue.i18nKey === INVALID_FORMAT_KEY && typeof format === "string") {
    const formatKey = `${INVALID_FORMAT_KEY}.${format}`;
    const text = t(formatKey, issue.params);
    if (text !== formatKey) return text;
  }
  return t(issue.i18nKey, issue.params);
}
