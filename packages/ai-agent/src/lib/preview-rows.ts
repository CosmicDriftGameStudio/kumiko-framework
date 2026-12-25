// @runtime client
import { formatWhen } from "@cosmicdrift/kumiko-renderer";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type { AgentConsequencePreview } from "../types.ts";

export type PreviewRow = AgentConsequencePreview["rows"][number];

/** Identical rows get an occurrence suffix, so keys stay unique without leaning on the position. */
export function keyedPreviewRows(
  rows: readonly PreviewRow[],
): readonly { readonly key: string; readonly row: PreviewRow }[] {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const content = `${row.heading}|${row.date ?? ""}|${row.body}`;
    const occurrence = seen.get(content) ?? 0;
    seen.set(content, occurrence + 1);
    return { key: `${content}#${occurrence}`, row };
  });
}

const ISO_DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

// A plain date has no time zone, so it is formatted as a calendar day, never as an instant.
export function formatPreviewDate(value: string, locale: string): string {
  return ISO_DATE_ONLY.test(value)
    ? Temporal.PlainDate.from(value).toLocaleString(locale, { dateStyle: "medium" })
    : formatWhen(value, locale);
}

const ISO_INSTANT =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}(?::?\d{2})?)$/i;

// Model-supplied values are untrusted: only a complete, valid ISO date or instant is formatted.
export function formatIsoDateValue(value: string, locale: string): string | undefined {
  try {
    if (ISO_INSTANT.test(value)) Temporal.Instant.from(value);
    else if (!ISO_DATE_ONLY.test(value)) return undefined;
    return formatPreviewDate(value, locale);
  } catch {
    return undefined;
  }
}

const LONG_BODY_CHARS = 240;
const LONG_BODY_LINE_BREAKS = 3;

// Mirrors what `line-clamp-3` would cut: long text, or more than three lines.
export function isLongPreviewBody(body: string): boolean {
  return body.length > LONG_BODY_CHARS || body.split("\n").length - 1 > LONG_BODY_LINE_BREAKS;
}

export type ApprovalBlock = "notes" | "preview";

/** Why a card offers no approve button: notes that must be read again come first, then an invalid preview. */
export function approvalBlockOf(
  calls: readonly {
    readonly notesUnavailable?: true;
    readonly previewInvalid?: true;
  }[],
): ApprovalBlock | undefined {
  if (calls.some((call) => call.notesUnavailable === true)) return "notes";
  return calls.some((call) => call.previewInvalid === true) ? "preview" : undefined;
}
