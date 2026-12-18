import type { DeliveryErrorCode } from "@cosmicdrift/kumiko-framework/engine";
import { HTTP_ERROR_CODE_PATTERN } from "@cosmicdrift/kumiko-types/handlers";
import { convert as htmlToText } from "html-to-text";
import type { ProofContent } from "./proofs.ts";
import type { ProofNote } from "./web/proof-names.ts";

// What the provider sends back for a mail it first accepted: these three codes are the only proof of a return.
const BOUNCE_CODES: readonly string[] = ["undeliverable", "mailbox_full", "marked_as_spam"];

export type ProofStageInput = {
  readonly status: "queued" | "sent" | "failed" | "skipped";
  readonly error: DeliveryErrorCode | null;
  readonly confirmed: boolean | null;
};

export type ProofStages = {
  readonly sent: ProofNote;
  readonly accepted: ProofNote;
  readonly bounced: ProofNote;
  readonly cameBack: boolean;
  // False for a mail that never left: "accepted" and "came back" have nothing to say about it.
  readonly wasSent: boolean;
  // Failed or skipped for good, as opposed to still waiting: there will be no text.
  readonly neverLeft: boolean;
  // What to do next, for the cases where the page alone leaves the reader stuck.
  readonly nextStep: ProofNote | null;
};

// Skip reasons that get their own sentence on the proof because the log line alone does not explain them.
const OWN_SENTENCE_SKIP_REASONS: readonly string[] = [
  "address_blocked",
  "blocked_address_daily_limit",
];

// A mail row never carries an http_NNN code (chat channels do), so that case reads as a channel error.
function reasonKey(error: DeliveryErrorCode | null): string {
  if (error === null || HTTP_ERROR_CODE_PATTERN.test(error)) return "delivery.error.channel_error";
  return `delivery.error.${error}`;
}

function sentNoteOf(row: ProofStageInput, wasSent: boolean): ProofNote {
  if (wasSent) return { key: "delivery.proof.sent.yes" };
  if (row.status === "queued") return { key: "delivery.proof.sent.waiting" };
  if (row.status === "failed") {
    return { key: "delivery.proof.sent.failed", keyParams: { reason: reasonKey(row.error) } };
  }
  if (isBlockedAddressSkip(row) && row.error !== null) {
    return { key: `delivery.proof.sent.skipped.${row.error}` };
  }
  return { key: "delivery.proof.sent.skipped", keyParams: { reason: reasonKey(row.error) } };
}

function isBlockedAddressSkip(row: ProofStageInput): boolean {
  return (
    row.status === "skipped" && row.error !== null && OWN_SENTENCE_SKIP_REASONS.includes(row.error)
  );
}

function nextStepOf(row: ProofStageInput, cameBack: boolean): ProofNote | null {
  if (cameBack) return { key: "delivery.proof.next.bounced" };
  return isBlockedAddressSkip(row) ? { key: "delivery.proof.next.blocked" } : null;
}

// Three stages, each with only what the log really knows: a bounced mail was sent, a confirmed one was
// accepted, and nothing says "read". The log keeps one time per attempt, so no stage carries its own.
export function proofStages(row: ProofStageInput): ProofStages {
  const cameBack =
    row.status === "failed" && row.error !== null && BOUNCE_CODES.includes(row.error);
  const wasSent = row.status === "sent" || cameBack;
  const accepted: ProofNote =
    row.confirmed === true
      ? { key: "delivery.proof.accepted.yes" }
      : { key: "delivery.proof.unknown" };
  const bounced: ProofNote = cameBack
    ? { key: "delivery.proof.bounced.yes", keyParams: { reason: reasonKey(row.error) } }
    : { key: "delivery.proof.bounced.no" };
  return {
    sent: sentNoteOf(row, wasSent),
    accepted,
    bounced,
    cameBack,
    wasSent,
    neverLeft: !wasSent && row.status !== "queued",
    nextStep: nextStepOf(row, cameBack),
  };
}

// A proof shows the mail's HTML as text: the mail's own text part is uppercased by the renderer.
// Links stay unclickable because nothing here renders markup, and the address behind a link text
// is dropped.
export function proofPlainText(content: ProofContent): string {
  if (content.html === undefined || content.html.trim() === "") return content.text ?? "";
  const converted = htmlToText(content.html, {
    wordwrap: false,
    selectors: [
      { selector: "a", options: { ignoreHref: true } },
      { selector: "img", format: "skip" },
      // The mail's own capitalisation stays: an uppercased heading reads like shouting on a proof.
      ...(["h1", "h2", "h3", "h4", "h5", "h6"] as const).map((selector) => ({
        selector,
        options: { uppercase: false },
      })),
    ],
  });
  return converted.replace(/\n{3,}/g, "\n\n").trim();
}
