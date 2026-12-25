import { HELPDESK_SUBJECT_MAX_CHARS } from "./web/constants.ts";

// Without a subject, the first sentence of the first non-empty line stands in for it.
export function deriveSubjectFromMessage(message: string): string {
  const firstLine = message.split(/[\r\n]/).find((line) => line.trim() !== "") ?? "";
  const trimmed = firstLine.trim().split(/(?<=[.!?])\s/, 1)[0] ?? "";
  const chars = [...trimmed];
  if (chars.length <= HELPDESK_SUBJECT_MAX_CHARS) return trimmed;
  return `${chars
    .slice(0, HELPDESK_SUBJECT_MAX_CHARS - 1)
    .join("")
    .trimEnd()}…`;
}
