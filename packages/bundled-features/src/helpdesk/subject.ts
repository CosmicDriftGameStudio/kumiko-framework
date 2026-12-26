import { HELPDESK_SUBJECT_MAX_CHARS } from "./web/constants.ts";

// A sentence end this early is a greeting, a list number or an abbreviation, not the sentence.
const MIN_SENTENCE_CHARS = 15;
const FIRST_SENTENCE = new RegExp(`^.{${MIN_SENTENCE_CHARS - 1},}?[.!?](?=\\s)`, "u");

// Without a subject, the first sentence of the first non-empty line stands in for it.
export function deriveSubjectFromMessage(message: string): string {
  const firstLine = message.split(/[\r\n]/).find((line) => line.trim() !== "") ?? "";
  const line = firstLine.trim();
  const trimmed = FIRST_SENTENCE.exec(line)?.[0] ?? line;
  const chars = [...trimmed];
  if (chars.length <= HELPDESK_SUBJECT_MAX_CHARS) return trimmed;
  return `${chars
    .slice(0, HELPDESK_SUBJECT_MAX_CHARS - 1)
    .join("")
    .trimEnd()}…`;
}
