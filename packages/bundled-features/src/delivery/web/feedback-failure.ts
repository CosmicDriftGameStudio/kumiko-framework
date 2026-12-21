// Lives under web/ and imports types only: the status cell in the browser reads the same codes.
import type { DeliveryErrorCode } from "@cosmicdrift/kumiko-framework/engine";
import type { FeedbackOutcome } from "../events.ts";

export const FEEDBACK_FAILURE = {
  undeliverable: "undeliverable",
  mailbox_full: "mailbox_full",
  spam: "marked_as_spam",
} as const satisfies Record<Exclude<FeedbackOutcome, "delivered">, DeliveryErrorCode>;

const FEEDBACK_FAILURE_CODES: ReadonlySet<string> = new Set(Object.values(FEEDBACK_FAILURE));

// A failed row with one of these codes is the provider's verdict, not a send attempt that may be retried.
export function isProviderFeedbackFailure(error: string | null | undefined): boolean {
  return error != null && FEEDBACK_FAILURE_CODES.has(error);
}
